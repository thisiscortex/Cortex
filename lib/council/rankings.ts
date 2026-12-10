import type {
  CouncilAggregateEntry,
  CouncilMember,
  CouncilStage1Result,
  CouncilStage2Result,
} from './types';

// Anonymized labels for stage-1 answers: "A", "B", "C", … one per member.
// Ported from council.py: labels = [chr(65 + i) for i in range(len(...))].
export function anonymizedLabels(count: number): string[] {
  return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));
}

// Build the anonymized peer-review prompt shown to every member in stage 2.
// Ported verbatim (modulo interpolation) from council.py:stage2_collect_rankings
// so the strict "FINAL RANKING:" contract the parser depends on is preserved.
export function buildRankingPrompt(userQuery: string, stage1: CouncilStage1Result[]): string {
  const labels = anonymizedLabels(stage1.length);
  const responsesText = stage1
    .map((result, i) => `Response ${labels[i]}:\n${result.response}`)
    .join('\n\n');

  return `You are evaluating different responses to the following question:

Question: ${userQuery}

Here are the responses from different models (anonymized):

${responsesText}

Your task:
1. First, evaluate each response individually. For each response, explain what it does well and what it does poorly.
2. Then, at the very end of your response, provide a final ranking.

IMPORTANT: Your final ranking MUST be formatted EXACTLY as follows:
- Start with the line "FINAL RANKING:" (all caps, with colon)
- Then list the responses from best to worst as a numbered list
- Each line should be: number, period, space, then ONLY the response label (e.g., "1. Response A")
- Do not add any other text or explanations in the ranking section

Example of the correct format for your ENTIRE response:

Response A provides good detail on X but misses Y...
Response B is accurate but lacks depth on Z...
Response C offers the most comprehensive answer...

FINAL RANKING:
1. Response C
2. Response A
3. Response B

Now provide your evaluation and ranking:`;
}

// Build the chairman synthesis prompt. Ported from council.py:stage3_synthesize_final.
// Uses anonymized labels (not provider names) so the chairman weighs the answers
// on merit rather than provider reputation, consistent with the blind review.
export function buildChairmanPrompt(
  userQuery: string,
  stage1: CouncilStage1Result[],
  stage2: CouncilStage2Result[],
): string {
  const labels = anonymizedLabels(stage1.length);
  const idToLabel = new Map(stage1.map((result, i) => [result.memberId, `Response ${labels[i]}`]));

  const stage1Text = stage1
    .map((result, i) => `Response ${labels[i]}:\n${result.response}`)
    .join('\n\n');

  const stage2Text = stage2
    .map((result) => `Reviewer ${idToLabel.get(result.memberId) ?? 'Response ?'}\nRanking: ${result.ranking}`)
    .join('\n\n');

  return `You are the Chairman of an LLM Council. Multiple AI models have provided responses to a user's question, and then ranked each other's responses.

Original Question: ${userQuery}

STAGE 1 - Individual Responses:
${stage1Text}

STAGE 2 - Peer Rankings:
${stage2Text}

Your task as Chairman is to synthesize all of this information into a single, comprehensive, accurate answer to the user's original question. Consider:
- The individual responses and their insights
- The peer rankings and what they reveal about response quality
- Any patterns of agreement or disagreement

Provide a clear, well-reasoned final answer that represents the council's collective wisdom:`;
}

// Parse the "FINAL RANKING:" section from a reviewer's response into an ordered
// list of "Response X" labels (best first). Ported from council.py, including the
// two fallbacks: numbered-list match, then any "Response X" in order, then a
// whole-text scan when the "FINAL RANKING:" marker is missing entirely.
export function parseRankingFromText(rankingText: string): string[] {
  const numbered = /\d+\.\s*Response [A-Z]/g;
  const label = /Response [A-Z]/g;

  const marker = 'FINAL RANKING:';
  const markerIdx = rankingText.indexOf(marker);
  if (markerIdx !== -1) {
    const section = rankingText.slice(markerIdx + marker.length);
    const numberedMatches = section.match(numbered);
    if (numberedMatches) {
      return numberedMatches.map((m) => (m.match(/Response [A-Z]/) as RegExpMatchArray)[0]);
    }
    const labelMatches = section.match(label);
    if (labelMatches) return labelMatches;
  }

  return rankingText.match(label) ?? [];
}

// Aggregate peer rankings into an average-position leaderboard (lower is better).
// Ported from council.py:calculate_aggregate_rankings. `labelToMemberId` maps the
// anonymized "Response X" labels back to member ids server-side.
export function calculateAggregateRankings(
  stage2: CouncilStage2Result[],
  labelToMemberId: Record<string, string>,
  members: CouncilMember[],
): CouncilAggregateEntry[] {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const positions = new Map<string, number[]>();

  for (const result of stage2) {
    const parsed = result.parsedRanking.length ? result.parsedRanking : parseRankingFromText(result.ranking);
    parsed.forEach((labelText, index) => {
      const memberId = labelToMemberId[labelText];
      if (!memberId) return;
      const list = positions.get(memberId) ?? [];
      list.push(index + 1);
      positions.set(memberId, list);
    });
  }

  const aggregate: CouncilAggregateEntry[] = [];
  for (const [memberId, ranks] of positions) {
    if (!ranks.length) continue;
    const member = memberById.get(memberId);
    if (!member) continue;
    const averageRank = ranks.reduce((sum, r) => sum + r, 0) / ranks.length;
    aggregate.push({
      memberId,
      provider: member.provider,
      model: member.model,
      averageRank: Math.round(averageRank * 100) / 100,
      rankingsCount: ranks.length,
    });
  }

  aggregate.sort((a, b) => a.averageRank - b.averageRank);
  return aggregate;
}
