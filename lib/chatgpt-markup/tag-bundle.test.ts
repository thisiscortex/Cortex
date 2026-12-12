// @ts-expect-error Bun's test types are not part of the Cortex typecheck.
import { expect, test } from 'bun:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { parseChatGptMarkup } from './parse';
import { setTagAliases } from './tag-aliases';
import { verifySignedTagBundle } from './tag-bundle-server';

test('signed aliases render existing primitives and preserve matching tag names', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const payload = JSON.stringify({ schema: 1, version: 1, aliases: {
    SummaryCard: 'card', SectionHeading: 'title', StatusBadge: 'badge',
  } });
  const signature = sign(null, Buffer.from(payload), privateKey).toString('base64url');
  const envelope = { payload, signature };
  expect(() => verifySignedTagBundle({ ...envelope, payload: payload.replace('badge', 'text') }, publicKey)).toThrow();
  const bundle = verifySignedTagBundle(envelope, publicKey);
  setTagAliases(bundle.aliases);
  try {
    expect(parseChatGptMarkup('<SummaryCard><SectionHeading>Summary</SectionHeading><StatusBadge value="Ready"/></SummaryCard>')).toEqual([
      { name: 'card', attrs: {}, children: [
        { name: 'title', attrs: {}, children: ['Summary'] },
        { name: 'badge', attrs: { value: 'Ready' }, children: [] },
      ] },
    ]);
    expect(parseChatGptMarkup('`<StatusBadge/>`')).toBeNull();
    expect(parseChatGptMarkup('<SummaryCard>text</card>')).toBeNull();
  } finally { setTagAliases({}); }
});
