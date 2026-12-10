#!/usr/bin/env node
// Replays the voice log for the most recent live-voice session and prints what
// happened to each spoken user turn: did the transcript arrive, did either
// dispatch path fire, and did a relay turn actually run.
//
// The symptom this exists for: the first utterance is answered, the next one is
// not. That can fail in three different places, and they look identical from
// the outside.
//
// Usage: node scripts/check-voice-adoption.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve against the repo this script lives in, not the caller's cwd -- this
// is meant to be run from anywhere, including the user's home directory.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(process.env.CORTEX_PROJECT_DIR || repoRoot, 'logs', 'install-voice-realtime.log');
if (!fs.existsSync(LOG)) {
  console.error(`No voice log at ${LOG}`);
  process.exit(2);
}

const PATTERNS = [
  ['start', /start-request provider=\S+ sessionId=(\S+)/, 'voice start, asked for session $1'],
  ['transcript', /user-transcript chars=(\d+).*executorRunning=(\S+) queued=(\S+)/, 'user spoke ($1 chars, executorRunning=$2, queued=$3)'],
  ['host-skip', /host-dispatch skipped=(\S+)/, '  host backstop did NOT dispatch: $1'],
  ['relay-call', /relay-call tool=(\S+) callId=(\S+) executorRunning=(\S+)/, '  relay call admitted ($1, executorRunning=$3)'],
  ['coalesced', /relay-coalesced callId=(\S+) userTurn=(\S+)/, '  ^ coalesced onto the host dispatch for this utterance (no second turn)'],
  ['relay-turn', /relay-turn .*minting=(\S+)/, '  executor turn started (minting=$1)'],
  ['approval', /approval-requested session=\S+ kind=(\S+)/, '  approval requested ($1) -- realtime mic is muted from here'],
  ['announce', /adopt-relay announced session=(\S+)/, '  session minted + announced: $1'],
  ['busy', /timeline handoff outcome=\S+ .*reason=(turn-lease-busy|pump-stopped)/, '  !! turn rejected: $1'],
];

const rows = [];
for (const line of fs.readFileSync(LOG, 'utf8').split('\n')) {
  const at = line.slice(12, 24);
  for (const [kind, re, tpl] of PATTERNS) {
    const m = line.match(re);
    if (!m) continue;
    rows.push({ at, kind, text: tpl.replace(/\$(\d)/g, (_, i) => m[Number(i)]) });
    break;
  }
}

const lastStart = rows.map((r) => r.kind).lastIndexOf('start');
if (lastStart === -1) {
  console.log('No instrumented voice start found. Restart the app, then reproduce once.');
  process.exit(2);
}
const session = rows.slice(lastStart);
console.log(`Most recent live-voice session (${session.length} events)\n`);
for (const row of session) console.log(`${row.at}  ${row.text}`);

const spoken = session.filter((r) => r.kind === 'transcript').length;
const turns = session.filter((r) => r.kind === 'relay-turn').length;
console.log(`\nSpoken turns: ${spoken}   Executor turns run: ${turns}`);
if (spoken > turns) {
  console.log('\n=> At least one utterance produced no executor turn. The line directly');
  console.log('   under that "user spoke" row says which stage dropped it (or, if there');
  console.log('   is no line under it, nothing was dispatched at all).');
}

const lastApproval = session.map((r) => r.kind).lastIndexOf('approval');
if (lastApproval !== -1 && !session.slice(lastApproval).some((r) => r.kind === 'transcript')) {
  console.log('\n=> No utterance was received after the approval. If you did speak, the');
  console.log('   renderer never restored the realtime microphone after muting it for');
  console.log('   the approval, so nothing you said reached the transport.');
}
