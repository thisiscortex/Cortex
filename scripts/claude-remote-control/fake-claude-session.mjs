#!/usr/bin/env node
// Stand-in for `claude --resume <id> --remote-control <name>` used by
// verify-claude-remote-control. Mirrors the real CLI 2.1.x TUI strings
// (recorded 2026-10-16). Every prompt it receives is appended to
// FAKE_RC_RECEIVED so the harness can check what Cortex typed into it.

import fs from 'node:fs';

const ESC = '\u001b';
const write = (text) => process.stdout.write(text);
const redraw = (text) => write(`${ESC}[2K${ESC}[1G${text}${ESC}[1B`);
const received = process.env.FAKE_RC_RECEIVED;
const args = process.argv.slice(2);
if (args[0] !== '--resume' || args[2] !== '--remote-control' || !args[3]) {
  write(`Error: unexpected arguments ${JSON.stringify(args)}\r\n`);
  process.exit(2);
}
if (received) fs.writeFileSync(received, '');

if (process.stdin.isTTY) process.stdin.setRawMode(true);
write(`${ESC}[?2004h`);
// FAKE_RC_TRUST=1 starts with the real folder-trust menu, words placed with
// cursor-to-column and the cursor on "No" as the CLI draws it.
const words = (text, col = 2) => text.split(' ').map((word) => { const out = `${ESC}[${col}G${word}`; col += word.length + 1; return out; }).join('');
let trustOpen = process.env.FAKE_RC_TRUST === '1';
let trustSelection = 0; // 0 = No, exit (the CLI's default), 1 = Yes
function drawTrust() {
  write(`\r\n${words('Accessing workspace:')}\r\n${words('/tmp/fake-project')}\r\n`);
  write(`${words('Quick safety check: Is this a project you created or one you trust?')}\r\n`);
  write(`${ESC}[2G${trustSelection === 0 ? '❯' : ' '}${words('No, exit', 4)}\r\n`);
  write(`${ESC}[2G${trustSelection === 1 ? '❯' : ' '}${words('Yes, I trust this folder', 4)}\r\n\r\n`);
  write(`${words('Enter to confirm · Esc to cancel')}\r\n`);
}
function connect() {
  redraw(`${ESC}[2m~/fake-project${ESC}[22m`);
  redraw('connecting…');
  setTimeout(() => {
    redraw('/remote-control is active · Continue here, on your phone, or at https://claude.ai/code/session_fakeSession01');
  }, 150);
}
if (trustOpen) drawTrust(); else connect();

let interrupts = 0;
let buffer = '';
process.stdin.on('data', (chunk) => {
  const text = chunk.toString('utf8');
  if (text.includes('\u0003')) {
    interrupts += 1;
    if (interrupts >= 2) { write('\r\n'); process.exit(0); }
    redraw('Press Ctrl-C again to exit');
    return;
  }
  if (trustOpen) {
    if (text.includes(`${ESC}[B`)) trustSelection = 1;
    if (text.includes(`${ESC}[A`)) trustSelection = 0;
    if (text.includes('\r')) {
      trustOpen = false;
      if (trustSelection === 0) process.exit(1);
      connect();
    } else {
      drawTrust();
    }
    return;
  }
  buffer += text;
  const end = buffer.indexOf('\r');
  if (end === -1) return;
  const line = buffer.slice(0, end);
  buffer = buffer.slice(end + 1);
  const pasted = /^\u001b\[200~([\s\S]*)\u001b\[201~$/.exec(line);
  if (received) fs.appendFileSync(received, JSON.stringify({ pasted: !!pasted, text: pasted ? pasted[1] : line }) + '\n');
  redraw(`❯ ${pasted ? pasted[1].split('\n')[0] : line}`);
});
