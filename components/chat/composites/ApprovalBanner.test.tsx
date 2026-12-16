// @ts-nocheck -- Bun's test module is intentionally outside the production tsconfig.
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../../messages/en.json';
import { ApprovalInline } from './ApprovalBanner';

test('MCP approval renders Reply in chat only when the host offers it', () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ApprovalInline
        approval={{
          kind: 'tool', title: 'Add MCP server "github"?', command: 'npx -y github-mcp',
          reason: 'This change applies to every Codex chat, not only this one.',
          body: 'Environment:\n• GITHUB_TOKEN: ••••',
        }}
        availableDecisions={['allow', 'deny', 'reply_in_chat']}
        onDecision={() => {}}
      />
    </NextIntlClientProvider>,
  );
  expect(html).toContain('Reply in chat');
  expect(html).toContain('Allow once');
  expect(html).toContain('Deny');
  expect(html).toContain('GITHUB_TOKEN: ••••');
  expect(html).not.toContain('Always allow this action');
  expect(html).not.toContain('Approve all for conversation');
});

test('ordinary approvals do not inherit Reply in chat when decisions are unspecified', () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ApprovalInline
        approval={{ kind: 'command', title: 'Install package?', command: 'npm install example' }}
        onDecision={() => {}}
      />
    </NextIntlClientProvider>,
  );
  expect(html).not.toContain('Reply in chat');
  expect(html).toContain('Allow once');
});

test('an empty provider decision list keeps legacy approval buttons without Reply in chat', () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ApprovalInline
        approval={{ kind: 'command', title: 'Install package?', command: 'npm install example' }}
        availableDecisions={[]}
        onDecision={() => {}}
      />
    </NextIntlClientProvider>,
  );
  expect(html).toContain('Allow once');
  expect(html).toContain('Deny');
  expect(html).not.toContain('Reply in chat');
});

test('raw provider decision aliases fall back to legacy approval buttons', () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ApprovalInline
        approval={{ kind: 'command', title: 'Install package?', command: 'npm install example' }}
        availableDecisions={['accept', 'decline'] as never[]}
        onDecision={() => {}}
      />
    </NextIntlClientProvider>,
  );
  expect(html).toContain('Allow once');
  expect(html).toContain('Deny');
  expect(html).not.toContain('Reply in chat');
});

test('session script approval exposes code without conversation-wide Full mode', () => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <ApprovalInline
        approval={{ kind: 'tool', title: 'Run a script', body: 'return document.title;' }}
        availableDecisions={['allow', 'allow_session_injections', 'deny']}
        onDecision={() => {}}
      />
    </NextIntlClientProvider>,
  );
  expect(html).toContain('Approve all scripts for this session');
  expect(html).toContain('return document.title;');
  expect(html).not.toContain('Approve all for conversation');
  expect(html).not.toContain('Always allow this action');
});
