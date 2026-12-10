'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { isClaudeAuthCallbackUrl, parseClaudeAuthCodeFromPageText, readClaudeAuthCodeFromPage } = require('./claude-auth-callback');

const CODE = 'abcDEF123_-xyz0123456789abcdefghijklmnopqrstuvwxyz0123456789#stateValue_123-abcdefghijkl';

test('only the exact callback origin and path match', () => {
  assert.equal(isClaudeAuthCallbackUrl('https://platform.claude.com/oauth/code/callback'), true);
  assert.equal(isClaudeAuthCallbackUrl('https://platform.claude.com/oauth/code/callback?x=1'), true);
  for (const url of [
    'https://platform.claude.com/oauth/code/callback/extra',
    'https://platform.claude.com/other',
    'https://evil.example/oauth/code/callback',
    'https://platform.claude.com.evil.example/oauth/code/callback',
    'http://platform.claude.com/oauth/code/callback',
    'https://claude.ai/oauth/code/callback',
    'not a url',
    '',
  ]) assert.equal(isClaudeAuthCallbackUrl(url), false, url);
});

test('parses the code after the marker and ignores the button label', () => {
  assert.equal(parseClaudeAuthCodeFromPageText(`Authentication code\nPaste this into Claude Code:\n${CODE}\nCopy code\n`), CODE);
  assert.equal(parseClaudeAuthCodeFromPageText(`Paste this into Claude Code:\n\n  ${CODE}  \r\nCopy code`), CODE);
});

test('rejects pages without the marker or a plausible code', () => {
  assert.equal(parseClaudeAuthCodeFromPageText(CODE), null);
  assert.equal(parseClaudeAuthCodeFromPageText('Paste this into Claude Code:\nCopy code'), null);
  assert.equal(parseClaudeAuthCodeFromPageText('Paste this into Claude Code:\nshort'), null);
  assert.equal(parseClaudeAuthCodeFromPageText(null), null);
});

test('page reads happen only on the callback URL', async () => {
  let scripts = 0;
  const page = (url) => ({
    isDestroyed: () => false,
    getURL: () => url,
    executeJavaScript: async () => { scripts += 1; return `Paste this into Claude Code:\n${CODE}`; },
  });
  assert.equal(await readClaudeAuthCodeFromPage(page('https://platform.claude.com/oauth/code/callback')), CODE);
  assert.equal(await readClaudeAuthCodeFromPage(page('https://evil.example/oauth/code/callback')), null);
  assert.equal(scripts, 1, 'no script runs on other origins');
});
