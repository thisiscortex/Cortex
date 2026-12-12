import { createProgramStore, ProgramStoreContext } from './chatgpt/ChatGptProgram';
import { setTagAliases } from '@/lib/chatgpt-markup/tag-aliases';
import { OTHER_COMPONENT_TAGS } from '@/lib/chatgpt-markup/componentNames';
import React from 'react';
// Bun executes this test; the application typecheck does not include Bun globals.
const { describe, expect, test } = require('bun:test');
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../messages/en.json';
import MarkdownMessage from './MarkdownMessage';
import { MarkdownPathContext, MarkdownProjectPathContext } from './MarkdownPathContext';
import { WebArtifactBoundary } from '../web-artifacts/WebArtifactContext';

/** Cortex-owned behavior over the shared package: file targets, GPT widgets, visualize. */
function render(text: string, streaming = false) {
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <MarkdownPathContext.Provider value="/tmp/project"><MarkdownMessage text={text} streaming={streaming} /></MarkdownPathContext.Provider>
  </NextIntlClientProvider>);
}

function renderNestedDocument(text: string) {
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <MarkdownProjectPathContext.Provider value="/tmp/project">
      <MarkdownPathContext.Provider value="/tmp/project/plans/file-viewer">
        <MarkdownMessage text={text} />
      </MarkdownPathContext.Provider>
    </MarkdownProjectPathContext.Provider>
  </NextIntlClientProvider>);
}

function renderRemote(text: string, streaming = false, variant: 'assistant' | 'user' | 'compact' = 'assistant', owner = 'chatgpt:test') {
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <MarkdownPathContext.Provider value="/tmp/local-session">
      <WebArtifactBoundary owner={owner} onOpenUrl={() => {}}><MarkdownMessage text={text} streaming={streaming} variant={variant} /></WebArtifactBoundary>
    </MarkdownPathContext.Provider>
  </NextIntlClientProvider>);
}

describe('Cortex file targets', () => {
  test('paths with spaces and line locations route to filesystem actions', () => {
    expect(render('[report](</tmp/my report.html>)')).toContain('title="Open /tmp/my report.html"');
    expect(render('[code](lib/file.ts:12:4)')).toContain('title="Open /tmp/project/lib/file.ts"');
    expect(render('![bad](file://%zz)')).not.toContain('<img');
  });
  test('relative inline files and media retain original file targets', () => {
    expect(render('`src/main.cpp:42`')).toContain('title="Open /tmp/project/src/main.cpp"');
    const media = render('[Screenshot](assets/shot.png)');
    expect(media).toContain('title="Open /tmp/project/assets/shot.png"');
    expect(media).not.toContain('target="_blank"');
    const video = render('[Recording](assets/recording.mp4)');
    expect(video).toContain('<video');
    expect(video).toContain('path=%2Ftmp%2Fproject%2Fassets%2Frecording.mp4');
    expect(render('`/review`')).not.toContain('chat-file-path');
  });
  test('Git revision ranges stay code instead of becoming dummy file links', () => {
    for (const range of ['aee89688..1b6e7bb1', 'aee89688...1b6e7bb1', 'main..feature']) {
      const html = render(`\`${range}\``);
      expect(html).toContain(`<code>${range}</code>`);
      expect(html).not.toContain('chat-file-path');
      expect(html).not.toContain(`title="Open /tmp/project/${range}"`);
    }
    expect(render('[intentional](aee89688..1b6e7bb1)')).toContain(
      'title="Open /tmp/project/aee89688..1b6e7bb1"',
    );
  });
  test('a codespan that is one bare URL becomes a link (Claude parity)', () => {
    const html = render('`https://example.com/docs`');
    expect(html).toContain('<a href="https://example.com/docs"');
    expect(html).toContain('<code>https://example.com/docs</code>');
    expect(render('`/review`')).not.toContain('<a href=');
  });
  test('nested Markdown separates document-relative links from project-relative inline paths', () => {
    const html = renderNestedDocument('[Baseline](baseline/README.md) `docs/FEATURES.md` [directory](docs/)');
    expect(html).toContain('title="Open /tmp/project/plans/file-viewer/baseline/README.md"');
    expect(html).toContain('title="Open /tmp/project/docs/FEATURES.md"');
    expect(html).not.toContain('title="Open /tmp/project/plans/file-viewer/docs/FEATURES.md"');
    expect(html).not.toContain('title="Open /tmp/project/plans/file-viewer/docs/"');
  });
});

