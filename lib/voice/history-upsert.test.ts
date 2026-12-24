// @ts-expect-error bun:test is provided by the runner, not by the project types.
import { expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVoiceHistoryFile, upsertVoiceHistoryFile } from './history-store';

test('a line written again replaces its text and keeps its place and time', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-upsert-'));
  const file = path.join(directory, 'history.jsonl');
  try {
    upsertVoiceHistoryFile(file, { id: 'a', role: 'user', text: 'Can you', timestamp: 1 });
    upsertVoiceHistoryFile(file, { id: 'b', role: 'assistant', text: 'Yes', timestamp: 2 });
    upsertVoiceHistoryFile(file, { id: 'a', role: 'user', text: 'Can you hear me', timestamp: 9 });

    expect(readVoiceHistoryFile(file)).toEqual([
      { id: 'a', role: 'user', text: 'Can you hear me', timestamp: 1 },
      { id: 'b', role: 'assistant', text: 'Yes', timestamp: 2 },
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
