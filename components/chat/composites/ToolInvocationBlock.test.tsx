import React from 'react';
// A tool call whose input has not arrived yet (a just-started live call, or a
// transcript entry mid-assembly) must still render instead of crashing the
// page. Regression test for the full-window "This page could not be displayed"
// TypeError (Cannot read properties of undefined (reading 'split')) from
// summarizeToolUse -> firstLine(stringifyToolInput(undefined, {})).
const { describe, expect, test } = require('bun:test');
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../../messages/en.json';
import {
  stringifyToolInput,
  summarizeToolUse,
  ToolUseView,
} from './ToolInvocationBlock';

describe('tool call without input', () => {
  test('stringifyToolInput always returns a string', () => {
    expect(stringifyToolInput(undefined, {})).toBe('');
    expect(stringifyToolInput(null, {})).toBe('null');
    expect(stringifyToolInput('{"command":"ls"}', {})).toContain('ls');
    expect(stringifyToolInput('not-json{{{', {})).toBe('not-json{{{');
  });
  test('summarizeToolUse handles a missing input', () => {
    const summary = summarizeToolUse({ name: 'bash', input: undefined });
    expect(summary.title).toBe('Bash');
    expect(typeof summary.primary).toBe('string');
  });
  test('ToolUseView renders a missing input without throwing', () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ToolUseView tool={{ name: 'edit_file', input: undefined }} />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('tool-use');
  });
});
