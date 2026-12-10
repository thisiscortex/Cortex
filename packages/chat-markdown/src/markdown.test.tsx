import React from 'react';
// Bun executes this test; the application typecheck does not include Bun globals.
const { describe, expect, test } = require('bun:test');
import { renderToStaticMarkup } from 'react-dom/server';
import MarkdownMessage from './MarkdownMessage';
import CodeBlock from './CodeBlock';
import { splitMarkdownBlocks } from './splitMarkdownBlocks';
import { MarkdownPathContext, MarkdownProjectPathContext } from './MarkdownPathContext';
import { markdownFixtures } from '../fixtures/messages';

function render(text: string, streaming = false, highlightSlashCommand = false) {
  return renderToStaticMarkup(
    <MarkdownPathContext.Provider value="/tmp/project"><MarkdownMessage text={text} streaming={streaming} highlightSlashCommand={highlightSlashCommand} /></MarkdownPathContext.Provider>);
}

describe('CommonMark and GFM', () => {
  test('headings, lists, table alignment and hard line breaks', () => {
    const html = render('# Heading\n\n1. Parent\n   - Child\n\n| Name | Value |\n|:---|---:|\n| A | 42 |\n\nOne\nTwo');
    for (const tag of ['<h1>', '<ol>', '<ul>', '<table>', 'text-align:right', 'One<br/>']) expect(html).toContain(tag);
  });
  test('references remain in one semantic document', () => {
    const text = '[docs][ref]\n\n[ref]: https://example.com';
    expect(splitMarkdownBlocks(text)).toEqual([text]);
    expect(render(text)).toContain('href="https://example.com"');
  });
  test('fence language is metadata; code is escaped and copied without it', () => {
    const html = render('```typescript\nconst a = "<tag>";\n```');
    expect(html).toContain('typescript</span>');
    expect(html).toContain('const a = &quot;&lt;tag&gt;&quot;;');
  });
  test('code blocks expose an icon copy control and a wrap toggle in the toolbar', () => {
    const html = render('```js\nlet x = 1;\n```');
    expect(html).toMatch(/<button[^>]*aria-label="Copy code"[^>]*title="Copy code"[^>]*><svg/);
    expect(html).toContain('Truncate lines');
  });
  test('code rows carry a line-number gutter starting at one', () => {
    const html = render('```js\nconst a = 1;\nconst b = 2;\n```');
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html).toContain('counter-reset:code-line 0');
    expect(html).toContain('const a = 1;');
  });
  test('startLine offsets the gutter', () => {
    const html = renderToStaticMarkup(<CodeBlock code={'a\nb'} language="js" startLine={41} />);
    expect(html).toContain('counter-reset:code-line 40');
  });
  test('diff fences keep unified hunks and mark the block', () => {
    const html = render('```diff\n@@ -1 +1 @@\n-old\n+new\n```');
    expect(html).toContain('data-diff="true"');
    expect(html).toContain('-old');
    expect(html).toContain('+new');
  });
  test('truncate mode is one toggle away from the default wrap mode', () => {
    const html = renderToStaticMarkup(<CodeBlock code={'short\naveryverylongline'} language="js" defaultWrap={false} />);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('>Wrap lines</button>');
    expect(render('```js\nlet x = 1;\n```')).toContain('aria-pressed="false"');
  });
  test('Mermaid source stays readable without a fence renderer slot', () => {
    const source = 'flowchart LR\n  Request --> Render';
    const html = render(`\`\`\`mermaid\n${source}\n\`\`\``);
    expect(html).toContain('mermaid</span>');
    expect(html).toContain('Request --&gt; Render');
    expect(html).toContain('aria-label="Copy code"');
    expect(html).not.toMatch(/<(script|iframe|object|foreignObject)\b/i);
  });
  test('table copy keeps text labels that distinguish formats', () => {
    const html = render('| A |\n|---|\n| 1 |');
    expect(html).toContain('>Copy Markdown</button>');
    expect(html).toContain('>Copy TSV</button>');
  });
  test('untrusted HTML and schemes stay inert', () => {
    const html = render('<script>alert(1)</script>\n\n[bad](javascript:alert%281%29) [ok](mailto:reader@example.com) ![bad](data:text/html,evil)');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('src="data:');
    expect(html).toContain('href="mailto:reader@example.com"');
  });
  test('default links render without host file targets', () => {
    expect(render('[docs](https://example.com)')).toContain('target="_blank"');
    expect(render('`src/main.cpp:42`')).toContain('<code>src/main.cpp:42</code>');
  });
  test('over-budget code blocks stay plain with a Claude-style notice', () => {
    const big = `line\n`.repeat(2001);
    const html = renderToStaticMarkup(<CodeBlock code={big} language="js" />);
    expect(html).toContain('Syntax highlighting paused for this large block');
    expect(html).toContain('line');
    expect(render('```js\nlet x = 1;\n```')).not.toContain('Syntax highlighting paused');
  });
  test('unrenderable images keep alt/title text, else the bare URL (Claude parity)', () => {
    expect(render('![diagram](file.png)')).toContain('diagram (file.png)');
    expect(render('![](file.png)')).toContain('file.png');
    expect(render('![diagram "Fig 1"](file.png)')).toContain('diagram &quot;Fig 1&quot; (file.png)');
    const html = render('![bad](data:text/html,evil)');
    expect(html).not.toContain('src="data:');
    expect(html).toContain('bad (data:text/html,evil)');
  });
  test('a codespan that is one bare URL becomes a link; other code stays literal', () => {
    const html = render('`https://example.com/docs`');
    expect(html).toContain('<a href="https://example.com/docs"');
    expect(html).toContain('<code>https://example.com/docs</code>');
    expect(render('`src/main.cpp:42`')).toContain('<code>src/main.cpp:42</code>');
    expect(render('`echo https://example.com`')).not.toContain('<a href=');
  });
  test('owner/repo issue refs linkify like Claude; bare and non-numeric refs stay text', () => {
    const html = render('See acme/app#123 for details');
    expect(html).toContain('<a href="https://github.com/acme/app/issues/123"');
    expect(html).toContain('acme/app#123</a>');
    expect(render('See #123')).not.toContain('<a href=');
    expect(render('See acme/app#abc')).not.toContain('<a href=');
    expect(render('`acme/app#123`')).toContain('<code>acme/app#123</code>');
    expect(render('`acme/app#123`')).not.toContain('issues/123');
    expect(render('[acme/app#123](https://example.com)')).toContain('href="https://example.com"');
    expect(render('[acme/app#123](https://example.com)')).not.toContain('issues/123');
    expect(render('[acme/app#123][r]\n\n[r]: https://example.com')).not.toContain('issues/123');
    const multi = render('see acme/app#1 and other/repo#22 end');
    expect(multi.match(/issues\/\d+/g)).toEqual(['issues/1', 'issues/22']);
    expect(multi).toContain('and <a href="https://github.com/other/repo/issues/22"');
    expect(multi).toContain('</a> end');
  });
  test('table headers carry scope for assistive tech (Claude linearizes tables)', () => {
    expect(render('| A |\n|---|\n| 1 |')).toContain('<th scope="col"');
  });
  test('nested ordered lists use depth markers like Claude (CSS: 1/a/i)', () => {
    const { readFileSync } = require('node:fs');
    const css = readFileSync(new URL('./markdown.module.css', import.meta.url), 'utf8');
    expect(css).toContain('.markdown ol ol { list-style: lower-alpha; }');
    expect(css).toContain('.markdown ol ol ol { list-style: lower-roman; }');
    expect(render('1. a\n   1. b').match(/<ol/g)).toHaveLength(2);
  });
  test('only a leading slash command gets highlighted', () => {
    const html = render('/review this\n\n/later', false, true);
    expect(html.match(/class="slash-command"/g)).toHaveLength(1);
    expect(html).toContain('class="slash-command">/review</span>');
  });
});

