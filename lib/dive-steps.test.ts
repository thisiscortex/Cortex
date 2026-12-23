import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readDiveSteps } from './dive-steps';

test('finds a task by its prompt, also inside an exec script', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dive-steps-'));
  const dir = path.join(root, 'dive-transcripts');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, '2026-01-01T00-00-00-000Z-mcp_a.jsonl'), [
    { type: 'start', at: '2026-01-01T00:00:00.000Z', prompt: 'open TextEdit\nand type' },
    { type: 'command', command: { type: 'computer.click', button: 'left' } },
    { type: 'end', outcome: 'done' },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n{half');
  assert.deepEqual(readDiveSteps(root, 'open TextEdit\nand type').map((s) => s.kind), ['click', 'done']);
  const script = `text(await tools.mcp__computer_control__run_screen_task({prompt:${JSON.stringify('open TextEdit\nand type')}}))`;
  assert.equal(readDiveSteps(root, script).length, 2);
  assert.equal(readDiveSteps(root, 'something else entirely').length, 0);
  assert.equal(readDiveSteps(root, 'open TextEdit\nand type', Date.parse('2026-06-01')).length, 0);
  fs.rmSync(root, { recursive: true, force: true });
});
