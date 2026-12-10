const { expect, test } = require('bun:test');
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { highlightFilePage } from './fileHighlightTokens';
import { renderHighlightedCode } from '@cortex/chat-markdown/highlight';
import type { RootContent } from 'hast';

function textOf(nodes: RootContent[]): string {
  return nodes.map((node): string => node.type === 'text' ? node.value : node.type === 'element' ? textOf(node.children) : '').join('');
}
const htmlOf = (nodes: RootContent[]) => renderToStaticMarkup(createElement(Fragment, null, renderHighlightedCode(nodes)));

test('cropped worker result preserves multiline comment and string token context', () => {
  const comment = highlightFilePage('continues here\n*/\nconst count = 42;', 'ts', '/* context begins\n');
  expect(textOf(comment)).toBe('continues here\n*/\nconst count = 42;');
  expect(htmlOf(comment)).toContain('class="hljs-comment">continues here');
  expect(htmlOf(comment)).toContain('class="hljs-number">42</span>');
  const string = highlightFilePage('continuation";\nconst count = 42;', 'js', 'const label = "prefix ');
  expect(textOf(string)).toBe('continuation";\nconst count = 42;');
  expect(htmlOf(string)).toContain('class="hljs-string">continuation');
});

test('retained context is omitted from serialized output, including JSX expression islands', () => {
  const prefix = '// retained source\n'.repeat(12000) + 'const Card = () => <div>';
  const text = '{true ? 1 : 2}</div>;';
  const nodes = highlightFilePage(text, 'tsx', prefix);
  expect(textOf(nodes)).toBe(text);
  expect(JSON.stringify(nodes).length).toBeLessThan(3000);
  expect(htmlOf(nodes)).toContain('class="hljs-number">1</span>');
});

test('worker work budgets reject oversized source instead of blocking the renderer', () => {
  expect(() => highlightFilePage('x'.repeat(200001), 'ts')).toThrow('highlighting preview limit');
  expect(() => highlightFilePage('const value = 1;', 'ts', 'x'.repeat(2097152))).toThrow('highlighting preview limit');
});
