'use strict';

const { expect, test } = require('bun:test');
const { formatText } = require('./format.tsx');

const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { NextIntlClientProvider } = require('next-intl');
const messages = require('../messages/en.json');
function elementsWithClass(node, className) {
  // Preview actions are translated, so they render under the app's provider.
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', timeZone: 'UTC', messages }, node));
  const pattern = new RegExp('<(button|a)\\b([^>]*class="' + className + '"[^>]*)>([\\s\\S]*?)<\\/\\1>', 'g');
  return [...html.matchAll(pattern)].map((m) => ({ props: { title: /title="([^"]*)"/.exec(m[2])?.[1] }, text: m[3].replace(/<[^>]*>/g, '') }));
}
function textContent(node) { return node.text; }

test('absolute HTML paths render one preview target in inline code and Markdown links', () => {
  const inline = elementsWithClass(formatText('`/tmp/map.html`'), 'chat-file-path');
  const linked = elementsWithClass(formatText('[Architecture map](/tmp/map.html)'), 'chat-file-path');
  const fileLinked = elementsWithClass(formatText('[Architecture map](file:///tmp/map.htm)'), 'chat-file-path');

  expect(inline).toHaveLength(1);
  expect(linked).toHaveLength(1);
  expect(fileLinked).toHaveLength(1);
  expect(linked[0].props.title).toBe('Preview /tmp/map.html');
  expect(textContent(linked[0])).toBe('Architecture map');
  expect(elementsWithClass(formatText('[Architecture map](/tmp/map.html)'), 'chat-file-open')).toHaveLength(0);
});

test('relative and non-HTML Markdown links do not get a preview action', () => {
  expect(elementsWithClass(formatText('[Relative](map.html)'), 'chat-file-open')).toHaveLength(0);
  expect(elementsWithClass(formatText('[Notes](/tmp/notes.md)'), 'chat-file-open')).toHaveLength(0);
});

// --- File preview chips (manifest API 1.8) -------------------------------
//
// The extension set is not Cortex's: it is whatever installed apps claim, read
// out of the shared store. These tests drive that store directly, which is also
// the honest shape of the dependency: SSR resolves the Markdown leaves
// against one installed-app snapshot.

const { useAppStore } = require('../lib/stores/app-store');

function withClaimedExtensions(extensions, body) {
  const previous = useAppStore.getState().filePreviewHandlers;
  useAppStore.getState().setFilePreviewHandlers(
    extensions.length ? [{ appId: 'probe', title: 'Probe Preview', extensions }] : [],
  );
  try {
    return body();
  } finally {
    useAppStore.getState().setFilePreviewHandlers(previous);
  }
}

test('a document gets an Open preview chip only while an installed app claims its extension', () => {
  withClaimedExtensions(['.docx'], () => {
    const inline = elementsWithClass(formatText('`/tmp/spec.docx`'), 'chat-file-open');
    const linked = elementsWithClass(formatText('[Spec](/tmp/spec.docx)'), 'chat-file-open');
    const fileLinked = elementsWithClass(formatText('[Spec](file:///tmp/spec.docx)'), 'chat-file-open');

    expect(inline).toHaveLength(1);
    expect(linked).toHaveLength(1);
    expect(fileLinked).toHaveLength(1);
    expect(textContent(linked[0])).toBe('Open preview');
    expect(linked[0].props.title).toBe('Preview /tmp/spec.docx');
  });

  // No claimant, no chip. Uninstalling the app removes the capability.
  withClaimedExtensions([], () => {
    expect(elementsWithClass(formatText('`/tmp/spec.docx`'), 'chat-file-open')).toHaveLength(0);
    expect(elementsWithClass(formatText('[Spec](/tmp/spec.docx)'), 'chat-file-open')).toHaveLength(0);
  });

  // An extension claimed by some other app is still not this path's.
  withClaimedExtensions(['.xlsx'], () => {
    expect(elementsWithClass(formatText('`/tmp/spec.docx`'), 'chat-file-open')).toHaveLength(0);
  });
});

test('a claim on a core-rendered extension never displaces core rendering', () => {
  // The manifest validator refuses these, so this can only be reached through
  // state written by an older or tampered build. Core wins, and wins visibly.
  withClaimedExtensions(['.html', '.png'], () => {
    const html = elementsWithClass(formatText('`/tmp/map.html`'), 'chat-file-path');
    expect(html).toHaveLength(1);
    expect(elementsWithClass(formatText('`/tmp/map.html`'), 'chat-file-open')).toHaveLength(0);
    expect(elementsWithClass(formatText('[Shot](/tmp/shot.png)'), 'chat-file-open')).toHaveLength(0);
  });
});

test('a relative document path gets no preview chip even when its extension is claimed', () => {
  withClaimedExtensions(['.docx'], () => {
    expect(elementsWithClass(formatText('`spec.docx`'), 'chat-file-open')).toHaveLength(0);
    expect(elementsWithClass(formatText('[Spec](spec.docx)'), 'chat-file-open')).toHaveLength(0);
  });
});
