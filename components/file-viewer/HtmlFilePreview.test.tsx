import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HtmlFilePreview } from './HtmlFilePreview';
import { withHtmlGestureZoom } from './htmlGestureZoom';

const { expect, test } = require('bun:test');

test('HTML preview runs scripts in an opaque sandbox without a Cortex bridge', () => {
  const markup = renderToStaticMarkup(
    <HtmlFilePreview html={'<!doctype html><script>window.demo = true</script>'} title="demo.html" revision={1} />,
  );

  expect(markup).toContain('sandbox="allow-scripts"');
  expect(markup).not.toContain('allow-same-origin');
  expect(markup).toContain('referrerPolicy="no-referrer"');
  expect(markup).toContain('title="demo.html"');
  expect(markup).toContain('data-cortex-html-gesture-zoom');
});

test('gesture zoom is injected first in head without changing the document body', () => {
  const source = '<!doctype html><html><head><meta charset="utf-8"></head><body><main>Demo</main><script>localStorage.setItem("proof","ok")</script></body></html>';
  const zoomable = withHtmlGestureZoom(source);
  expect(zoomable.indexOf('data-cortex-html-gesture-zoom')).toBeGreaterThan(zoomable.indexOf('<head>'));
  expect(zoomable.indexOf('data-cortex-html-gesture-zoom')).toBeLessThan(zoomable.indexOf('<meta'));
  expect(zoomable).toContain('<body><main>Demo</main><script>');
  expect(zoomable).toContain('localStorage.setItem("proof","ok")</script></body>');
  expect(zoomable).toContain("addEventListener('wheel'");
  expect(zoomable).toContain('root.style.zoom=String(zoom)');
  expect(zoomable).toContain('globalThis.__cortexPreviewLocalStorage');
  expect(zoomable).toContain('const localStorage=globalThis.__cortexPreviewLocalStorage');
  expect(zoomable).not.toContain("style.transform='scale('");
});
