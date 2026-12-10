import fs from 'node:fs';
import path from 'node:path';
import { jsonNoStore } from '@/lib/ai-trader-internal-auth';
import { normalizeAiTraderMonitorSnapshot, emptyAiTraderMonitorSnapshot } from '@/lib/ai-trader-monitor';
import { requireAiTraderMonitorSession } from '@/lib/ai-trader-monitor-auth';
import { STATE_DIR } from '@/lib/paths';

const FILE_NAME = 'ai-trader-monitor-snapshot.json';
const MAX_BYTES = 512 * 1024;

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  const rejected = requireAiTraderMonitorSession(req);
  if (rejected) return rejected;
  const root = path.resolve(STATE_DIR);
  const file = path.join(root, FILE_NAME);
  if (path.dirname(file) !== root) {
    return jsonNoStore({ error: 'Invalid AI Trader monitor state path.', code: 'AI_TRADER_MONITOR_PATH_INVALID' }, 500);
  }
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('invalid snapshot');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown; writtenAt?: unknown; snapshot?: unknown };
    if (parsed.version !== 1) throw new Error('invalid snapshot');
    return jsonNoStore({ snapshot: normalizeAiTraderMonitorSnapshot(parsed.snapshot), writtenAt: typeof parsed.writtenAt === 'string' ? parsed.writtenAt : null });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return jsonNoStore({ snapshot: emptyAiTraderMonitorSnapshot(), writtenAt: null });
    }
    return jsonNoStore({ error: 'AI Trader monitor data is temporarily unavailable.', code: 'AI_TRADER_MONITOR_UNAVAILABLE' }, 503);
  }
}