describe('Cortex visualize slots', () => {
  const directive = 'visualize{"path":"/Users/test/chart.html","mode":"wide"}';
  test('assistant custom hName reaches component; streaming stays skeleton', () => {
    expect(render(directive)).toContain('Loading visualization');
    expect(render(directive, true)).toContain('Loading visualization');
    expect(render(directive)).not.toContain('<iframe');
  });
  test('user, code, inline mentions stay literal', () => {
    const userHtml = renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <MarkdownMessage text={directive} variant="user" />
    </NextIntlClientProvider>);
    expect(userHtml).not.toContain('Loading visualization');
    for (const text of ['`' + directive + '`', '```text\n' + directive + '\n```', 'Mention ' + directive]) expect(render(text)).not.toContain('Loading visualization');
  });
  test('invalid standalone JSON keeps source and unavailable note', () => {
    expect(render('visualize{"path":"relative.html"}')).toContain('Visualization unavailable');
    expect(render('visualize{broken}')).toContain('Visualization unavailable');
  });
});

describe('remote website artifacts', () => {
  test('remote conversations do not inherit the local session cwd', () => {
    const html = renderRemote('`index.html`');
    expect(html).not.toContain('Open /tmp/local-session/index.html');
  });
});

describe('ChatGPT sidechat boxes', () => {
  const text = '<box>**SIDECHAT BOX INLINE** — Français ✓</box>\n\n<box>\n\n## SIDECHAT BOX MULTILINE\n\n- First item\n- Second item\n\n| Symbol | Value |\n|---|---:|\n| A | 42 |\n\n<box>SIDECHAT BOX NESTED</box>\n\n</box>\n\nSIDECHAT BOX OUTSIDE\n\n```html\n<box>SIDECHAT BOX LITERAL CODE</box>\n```';
  test('live-observed inline, multiline and nested boxes retain Markdown and literal code', () => {
    const html = renderRemote(text);
    expect(html.match(/<aside class="cortex-markdown-box">/g)).toHaveLength(3);
    for (const fragment of ['<strong>SIDECHAT BOX INLINE</strong>', '<h2>SIDECHAT BOX MULTILINE</h2>', '<ul>', '<table>', 'SIDECHAT BOX NESTED', '<p>SIDECHAT BOX OUTSIDE</p>', '&lt;box&gt;SIDECHAT BOX LITERAL CODE&lt;/box&gt;']) expect(html).toContain(fragment);
    expect(renderRemote(text, true)).toBe(html);
    expect(renderRemote('<box>[docs][ref]</box>\n\n[ref]: https://example.com')).toContain('href="https://example.com"');
  });
  test('CLI, other sidechat providers, user text and code stay literal', () => {
    const box = '<box>literal</box>';
    for (const html of [render(box), renderRemote(box, false, 'user'), renderRemote(box, false, 'assistant', 'claude:test'), renderRemote(box, false, 'assistant', 'gemini:test'), renderRemote('`' + box + '`'), renderRemote('```html\n' + box + '\n```'), renderRemote('\\<box>literal</box>'), renderRemote('[<box>label</box>](https://example.com)'), renderRemote('| Example |\n|---|\n| <box>literal</box> |')]) {
      expect(html).not.toContain('<aside');
      expect(html).toContain('&lt;box&gt;');
    }
  });
  test('attributes and other HTML stay inert', () => {
    const html = renderRemote('<box onclick="evil()" style="display:none">\n\nSafe\n\n<script>evil()</script>\n\n[bad](javascript:evil)\n\n</box>');
    expect(html).toContain('<aside class="cortex-markdown-box">');
    expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');
    expect(html).not.toMatch(/<(script|iframe|object)\b|onclick=|display:none|href="javascript:/i);
    expect(renderRemote('<div><box>literal</box></div>')).not.toContain('<aside');
    expect(renderRemote('<box>\n```html\n</box>\n```\n</box>')).toContain('&lt;/box&gt;');
  });
  test('streaming prefixes and bounded fallback preserve text safely', () => {
    for (let end = 1; end < text.length; end += 5) expect(renderRemote(text.slice(0, end), true)).not.toMatch(/<(script|iframe|object)\b/i);
    for (const source of ['<box>unfinished', '</box>orphan', '<box>'.repeat(33)+'deep'+'</box>'.repeat(33), '<box>x</box>'.repeat(2049)]) {
      const html = renderRemote(source);
      expect(html).not.toContain('<aside');
      expect(html).toContain(source.startsWith('</') ? '&lt;/box&gt;' : '&lt;box&gt;');
    }
  });
});

describe('ChatGPT layout and data components', () => {
  test('bundle aliases use existing components only for ChatGPT replies', () => {
    const text = '<SummaryCard><SectionHeading>Result</SectionHeading><StatusBadge value="Ready"/></SummaryCard>';
    setTagAliases({ SummaryCard: 'card', SectionHeading: 'title', StatusBadge: 'badge' });
    try {
      for (const streaming of [true, false]) {
        const html = renderRemote(text, streaming);
        expect(html).toContain('cortex-gpt-card');
        expect(html).toContain('<h3>Result</h3>');
        expect(html).toContain('Ready');
      }
      expect(renderRemote(text, false, 'assistant', 'claude:test')).not.toContain('cortex-gpt-card');
    } finally { setTagAliases({}); }
  });
  test('layout attributes become bounded CSS and never free-form styles', () => {
    const html = renderRemote('<card size="sm" padding={4}>\n  <row gap={3} align="center">\n    <title size="2xl">Pro</title>\n  </row>\n  <box padding={{x: 3, y: 1}} radius="full" background="green-soft">ok</box>\n  <text color="url(https://evil.test)" size="sm" weight="bold">t</text>\n</card>');
    for (const fragment of ['max-width:360px', 'padding:16px', 'gap:12px', 'align-items:center', 'font-size:1.75em', 'padding-inline:12px', 'border-radius:9999px', 'font-weight:700']) expect(html).toContain(fragment);
    expect(html).not.toContain('url(');
  });
  test('charts draw bars or lines with a legend and keep their numbers', () => {
    const chart = (chartType: string) => renderRemote(`<Chart content={{"chartType":"${chartType}","meta":{"title":"Weight"},"xKey":"w","series":[{"dataKey":"a","label":"Slow","valueSuffix":" kg"},{"dataKey":"b","label":"Fast"}],"data":[{"w":"W1","a":90,"b":89},{"w":"W2","a":88,"b":86}]}}/>`);
    for (const fragment of ['Weight', '<rect', 'cortex-gpt-legend', '90 kg', '<table']) expect(chart('bar')).toContain(fragment);
    expect(chart('line')).toContain('<path d="M');
    expect(chart('radar')).toContain('<details open="">');
    expect(chart('radar')).not.toContain('<svg viewBox');
  });
  test('reply code never shows, even before the server has projected it', () => {
    const reply = '{@body const [n,setN] = DIL.useState(1)}\n<box>\n  <slider value={n} onChange={setN}/>{window.x(n)}\n</box>';
    for (const streaming of [true, false]) {
      const html = renderRemote(reply, streaming);
      expect(html).toContain('Interactive section');
      expect(html).not.toContain('useState');
    }
    expect(render(reply)).toContain('useState');
  });
  test('a button that only opens a page is a link; other handlers stay inert', () => {
    expect(renderRemote('<button onClick={()=>GenUI.openUrl("https://example.com/apk")}>Get</button>')).toContain('href="https://example.com/apk"');
    expect(renderRemote('<button onClick={()=>GenUI.openUrl("javascript:alert(1)")}>Get</button>')).not.toContain('href=');
  });
  test('components ChatGPT knows but Cortex cannot draw never print their tag', () => {
    const html = renderRemote('Before\n\n<StockChart ticker="AAPL" title="Apple"/>\n\n<TabGroup>\n\nInside **tabs**\n\n</TabGroup>');
    expect(html).not.toContain('&lt;');
    for (const fragment of ['Before', 'Apple', 'AAPL', 'Stock chart', 'Inside <strong>tabs</strong>']) expect(html).toContain(fragment);
    expect(renderRemote('`<StockChart/>`')).toContain('&lt;StockChart/&gt;');
  });
  test('links, files, sources, graphs and diagrams draw from their data', () => {
    const html = renderRemote('<LinkCard url="https://example.com/a" title="Doc" snippet="About"/>\n\nSee <FileCite resolved={{"name":"a.pdf","location":"p. 2"}}/> <FollowUp value="More?"/>\n\n<CortexSources data={[{"url":"https://example.com","title":"Ex"}]} />\n\n<CortexGraph data={{"expressions":[{"latex":"y=\\\\frac{x^2}{2}"}],"points":[[1,2],[3,4]]}} />\n\n<CodeBlock language="py" content="print(1)"/>');
    for (const fragment of ['cortex-gpt-linkcard', 'About', 'a.pdf', '↳ More?', 'Sources (1)', 'cortex-gpt-graph', '<circle', '<path d="M', 'print']) expect(html).toContain(fragment);
    expect(html).not.toContain('&lt;');
    expect(renderRemote('<svg viewBox="0 0 10 10">\n  <script>alert(1)</script>\n</svg>')).not.toContain('<script');
  });
});

describe('ChatGPT reply markup', () => {
  test('layout and text primitives become elements, never raw tags', () => {
    const html = renderRemote('<card>\n  <row>\n    <col>\n      <title>Plan A</title>\n      <text>Price <bold>low</bold><br/>best</text>\n    </col>\n    <badge value="New" />\n  </row>\n  <table>\n    <table-row>\n      <table-cell>A</table-cell>\n    </table-row>\n  </table>\n</card>');
    for (const fragment of ['<aside class="cortex-gpt-card">', 'cortex-gpt-row', '<h3>Plan A</h3>', '<strong>low</strong>', '<br/>', 'New', '<td>A</td>']) expect(html).toContain(fragment);
    expect(html).not.toContain('&lt;');
    expect(html).not.toContain('<pre');
    expect(renderRemote('<text>Price <bold>low</bold> best</text>')).toContain('Price <strong>low</strong> best');
  });
  test('components reported as raw text in Cortex', () => {
    const reply = 'Voici <Entity value="Daniel Tammet" category="people"/>, un génie. <Cite refs={["turn1search4"]}/>\n\n<AsyncVideo ref="turn1youtube25"/>\n\n**fin**';
    const html = renderRemote(reply);
    expect(html).toContain('<span class="cortex-gpt-entity">Daniel Tammet</span>');
    expect(html).toContain('<strong>fin</strong>');
    expect(html).not.toMatch(/&lt;|turn1/);
  });
  test('resolved sources, video and map render without loading third-party frames', () => {
    const html = renderRemote('<Cite refs={["a"]} sources={[{"url":"https://www.example.com/x"}]}/>\n\n<AsyncVideo ref="a" video_id={"dQw4w9WgXcQ"}/>\n\n<MapWidgetV2 data={{"points":[{"name":"Harbour Gate","latitude":10.77,"longitude":106.69}]}} />');
    for (const fragment of ['example.com', 'cortex-gpt-video', 'Harbour Gate', 'query=10.77,106.69']) expect(html).toContain(fragment);
    expect(html).not.toContain('<iframe');
  });
  test('a grouped map (V3) lists its places by day instead of showing its code', () => {
    const html = renderRemote('<MapWidgetV3 points={[{"id":"a","name":"Alpine Station","address":"1 Quang Trung"},{"id":"b","name":"Spring Lake","address":"Alpine Town"}]} groups={[{"title":"Day 1","locations":[{"point_id":"a"},{"point_id":"b"}]}]}/>');
    for (const fragment of ['Day 1', 'Alpine Station', 'Spring Lake', 'query=']) expect(html).toContain(fragment);
    expect(html).not.toMatch(/MapWidgetV3|point_id/);
  });
  test('a program with state runs: its controls are live and the values come from the interpreter', () => {
    const html = renderRemote('{@body const [usd,setUsd]=DIL.useState("100")}\n<card>\n  <input inputType="number" value={usd} onChange={setUsd}/>\n  <title>{(Number(usd)*2).toString()}</title>\n  <button onClick={()=>setUsd("5")}>Reset</button>\n</card>');
    for (const fragment of ['cortex-gpt-program', 'type="number"', 'value="100"', '>200<', '<button type="button"']) expect(html).toContain(fragment);
    expect(html).not.toMatch(/useState|setUsd|Interactive section/);
  });
  test('an HTML app block runs in the isolated preview frame and is never printed as code', () => {
    const html = renderRemote('Before\n\n<AppBlock app_block_id="a" title="Stopwatch" variant="inline">\n<div style="x"><script>(()=>{ let n=0 })()</script></div>\n</AppBlock>\n\nAfter');
    expect(html).toContain('Preparing');
    expect(html).not.toMatch(/&lt;div|<script|let n=0|AppBlock/);
    expect(renderRemote('<AppBlock title="Empty"></AppBlock>')).toContain('Empty');
    expect(html).toContain('After');
  });
  test('text props from ChatGPT own registry reach the page as validated CSS', () => {
    const html = renderRemote('<text tabularNums={true} lineThrough={true} strong={true}>12</text>');
    for (const css of ['font-variant-numeric:tabular-nums', 'text-decoration:line-through', 'font-weight:600']) expect(html).toContain(css);
  });
  test('every one of the 355 component names renders from data and never prints its tag or code', () => {
    const state = '{"title":"Sample","subtitle":"Description","temperature_label":"18°C","items":[{"label":"A","value":"1"},{"label":"B","value":"2"}],"rows":[{"name":"X","score":3,"points":9},{"name":"Y","score":4,"points":7}]}';
    for (const name of OTHER_COMPONENT_TAGS.filter(item => item !== 'MemoryCite')) { // a memory citation is deliberately invisible
      const html = renderRemote(`Before\n\n<${name} resolved={${state}}/>\n\nAfter`);
      expect([name, html.includes('Sample')]).toEqual([name, true]);
      expect(html).toContain('After');
      expect(html).not.toContain(`&lt;${name}`);
      expect(html).not.toMatch(/resolved=|\{"title"/);
      expect(renderRemote(`<${name}/>`)).toContain('widget');
    }
  });
  test('sections of one reply share their state', () => {
    const reply = '{@body const [n,setN]=DIL.useState(1)}\n\n<card><text>A {n}</text><slider value={n} onChange={setN}/></card>\n\nMiddle\n\n<card><text>B {n}</text></card>';
    const store = createProgramStore();
    store.values = { n: 7 };
    const html = renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <WebArtifactBoundary owner="chatgpt:test" onOpenUrl={() => {}}>
        <ProgramStoreContext.Provider value={store}><MarkdownMessage text={reply} /></ProgramStoreContext.Provider>
      </WebArtifactBoundary>
    </NextIntlClientProvider>);
    expect(html).toContain('A 7');
    expect(html).toContain('B 7');
    expect(renderRemote(reply)).toContain('B 1');
  });
  test('flashcards and the follow-up quiz are drawn as things to answer', () => {
    const deck = renderRemote(`<LearningFlashcards resolved={${JSON.stringify({ cards: [{ id: 'a', front: 'Bonjour', back: 'Hello' }, { id: 'b', front: 'Merci', back: 'Thanks' }], tap_to_flip_label: 'Tap to flip' })}}/>`);
    expect(deck).toContain('Bonjour');
    expect(deck).toContain('1 / 2');
    expect(deck).not.toContain('Hello');
    const quiz = renderRemote(`<FollowUpQuiz resolved={${JSON.stringify({ title: 'Tell me more', questions: [{ question: 'How long?', answers: ['2 days', '5 days'] }], submit_label: 'Send' })}}/>`);
    expect(quiz).toContain('How long?');
    expect(quiz).toContain('type="checkbox"');
    expect(quiz).toContain('Send');
  });
  test('a learning quiz lets the reader pick answers and says it is not graded here', () => {
    const html = renderRemote(`<LearningQuiz resolved={${JSON.stringify({ title: 'Quiz', questions: [{ id: 'q1', prompt: 'Capital of France?', hint: 'City of light', question_type: 'single_select', options: [{ value: 'a', label: 'Paris' }, { value: 'b', label: 'Rome' }] }, { id: 'q2', prompt: 'Primes?', question_type: 'multi_select', options: [{ value: 'a', label: '2' }] }] })}}/>`);
    for (const part of ['Capital of France?', 'Paris', 'type="radio"', '1 / 2', 'not graded']) expect(html).toContain(part);
  });
  test('a radio group in a reply program is a live control and a quiz written into the tag is checked here', () => {
    const program = renderRemote('{@body const [c,setC]=DIL.useState("")}\n\n<card><radio-group value={c} onChange={setC}><radio value="a">Paris</radio><radio value="b">Rome</radio></radio-group>{#if c!==""}<text>picked {c}</text>{/if}</card>');
    expect(program).toContain('type="radio"');
    expect(program).toContain('Paris');
    const quiz = renderRemote('<LearningQuiz title="Q" questions={[{"id":"q1","type":"single_select","question":"Where is the station?","options":[{"value":"A","label":"Où est la gare ?","feedback":"La gare is the station."},{"value":"B","label":"Où est le musée ?"}],"correctValues":["A"],"hint":"trains"}]}/>');
    expect(quiz).toContain('Where is the station?');
    expect(quiz).toContain('>A<');
    expect(quiz).not.toContain('Check answer');
    expect(quiz).not.toContain('not graded');
  });
  test('fill-blank, sentence-builder, speak and word-bank cards are drawn and run here', () => {
    const fill = renderRemote('<LearningFillBlankCard exercises={[{"id":"a","revision":1,"data":{"title":"T","sentence":"J\'{{blank}} Alpine Town.","options":[{"id":"1","label":"aime"},{"id":"2","label":"vais"}],"correctOptionId":"1","correctLabel":"Right","incorrectLabel":"Wrong"}}]}/>');
    expect(fill).toContain('aime');
    expect(fill).toContain('＿＿＿');
    const build = renderRemote('<LearningSentenceBuilderCard exercises={[{"id":"a","revision":1,"data":{"sentence":"{{blank}} {{blank}}","options":[{"id":"1","label":"Je"},{"id":"2","label":"veux"}],"correctOptionIds":["1","2"]}}]}/>');
    expect(build).toContain('Undo');
    expect(renderRemote('<LearningSpeakCard exercises={[{"id":"a","revision":1,"data":{"text":"Bonjour","labels":{"play":"Écouter"}}}]}/>')).toContain('Écouter');
    const pager = renderRemote('<LearningExercisePager exercises={[{"id":"a","revision":1,"data":{"text":"Salut"}},{"id":"b","revision":1,"data":{"text":"Bonsoir"}}]}/>');
    expect(pager).toMatch(/aria-label="Next"[^>]*disabled|disabled[^>]*aria-label="Next"/);
    expect(renderRemote('<LearningWordBank options={[{"id":"1","label":"hôtel"}]} selectedIds={[]}/>')).toContain('hôtel');
  });
  test('small interactive widgets (checklist, timers, clock, tabs, converter, word card) run from resolved state', () => {
    const draw = (name: string, state: object) => renderRemote(`<${name} resolved={${JSON.stringify(state)}}/>`);
    expect(draw('ChecklistWidget', { sections: [{ name: 'Pack', items: ['Passport', 'Charger'] }] })).toContain('type="checkbox"');
    expect(draw('DigitalStopwatchWidget', { start_time: 0, auto_start: false })).toContain('00:00.00');
    expect(draw('DigitalTimerWidget', { start_time: 90, auto_start: false })).toContain('1:30');
    expect(draw('ClockWidget', { tz_offset_minutes: 420, fixed_tick: 0, location: 'Capital City', time_format: '24h' })).toContain('07:00');
    expect(draw('CopyWordsWidget', { words: [{ value: 'bonjour', description: 'hello' }], copy_label: 'Sao chép' })).toContain('Sao chép');
    expect(draw('TabGroup', { tabs: [{ label: 'Eat' }, { label: 'Play' }], active_tab_id: 'Eat' })).toContain('Play');
    expect(draw('TabbedSectionWidget', { tabs: [{ id: 'a', label: 'A', title: 'Title', content: 'Content' }] })).toContain('Content');
    expect(draw('MultipleChoiceBlockV2', { options: [{ value: 'a', label: 'One' }], correct_value: 'a' })).toContain('One');
    expect(draw('WordCardWidget', { spelling: { headword: 'lac', alt: [] }, translationPairs: [], forms: [], examples: [], langFrom: 'fr' })).toContain('lac');
    expect(draw('CurrencyConverterV2WidgetWithSource', { base_amount: 1, exchange_rate: 25979, from_currency: 'USD', to_currency: 'VND', footer_label: 'Investing.com' })).toContain('25');
    expect(draw('LearningCourse', { title: 'French', goal_label: 'Goal', lessons: [{ id: '1', title: 'Greetings', status: 'completed' }, { id: '2', title: 'Book a room', status: 'next' }] })).toContain('Book a room');
    const choice = renderRemote('<LearningImageChoiceCard exercises={[{"id":"a","revision":1,"data":{"question":"Which one is the lake?","options":[{"id":"1","src":"https://x.test/a.png","alt":"lac"}],"correctOptionId":"1"}}]}/>');
    expect(choice).toContain('Which one is the lake?');
    const table = draw('NbaStandingsWidgetWithSource', { title: 'NBA', teamHeader: 'Team', defaultConferenceId: 'e', conferences: [{ id: 'e', name: 'East', divisions: [{ id: 'd', headers: [{ key: 'w', text: 'W' }], teams: [{ id: '1', rank: 1, name: 'Celtics', values: [{ text: '40' }] }] }] }, { id: 'w', name: 'West', divisions: [] }] });
    expect(table).toContain('Celtics');
    expect(table).toContain('West');
    expect(draw('NbaScores', { title: 'Scores', rows: [{ key: 'r', games: [{ key: 'g', game: { teams: [{ name: 'Lakers', score: 101 }, { name: 'Suns', score: 99 }], statusText: 'Final' } }] }] })).toContain('Lakers');
    expect(draw('SoccerGames', { games: [{ id: '1', home: { name: 'Arsenal', score_label: '2' }, away: { name: 'Leeds', score_label: '1' }, status_label: 'FT' }] })).toContain('Arsenal');
    expect(draw('NbaBoxscore', { game: { home: { alias: 'LAL', score_label: '101' }, away: { alias: 'PHX', score_label: '99' } }, scoring_periods: [{ label: 'Q1', home_points: 25, away_points: 20 }] })).toContain('Q1');
    expect(draw('FlightCard', { airline_name: 'Vietjet', departure_airport_code: 'SGN', arrival_airport_code: 'DLI', price_label: '800.00 USD' })).toContain('SGN');
    expect(draw('F1StandingsWidgetWithSource', { display_title: 'F1', tabs: [{ id: 'd', label: 'Drivers', entity_header: 'Driver', headers: [{ text: 'Pts' }], rows: [{ rank: 1, name: 'Norris', values: [{ text: '300' }] }] }] })).toContain('Norris');
    expect(draw('F1RacesWidgetWithSource', { races: [{ id: 'r', label: 'Monaco', track_label: 'Circuit', sessions: [{ id: 's', label: 'Race', stat_header: 'Time', rows: [{ rank: 1, name: 'Leclerc', stat: '1:30' }] }], schedule_items: [{ id: 'x', label: 'Qualifying', time_label: 'Sat' }] }] })).toContain('Leclerc');
    expect(draw('LedgerRecentTransactions', { title: 'Recent', sensitive_values_hidden: true, transactions: [{ id: '1', display_name: 'Highlands', amount_label: '-45.000', masked_amount_label: '••••', category_label: 'Coffee', date_label: 'Hôm nay' }] })).toContain('••••');
    expect(draw('LedgerWatchlistWidget', { title: 'Watchlist', rows: [{ id: 'n', ticker: 'NVDA', name: 'NVIDIA', price_label: '129,86', day_change_percent_label: '-0.77%', day_change_percent_direction: 'down' }] })).toContain('NVDA');
    expect(draw('LedgerSpendByCategoryWidget', { title: 'Spend', month_views: [{ month: 'Dec', option_label: 'Dec', categories: [{ id: 'f', label: 'Dining', amount_label: '1.2tr', pct_short_label: '40%', filled_pct: 40 }] }] })).toContain('Dining');
    expect(draw('UsElectionResults', { title: 'Mayor', candidates: [{ candidate_id: '1', name: 'Ann', party: 'D', share_label: '52%', votes_label: '10,000', bar_width: 52, color: '#2563eb' }] })).toContain('Ann');
    expect(draw('UsBalanceOfPower', { title: 'Congress', chambers: [{ title: 'Senate', rows: [{ label: 'D', won: 48 }], segments: [{ weight: 48, color: '#00f' }] }] })).toContain('Senate');
    expect(draw('UsBallotMeasureResults', { title: 'Prop 1', options: [{ label: 'Yes', share_label: '60%' }] })).toContain('Yes');
    expect(draw('CreateInteractivePoll', { question: 'Where to?', shared_post: { options: [{ id: 'a', label: 'Alpine Town', vote_count: 3 }] } })).toContain('Alpine Town');
    expect(draw('ImageGenWidget', { url: 'https://x.test/a.png' })).toContain('a.png');
    expect(draw('FlightResults', { items: [{ candidate_id: '1', airline: 'Vietjet', price: '800.00 USD', time_range: '06:00–07:10', duration: '1h10', stops: 'Nonstop' }] })).toContain('Vietjet');
    expect(draw('CricketSingleMatch', { title: 'IND v AUS', status_text: 'Live', home_display: { name: 'IND' }, left_display: '120/2', show_scores: true })).toContain('120/2');
    const t = (c: string, f: string) => ({ label_c: c, label_f: f });
    expect(draw('WeatherWidgetV3WithSource', { unit: 'C', forecast: { location_label: 'Alpine Town', daily: [{ date_key: 'a', label: 'T4', description: 'Rain', high: t('25°', '77°'), low: t('15°', '59°') }] } })).toContain('25°');
    expect(draw('StockChart', { asset_display_name: 'NVIDIA', current_price_text: '129,86', default_range: '1W', timeframe_order: ['1W'], timeframe_configs: { '1W': { label: '1W', summary: { price_change_text: '−1,01', trade_date_text: '08/12' }, chart: { xAxis: 'date', series: [{ dataKey: 'price', label: 'NVDA' }], data: [{ date: 'a', price: 1 }, { date: 'b', price: 2 }] } } } })).toContain('129,86');
    const units = { category: 'length', top_unit: 'm', bottom_unit: 'km', top_amount: 1000, bottom_amount: 1, categories_map: { length: { options_list: ['m', 'km'], options_names: { m: 'Mét', km: 'Ki-lô-mét' } } }, conversion_coefficients: { m: { slope: 1, intercept: 0 }, km: { slope: 1000, intercept: 0 } } };
    expect(draw('UnitConverterWidget', units)).toContain('Ki-lô-mét');
  });
  test('data widgets draw their resolved state, whichever of the 267 components they are', () => {
    const html = renderRemote('<StockChart resolved={{"asset_display_name":"NVIDIA","current_price_text":"$120.5","metrics_display":[{"label":"Open","value":"118"},{"label":"High","value":"121"},{"label":"Low","value":"117"}]}}/>');
    for (const fragment of ['cortex-gpt-widget', 'NVIDIA', 'Current price', '$120.5', '<small>Open</small>118']) expect(html).toContain(fragment);
    expect(html).not.toMatch(/StockChart|open in ChatGPT/);
    expect(renderRemote('<WeatherWidgetWithSource title="Alpine Town" temperature_label="18°C"/>')).toContain('18°C');
    expect(renderRemote('<NbaScores/>')).toContain('open in ChatGPT');
    expect(renderRemote('<FollowUpPillGroup resolved={{"actions":["Hotel suggestions","Rent a car"]}}/>')).toContain('Rent a car');
  });
  test('code, other providers and unsafe URLs stay inert; half-written tags are hidden', () => {
    expect(renderRemote('```jsx\n<Entity value="x"/>\n```')).toContain('&lt;Entity');
    expect(render('<Entity value="x"/>')).toContain('&lt;Entity');
    expect(renderRemote('<link href="javascript:alert(1)">bad</link> <image src="file:///etc/passwd"/> <html-view><script>x()</script></html-view>')).not.toMatch(/javascript:|file:|<script/);
    expect(renderRemote('<box>\n\ncut off reply')).toContain('<aside class="cortex-markdown-box">');
    expect(renderRemote('Hello <AsyncVideo ref="tu', true)).not.toContain('AsyncVideo');
    expect(renderRemote('<card>\n<text>partial', true)).toContain('partial');
    expect(renderRemote('<card>\n<text>partial', true)).not.toContain('&lt;');
  });
  test('AsyncImage draws its picture, or its query when unresolved', () => {
    const html = renderRemote('<AsyncImage query="NTC sensor" aspectRatio="1:1" maxWidth="112px" fit="contain" image={{"src":"https://img.test/a","href":"https://shop.test/x"}}/>');
    for (const fragment of ['cortex-gpt-image', 'max-width:112px', 'object-fit:contain', 'https://img.test/a', 'https://shop.test/x']) expect(html).toContain(fragment);
    expect(renderRemote('<AsyncImage query="NTC sensor"/>')).toContain('<p class="cortex-gpt-caption">NTC sensor</p>');
  });
  test('writing blocks become a copyable card', () => {
    const html = renderRemote('Sample:\n\n:::writing{variant="standard" id="1" title="Notice"}\nDear **parents**,\nRegards.\n:::\n\nDone.');
    for (const fragment of ['cortex-gpt-writing', '<strong>Notice</strong>', '<strong>parents</strong>', 'Copy draft', 'Done.']) expect(html).toContain(fragment);
    expect(html).not.toContain(':::');
    expect(renderRemote(':::writing{title="A"}\nwriting', true)).toContain('cortex-gpt-writing');
    expect(renderRemote('Wait\n:::writing{title="A', true)).not.toContain(':::');
    expect(renderRemote('```\n:::writing{title="A"}\n```')).toContain(':::writing');
    expect(render(':::writing{title="A"}\nx\n:::')).toContain(':::writing');
  });
  test('an svg closed on the same line as its last shape does not swallow the reply', () => {
    const html = renderRemote('<box>\n  <svg><path d="M0 0"/></svg>\n  <AsyncImage query="DHT22"/>\n</box>\n\nafter that <bold>bold</bold>');
    for (const fragment of ['DHT22', '<strong>bold</strong>']) expect(html).toContain(fragment);
    expect(html).not.toContain('&lt;');
  });

  test('ChatGPT\'s Graph tag draws the curve instead of printing the tag', () => {
    const html = renderRemote('<Graph expressions={[{"latex":"y=x^2-4"}]} locale_override="vi-VN"/>');
    expect(html).toContain('<svg');
    expect(html).not.toContain('&lt;Graph');
    expect(html).not.toContain('locale_override');
  });

  test('LaTeX formulas become MathML; code stays as written', () => {
    const html = renderRemote('Table:\n\n\\[\n\\begin{array}{c|cc}\n\\alpha&0&30\\\\\n\\sin\\alpha&0&\\frac12\n\\end{array}\n\\]\n\nAnd \\(x^2\\) more.\n\n`\\[keep\\]`');
    expect(html).toContain('<math');
    expect(html).toContain('mfrac');
    expect(html).toContain('mtable');
    expect(html).not.toMatch(/<p>[^<]*begin\{array\}/);
    expect(html).toContain('\\[keep\\]');
  });

  test('a price chart labels its axis with the server\'s formatted text, not the raw timestamp', () => {
    const draw = (name: string, state: object) => renderRemote(`<${name} resolved={${JSON.stringify(state)}}/>`);
    const html = draw('StockChart', { asset_display_name: 'Bitcoin', current_price_text: '48.552', default_range: '1M', timeframe_order: ['1M'], timeframe_configs: { '1M': { label: '1M', summary: {}, chart: { xAxis: { dataKey: 'timestamp' }, series: [{ type: 'area', dataKey: 'close' }], data: [{ timestamp: 1794268800, close: 7, formatted: 'thg 11 10' }, { timestamp: 1794355200, close: 9, formatted: 'thg 11 11' }] } } } });
    expect(html).toContain('thg 11 10');
    expect(html).not.toContain('1794268800');
  });

  test('large axis ticks are shortened like ChatGPT does', () => {
    const html = renderRemote('<Chart content={{"chartType":"line","xKey":"d","series":[{"dataKey":"r","label":"USD/VND","valueSuffix":" ₫"}],"data":[{"d":"a","r":25500},{"d":"b","r":26500}]}}/>');
    expect(html).toMatch(/2[56]\.?\d?K ₫/);
    expect(html).not.toMatch(/<text[^>]*>26500 ₫/);
  });

  test('score widgets that carry only game ids draw nothing, as ChatGPT does when no state was resolved', () => {
    for (const tag of ['NbaScores', 'NflGames', 'SoccerGames']) {
      const html = renderRemote(`Before\n\n<${tag} game_ids={["1749cd99-a247-4185-a1ef-f540928a17dc","1e830b1c-f29d-4af8-9ebb-b07e5dc337f7"]} locale_override="vi-VN"/>\n\nAfter`);
      expect(html).toContain('Before');
      expect(html).toContain('After');
      expect(html).not.toContain('1749cd99');
      expect(html).not.toContain('vi-VN');
      expect(html).not.toContain('cortex-gpt-widget');
    }
  });
});
