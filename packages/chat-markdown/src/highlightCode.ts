import type { ReactNode } from 'react';
import { renderHighlightedCode } from './renderCodeTokens';
export { renderHighlightedCode } from './renderCodeTokens';
import { createLowlight } from 'lowlight';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import xml from 'highlight.js/lib/languages/xml';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import diff from 'highlight.js/lib/languages/diff';
import markdown from 'highlight.js/lib/languages/markdown';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import java from 'highlight.js/lib/languages/java';
import type { RootContent } from 'hast';

const highlighter = createLowlight({ c, cpp, javascript, typescript, python, go, rust, java, json, bash, css, xml, sql, yaml, diff, markdown });

// highlight.js delegates JSX tags to XML. Complete expression islands inside
// an XML text leaf still use the JS/TS grammar, without parsing or executing JSX.
function expressionEnd(text: string, start: number): number {
  let depth = 1;
  let quote = '';
  let comment = '';
  for (let i = start + 1; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (comment === '//') { if (char === '\n') comment = ''; continue; }
    if (comment === '/*') { if (char === '*' && next === '/') { comment = ''; i++; } continue; }
    if (quote) {
      if (char === '\\') { i++; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && (next === '/' || next === '*')) { comment = char + next; i++; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i;
  }
  return -1;
}

function renderExpressions(text: string, language: string): RootContent[] {
  const parts: RootContent[] = [];
  let offset = 0;
  while (offset < text.length) {
    const start = text.indexOf('{', offset);
    if (start < 0) break;
    const end = expressionEnd(text, start);
    if (end < 0) break;
    parts.push({ type: 'text', value: text.slice(offset, start + 1) });
    parts.push(...highlighter.highlight(language, text.slice(start + 1, end)).children);
    parts.push({ type: 'text', value: '}' });
    offset = end + 1;
  }
  parts.push({ type: 'text', value: text.slice(offset) });
  return parts;
}

function expressionTokens(nodes: RootContent[], language: string, inXml = false): RootContent[] {
  return nodes.flatMap((node): RootContent[] => {
    if (node.type === 'text') return inXml ? renderExpressions(node.value, language) : [node];
    if (node.type !== 'element') return [node];
    const classes = node.properties.className as string[] | undefined;
    return [{ ...node, children: expressionTokens(node.children, language, inXml || !!classes?.includes('xml')) as typeof node.children }];
  });
}

/** Serializable syntax tree. Safe to run in the file viewer's dedicated worker. */
export function tokenizeCode(code: string, language: string): RootContent[] {
  language = language.toLowerCase();
  if (!highlighter.registered(language)) return [{ type: 'text', value: code }];
  const jsxLanguage = /^(js|jsx|javascript|mjs|cjs)$/.test(language) ? 'javascript'
    : /^(ts|tsx|typescript|mts|cts)$/.test(language) ? 'typescript' : undefined;
  const nodes = highlighter.highlight(language, code).children;
  return jsxLanguage ? expressionTokens(nodes, jsxLanguage) : nodes;
}

export function highlightCode(code: string, language: string): ReactNode {
  try { return renderHighlightedCode(tokenizeCode(code, language)); } catch { return code; }
}
