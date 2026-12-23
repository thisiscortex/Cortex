import fs from 'node:fs';
import path from 'node:path';

import { screenActionFromEntry, type ScreenAction } from '@/lib/voice/screen-action';

/**
 * Steps of the newest Dive task whose prompt the tool call carries. Codex runs
 * MCP tools inside an `exec` script, so the call text may be the whole script
 * with the prompt as a string literal rather than the prompt itself.
 */
export function readDiveSteps(logDir: string, callText: string, since = 0): ScreenAction[] {
  const dir = path.join(logDir, 'dive-transcripts');
  const text = callText.trim();
  if (!text) return [];
  let names: string[];
  try { names = fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl')).sort().reverse(); } catch { return []; }
  for (const name of names) {
    const entries: Array<Record<string, unknown>> = [];
    try {
      for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) {
        try { entries.push(JSON.parse(line)); } catch { /* half-written record */ }
      }
    } catch { continue; }
    // An identical earlier command must not stand in for this one.
    if (since && !(Date.parse(String(entries[0]?.at || '')) >= since - 2_000)) continue;
    const prompt = String(entries[0]?.prompt || '').trim();
    // Short prompts are too likely to occur inside unrelated script text.
    const carried = text === prompt || (prompt.length >= 12
      && (text.includes(prompt) || text.includes(JSON.stringify(prompt).slice(1, -1))));
    if (!prompt || !carried) continue;
    return entries.map(screenActionFromEntry).filter((step): step is ScreenAction => !!step && step.kind !== 'start');
  }
  return [];
}
