import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { runChildTurn } from '@/lib/child-turn/run';
import { getEngine } from '@/lib/engines';
import type { Engine, EngineKind } from '@/lib/engines/types';
import type { CouncilRoster } from './config';
import {
  buildChairmanPrompt,
  buildRankingPrompt,
  calculateAggregateRankings,
  parseRankingFromText,
} from './rankings';
import type {
  CouncilMember,
  CouncilMetadata,
  CouncilResult,
  CouncilStage1Result,
  CouncilStage2Result,
  CouncilStage3Result,
  CouncilStreamEvent,
} from './types';

// Members answer in isolation: no tools, no file edits, no session continuation.
// runTurn has no "tools off" switch, so this instruction is the control surface —
// members are expected to reply directly in prose.
const MEMBER_SYSTEM_PROMPT =
  'You are one member of an AI council answering a user question. Answer the question directly and completely in prose. '
  + 'Do not use tools, run commands, read or write files, or ask clarifying questions — just give your best self-contained answer.';

const REVIEWER_SYSTEM_PROMPT =
  'You are an impartial reviewer on an AI council. The candidate answers are anonymized; judge them purely on accuracy and insight, '
  + 'never on style or guesses about which model wrote them. Follow the required output format exactly. Do not use tools or ask questions.';

const CHAIRMAN_SYSTEM_PROMPT =
  'You are the Chairman of an AI council. Synthesize the members\' answers and peer rankings into one final answer for the user. '
  + 'Answer directly in prose. Do not use tools, read or write files, or ask clarifying questions.';

export interface CouncilRunContext {
  cwd: string;
  signal: AbortSignal;
  emit: (event: CouncilStreamEvent) => void;
  // Every provider turn the CLIs persist to their own store during this run.
  // Council is meant to be ephemeral, so these are deleted on cleanup.
  // `slug` is empty when the turn ended before the provider reported it (Stop, failure); cleanup resolves it.
  createdSessions: Array<{ provider: EngineKind; slug: string; sessionId: string }>;
  // Test seam: resolve the engine for a provider. Defaults to the real engine.
  engineFor?: (provider: EngineKind) => Engine;
}

