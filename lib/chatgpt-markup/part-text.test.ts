import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatGptPartText } from './part-text';

test('voice turns read like typed ones, and other parts add nothing', () => {
  const parts = ['typed ', { content_type: 'audio_transcription', text: 'spoken' }, { content_type: 'image_asset_pointer' }, null];
  assert.equal(parts.map(chatGptPartText).join(''), 'typed spoken');
});
