#!/usr/bin/env node
// Stand-in for `claude remote-control` used by verify-claude-remote-control.
// Its output mirrors the real CLI 2.1.x strings (recorded 2026-10-16), drawn
// with the same kind of cursor/erase sequences, so the parser is exercised on
// TUI output rather than clean lines. FAKE_RC_MODE picks the scenario.

const mode = process.env.FAKE_RC_MODE || 'consent';
const ESC = '\u001b';
const write = (text) => process.stdout.write(text);
const redraw = (text) => write(`${ESC}[2K${ESC}[1G${text}${ESC}[1B`);

function exitOnInterrupt() {
  write('\r\nStopping Remote Control…\r\n');
  setTimeout(() => process.exit(0), 50);
}
process.on('SIGINT', exitOnInterrupt);
if (process.stdin.isTTY) process.stdin.setRawMode(true);

function ready() {
  redraw('·|· Connecting · Cortex-AI · main');
  setTimeout(() => {
    redraw('·✔︎· Ready · Cortex-AI · main');
    redraw('Capacity: 0/32 · New sessions will be created in the current directory');
    redraw(`Code anywhere with the Claude mobile app or https://claude.ai/code?environment=env_fakeEnvironment01`);
    redraw('space to show QR code · w to toggle spawn mode');
    if (mode === 'crash') setTimeout(() => process.exit(3), 300);
  }, 150);
}

if (mode === 'not-logged-in') {
  write('Error: You must be logged in to use Remote Control.\r\n\r\n');
  write('Remote Control is only available with claude.ai subscriptions. Run `claude auth login` to sign in with your claude.ai account.\r\n');
  process.exit(1);
}

if (mode === 'consent') {
  write('Take this session with you and pick up right where you left off on any device.\r\n');
  write(`${ESC}[1mEnable Remote Control? (y/n)${ESC}[0m `);
} else {
  ready();
}

process.stdin.on('data', (chunk) => {
  const text = chunk.toString('utf8');
  if (text.includes('\u0003')) return exitOnInterrupt();
  if (mode === 'consent' && /^y/i.test(text)) {
    write('y\r\n');
    ready();
  } else if (mode === 'consent' && /^n/i.test(text)) {
    write('n\r\nRemote Control was not enabled.\r\n');
    process.exit(1);
  }
});
