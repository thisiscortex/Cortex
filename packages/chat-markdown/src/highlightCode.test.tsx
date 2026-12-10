const { expect, test } = require('bun:test');
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { highlightCode } from './highlightCode';

const markup = (source: string, language: string) => renderToStaticMarkup(createElement(Fragment, null, highlightCode(source, language)));
const sourceText = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

test('popular source and config languages emit syntax tokens without changing source', () => {
  const fixtures = [
    ['c', '#include <stdio.h>\nint main(void) { return 42; }'],
    ['cpp', '#include <vector>\nclass Sample { public: int value = 42; };'],
    ['js', 'export const square = (value) => value * value;'],
    ['ts', 'interface Sample { value: number }\nconst value: Sample = { value: 42 };'],
    ['python', 'def square(value: int) -> int:\n    return value * value'],
    ['go', 'package main\nfunc main() { value := 42; println(value) }'],
    ['rust', 'fn main() { let value: i32 = 42; println!("{}", value); }'],
    ['java', 'public class Sample { public static void main(String[] args) {} }'],
    ['bash', '#!/bin/bash\nif [ -f "sample.txt" ]; then echo "hello"; fi'],
    ['json', '{"enabled": true, "count": 42}'],
    ['yaml', 'enabled: true\nitems:\n  - sample'],
    ['html', '<section class="card">Hello</section>'],
    ['css', '.card { color: red; padding: 12px; }'],
    ['sql', 'SELECT name FROM samples WHERE id = 42;'],
    ['markdown', '# Title\n\n**Bold** and `code`.'],
  ];
  for (const [language, source] of fixtures) {
    const html = markup(source, language);
    expect(html).toContain('hljs-');
    expect(sourceText(html)).toBe(source);
  }
});

test('JSX and TSX include tags and expression tokens with nested braces and strings intact', () => {
  for (const language of ['jsx', 'tsx']) {
    const source = (language === 'tsx' ? 'interface Props { count: number }\n' : '')
      + 'const Card = ({ count }) => <div>{count + 1}{({ value: "}" }).value}{true ? 2 : 3}</div>;';
    const html = markup(source, language);
    expect(html).toContain('hljs-tag');
    expect(html).toContain('class="hljs-number">1</span>');
    expect(html).toContain('class="hljs-number">2</span>');
    expect(sourceText(html)).toBe(source);
    if (language === 'tsx') expect(html).toContain('class="hljs-built_in">number</span>');
  }
});

test('diff fences emit addition/deletion/meta tokens without changing source', () => {
  const source = '@@ -1 +1 @@\n-old\n+new\n';
  const html = markup(source, 'diff');
  expect(html).toContain('class="hljs-meta">@@ -1 +1 @@</span>');
  expect(html).toContain('class="hljs-deletion">-old</span>');
  expect(html).toContain('class="hljs-addition">+new</span>');
  expect(sourceText(html)).toBe(source);
});

test('hostile code remains text and plain/unknown languages remain readable', () => {
  const source = '<script>window.stolen = true</script> & "quoted"';
  expect(markup(source, 'html')).not.toContain('<script>');
  expect(sourceText(markup(source, 'html'))).toBe(source);
  expect(markup('plain text', 'plaintext')).toBe('plain text');
  expect(markup('plain text', 'unknown-language')).toBe('plain text');
});