// Delete the throwaway sessions (and their temp project directories) that the
// provider CLIs persisted during a council run, so intermediate member/reviewer/
// chairman turns don't clutter the user's session list. Best-effort.
export function cleanupCouncilSessions(
  created: CouncilRunContext['createdSessions'],
  engineFor: (provider: EngineKind) => Engine = getEngine,
): void {
  // Deleting the session file is what removes it from the sidebar (listProjects
  // hides projects with zero sessions). We also remove the whole transcript-store
  // directory — but only when its path is one of our own `cortex-council-*` temp
  // projects, so a provider that stores sessions in a shared directory (e.g.
  // Codex's date folders) is never touched beyond its own file.
  const councilDirs = new Set<string>();
  for (const s of created) {
    const engine = engineFor(s.provider);
    // A stopped or failed turn never returned its slug; find it from the provider's own listing.
    if (!s.slug) {
      try { s.slug = engine.listProjects().find((project) => project.sessions.some((item) => item.sessionId === s.sessionId))?.slug ?? ''; } catch { /* best effort */ }
      if (!s.slug) continue;
    }
    let file: string | null = null;
    try { file = engine.getSessionFilePath?.(s.slug, s.sessionId) ?? null; } catch { /* best effort */ }
    try { engine.deleteSession?.(s.slug, s.sessionId); } catch { /* best effort */ }
    if (file) {
      const dir = path.dirname(file);
      if (dir.includes('cortex-council')) councilDirs.add(dir);
    }
  }
  for (const dir of councilDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

// Run a single member's one-shot turn through the unified Engine interface.
// Sessionless (no sessionId/slug reuse), no approval callback, no tool opt-ins.
async function runMember(
  member: CouncilMember,
  prompt: string,
  systemPrompt: string,
  ctx: CouncilRunContext,
  onDelta: (text: string) => void,
): Promise<string> {
  const engine = (ctx.engineFor ?? getEngine)(member.provider);
  // The child runner makes the member Stoppable, lists it as a running turn,
  // keeps a provider CLI update from starting under it, and guards the fresh
  // session id. A Council-level abort fans out to this member's own controller.
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (ctx.signal.aborted) controller.abort();
  else ctx.signal.addEventListener('abort', onAbort, { once: true });
  const turnId = `council:${randomUUID()}`;
  let result;
  // Session ids the provider reported, so a turn that is stopped or fails after
  // persisting a session still gets that session deleted.
  const identified = new Set<string>();
  try {
    result = await runChildTurn({
      provider: member.provider, turnId, draftId: `draft:${turnId}`,
      label: `Council: ${member.provider}`, controller,
    }, async (child) => {
      child.begin();
      return engine.runTurn({
        prompt,
        systemPrompt,
        cwd: ctx.cwd,
        model: member.model,
        reasoning: member.reasoning,
        permissionMode: 'full',
        computerControl: false,
        obsidian: false,
        providerBrowserAccess: 'disabled',
        sessionMetadataOrigin: { kind: 'council' },
        control: {
          onSessionIdentified: (sessionId) => { identified.add(sessionId); child.engineControl.onSessionIdentified(sessionId); },
          onSessionResumable: (sessionId) => { identified.add(sessionId); child.engineControl.onSessionResumable(sessionId); },
        },
        onDelta,
        signal: controller.signal,
      });
    });
  } catch (error) {
    for (const sessionId of identified) ctx.createdSessions.push({ provider: member.provider, slug: '', sessionId });
    throw error;
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
  }
  // Record the session the CLI just persisted so cleanup can remove it.
  if (result.slug && result.sessionId) {
    ctx.createdSessions.push({ provider: member.provider, slug: result.slug, sessionId: result.sessionId });
  }
  return result.reply ?? '';
}

// Stage 1: fan the query out to every member in parallel; keep only successes.
export async function stage1CollectResponses(
  userQuery: string,
  members: CouncilMember[],
  ctx: CouncilRunContext,
): Promise<CouncilStage1Result[]> {
  const settled = await Promise.allSettled(
    members.map(async (member) => {
      const reply = await runMember(
        member,
        userQuery,
        MEMBER_SYSTEM_PROMPT,
        ctx,
        (text) => ctx.emit({ type: 'stage1_delta', memberId: member.id, text }),
      );
      const result: CouncilStage1Result = {
        memberId: member.id,
        provider: member.provider,
        model: member.model,
        response: reply,
      };
      ctx.emit({ type: 'stage1_done', result });
      return result;
    }),
  );

  const results: CouncilStage1Result[] = [];
  settled.forEach((outcome, i) => {
    if (outcome.status === 'fulfilled' && outcome.value.response.trim()) {
      results.push(outcome.value);
    } else if (outcome.status === 'rejected') {
      const member = members[i];
      ctx.emit({
        type: 'stage1_error',
        memberId: member.id,
        provider: member.provider,
        error: errorMessage(outcome.reason),
      });
    }
  });
  return results;
}

// Stage 2: every member reviews the anonymized answers and returns a ranking.
export async function stage2CollectRankings(
  userQuery: string,
  stage1: CouncilStage1Result[],
  members: CouncilMember[],
  ctx: CouncilRunContext,
): Promise<{ results: CouncilStage2Result[]; labelToMemberId: Record<string, string> }> {
  const labelToMemberId: Record<string, string> = {};
  stage1.forEach((result, i) => {
    labelToMemberId[`Response ${String.fromCharCode(65 + i)}`] = result.memberId;
  });

  const prompt = buildRankingPrompt(userQuery, stage1);

  const settled = await Promise.allSettled(
    members.map(async (member) => {
      const ranking = await runMember(
        member,
        prompt,
        REVIEWER_SYSTEM_PROMPT,
        ctx,
        (text) => ctx.emit({ type: 'stage2_delta', memberId: member.id, text }),
      );
      const result: CouncilStage2Result = {
        memberId: member.id,
        provider: member.provider,
        model: member.model,
        ranking,
        parsedRanking: parseRankingFromText(ranking),
      };
      return result;
    }),
  );

  const results: CouncilStage2Result[] = [];
  settled.forEach((outcome) => {
    if (outcome.status === 'fulfilled' && outcome.value.ranking.trim()) {
      results.push(outcome.value);
    }
    // A reviewer that fails simply doesn't contribute to the aggregate.
  });

  return { results, labelToMemberId };
}

// Stage 3: the chairman synthesizes the final answer from stages 1 and 2.
export async function stage3Synthesize(
  userQuery: string,
  stage1: CouncilStage1Result[],
  stage2: CouncilStage2Result[],
  chairman: CouncilMember,
  ctx: CouncilRunContext,
): Promise<CouncilStage3Result> {
  const prompt = buildChairmanPrompt(userQuery, stage1, stage2);
  const reply = await runMember(
    chairman,
    prompt,
    CHAIRMAN_SYSTEM_PROMPT,
    ctx,
    (text) => ctx.emit({ type: 'stage3_delta', text }),
  );
  return {
    memberId: chairman.id,
    provider: chairman.provider,
    model: chairman.model,
    response: reply,
  };
}

// Run the full 3-stage council, emitting stage events as it goes.
export async function runFullCouncil(
  userQuery: string,
  roster: CouncilRoster,
  ctx: CouncilRunContext,
): Promise<CouncilResult> {
  ctx.emit({
    type: 'roster',
    members: roster.members.map((m) => ({ id: m.id, provider: m.provider, model: m.model })),
  });

  const stage1 = await stage1CollectResponses(userQuery, roster.members, ctx);
  if (!stage1.length) {
    throw new Error('All council members failed to respond.');
  }

  // Members that actually produced a stage-1 answer are the ones that review.
  const respondingMembers = roster.members.filter((m) => stage1.some((r) => r.memberId === m.id));

  const { results: stage2, labelToMemberId } = await stage2CollectRankings(
    userQuery,
    stage1,
    respondingMembers,
    ctx,
  );

  const aggregateRankings = calculateAggregateRankings(stage2, labelToMemberId, respondingMembers);
  const metadata: CouncilMetadata = { labelToMemberId, aggregateRankings };
  ctx.emit({ type: 'stage2_done', results: stage2, metadata });

  const stage3 = await stage3Synthesize(userQuery, stage1, stage2, roster.chairman, ctx);
  ctx.emit({ type: 'stage3_done', result: stage3 });

  return { stage1, stage2, stage3, metadata };
}

function errorMessage(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === 'string') return reason;
  return 'Council member failed.';
}
