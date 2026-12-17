import test from 'node:test';
import assert from 'node:assert/strict';
import { captionForTool, showCaption } from './computer-caption.mjs';

test('titles name the action, never the typed secret', () => {
  assert.equal(captionForTool('open_application', { name: 'Safari' }), 'Opening Safari');
  assert.equal(captionForTool('press_key', { key: 'cmd+l' }), 'Pressing cmd+l');
  assert.equal(captionForTool('scroll', { direction: 'down' }), 'Scrolling down');
  assert.equal(captionForTool('replay_recording', { name: 'morning' }), 'Replaying morning');
  // Typed text (often a password) must never reach the screen.
  assert.equal(captionForTool('type_text', { text: 'hunter2' }), 'Typing');
  assert.ok(!captionForTool('type_text', { text: 'hunter2' }).includes('hunter2'));
});

test('reads and bookkeeping tools stay quiet', () => {
  assert.equal(captionForTool('get_screen_size', {}), null);
  assert.equal(captionForTool('wait', { ms: 1000 }), null);
  assert.equal(captionForTool('move_mouse', { x: 1, y: 2 }), null);
  assert.equal(captionForTool('list_recordings', {}), null);
});

test('cua actions title through the nested action', () => {
  assert.equal(captionForTool('computer_use', { action: 'click' }), 'Clicking');
  assert.equal(captionForTool('computer_use', { action: 'screenshot' }), 'Reading the screen');
  assert.equal(captionForTool('computer_use', {}), 'Working on your computer');
});

test('showCaption honors the kill switch and reports honestly', () => {
  const saved = process.env.CORTEX_COMPUTER_CAPTIONS;
  process.env.CORTEX_COMPUTER_CAPTIONS = '0';
  try {
    assert.equal(showCaption('hi'), 'disabled');
  } finally {
    if (saved === undefined) delete process.env.CORTEX_COMPUTER_CAPTIONS;
    else process.env.CORTEX_COMPUTER_CAPTIONS = saved;
  }
  assert.equal(showCaption(''), 'skipped');
  let spawned = null;
  const fakeSpawn = (bin, args) => { spawned = { bin, args }; return { unref() {} }; };
  const realBin = process.env.CORTEX_COMPUTER_CAPTIONS;
  delete process.env.CORTEX_COMPUTER_CAPTIONS;
  try {
    const status = showCaption('Hello drive', { spawnFn: fakeSpawn });
    if (status === 'shown') {
      assert.ok(spawned.bin.endsWith('caption-daemon-bin'));
      assert.deepEqual(spawned.args, ['show', 'Hello drive']);
    } else {
      // Daemon binary not built on this machine: honest skip, still green.
      assert.equal(status, 'unavailable');
    }
  } finally {
    if (realBin !== undefined) process.env.CORTEX_COMPUTER_CAPTIONS = realBin;
  }
});