describe('streaming prefixes', () => {
  test('repairs emphasis and links without exposing partial targets', () => {
    expect(render('**hello', true)).toContain('<strong>hello</strong>');
    const html = render('[label](https://exam', true);
    expect(html).toContain('label');
    expect(html).not.toContain('href="https://exam');
    expect(html).not.toContain('](');
  });
  test('withholds only the partial data row; finalization includes it', () => {
    expect(render('| Name | Value |\n|---|', true)).not.toContain('|---|');
    const text = '| Name | Value |\n|---|---|\n| A | unfinished';
    expect(render(text, true)).toContain('<table>');
    expect(render(text, true)).not.toContain('unfinished');
    expect(render(text, false)).toContain('unfinished');
    expect(render('```text\n' + text, true)).toContain('unfinished');
    expect(render(text.split('\n').map(line => '    ' + line).join('\n'), true)).toContain('unfinished');
    expect(render('| Name | Link |\n|---|---|\n| A | [docs][r] |\n\n[r]: https://example.com', true)).toContain('href="https://example.com"');
  });
  test('all fixture prefixes render safely; completed input retains intended syntax', () => {
    for (const [, text] of markdownFixtures) {
      for (let i = 1; i < text.length; i += 11) {
        const html = render(text.slice(0, i), true);
        expect(html).not.toMatch(/<(script|iframe|object)\b/i);
      }
      expect(render(text)).toBeTruthy();
    }
  });
});

describe('inline visualize directives', () => {
  const directive = 'visualize{"path":"/Users/test/chart.html","mode":"wide"}';
  test('host-free directive renders source text without iframes', () => {
    const html = render(directive);
    expect(html).not.toContain('<iframe');
    expect(html).toContain('visualize{');
  });
  test('user, code, inline mentions stay literal', () => {
    expect(renderToStaticMarkup(<MarkdownMessage text={directive} variant="user" />)).toContain('visualize{');
    for (const text of ['`' + directive + '`', '```text\n' + directive + '\n```', 'Mention ' + directive]) expect(render(text)).toContain('visualize{');
  });
  test('invalid standalone JSON keeps source', () => {
    expect(render('visualize{"path":"relative.html"}')).toContain('visualize{');
  });
});

describe('unboxed tags stay literal without the ChatGPT markup plugin', () => {
  test('box markers render as escaped text in the host-free pipeline', () => {
    expect(render('<box>orphan')).toContain('&lt;box&gt;');
    expect(render('<box>literal</box>')).toContain('&lt;box&gt;');
  });
});
