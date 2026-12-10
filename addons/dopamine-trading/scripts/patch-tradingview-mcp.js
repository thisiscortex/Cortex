#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const MARKER = 'CORTEX_PATCH_USABLE_CHART_TARGET';
const CAPTURE_LABEL_MARKER = 'CORTEX_PATCH_CAPTURE_INDICATOR_LABELS';
const START = 'async function findChartTarget() {';
const END = '\n}\n\nasync function findTargetById';
const REPLACEMENT = String.raw`// CORTEX_PATCH_USABLE_CHART_TARGET: TradingView Desktop can retain inactive
// chart targets whose compositor surface is only a few pixels high. Prefer a
// target that can actually produce a useful screenshot.
async function hasUsableChartSurface(target) {
  let probe = null;
  try {
    probe = await CDP({ host: CDP_HOST, port: CDP_PORT, target: target.id });
    await probe.Page.enable();
    const { data } = await probe.Page.captureScreenshot({ format: 'png' });
    const bytes = Buffer.from(data || '', 'base64');
    if (bytes.length < 24 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') return false;
    return bytes.readUInt32BE(16) >= 320 && bytes.readUInt32BE(20) >= 180;
  } catch {
    return false;
  } finally {
    try { if (probe) await probe.close(); } catch { /* already closed */ }
  }
}

async function findChartTarget() {
  const resp = await fetch('http://' + CDP_HOST + ':' + CDP_PORT + '/json/list');
  const targets = await resp.json();
  const exact = targets.filter(t => t.type === 'page' && /tradingview\.com\/chart/i.test(t.url));
  const candidates = exact.length
    ? exact
    : targets.filter(t => t.type === 'page' && /tradingview/i.test(t.url));
  for (const target of candidates) {
    if (await hasUsableChartSurface(target)) return target;
  }
  return candidates[0] || null;
}`;

const CAPTURE_CORE_IMPORT_ANCHOR = "import { join, dirname } from 'path';\nimport { fileURLToPath } from 'url';\n\n";
const CAPTURE_LABEL_HELPER = `// CORTEX_PATCH_CAPTURE_INDICATOR_LABELS: AI Trader screenshots must keep
// TradingView legend, study, and price-scale labels visible for multimodal
// chart review.
async function ensureIndicatorLabelsVisible() {
  try {
    return await evaluate(\`
      (function() {
        var result = { attempted: true, applied: false, restored_nodes: 0 };
        try {
          var api = window.TradingViewApi;
          var wrapper = api && api._activeChartWidgetWV;
          var widget = wrapper && typeof wrapper.value === 'function' ? wrapper.value() : null;
          var activeChart = widget && typeof widget.activeChart === 'function' ? widget.activeChart() : null;
          var chart = activeChart || widget;
          var overrides = {
            'paneProperties.legendProperties.showLegend': true,
            'paneProperties.legendProperties.showStudyArguments': true,
            'paneProperties.legendProperties.showStudyTitles': true,
            'paneProperties.legendProperties.showStudyValues': true,
            'paneProperties.legendProperties.showSeriesTitle': true,
            'paneProperties.legendProperties.showSeriesOHLC': true,
            'scalesProperties.showStudyLastValue': true,
            'scalesProperties.showStudyPlotLabels': true,
            'scalesProperties.showSeriesLastValue': true,
            'scalesProperties.showSymbolLabels': true
          };
          if (chart && typeof chart.applyOverrides === 'function') {
            chart.applyOverrides(overrides);
            result.applied = true;
          } else if (widget && typeof widget.applyOverrides === 'function') {
            widget.applyOverrides(overrides);
            result.applied = true;
          }
        } catch (err) {
          result.error = err && err.message ? err.message : String(err);
        }
        try {
          var selectors = [
            '[data-name="legend"]',
            '[data-name="legend-item"]',
            '[data-name="legend-series-item"]',
            '[data-name="legend-study-item"]',
            '[data-name="legend-source-title"]',
            '[data-name="legend-source-item"]',
            '[class*="legend"]'
          ];
          selectors.forEach(function(selector) {
            document.querySelectorAll(selector).forEach(function(el) {
              var style = window.getComputedStyle(el);
              if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) {
                el.style.display = '';
                el.style.visibility = '';
                el.style.opacity = '';
                result.restored_nodes += 1;
              }
            });
          });
        } catch (err) {
          result.restore_error = err && err.message ? err.message : String(err);
        }
        return result;
      })()
    \`);
  } catch {
    return { attempted: true, applied: false, unavailable: true };
  }
}

`;
const CAPTURE_SIGNATURE = 'export async function captureScreenshot({ region, filename, method, waitForRender = false } = {}) {';
const CAPTURE_SIGNATURE_REPLACEMENT = 'export async function captureScreenshot({ region, filename, method, waitForRender = false, preserveIndicatorLabels = true } = {}) {';
const CAPTURE_WAIT_ANCHOR = '  if (waitForRender) await waitForChartRender();\n\n';
const CAPTURE_WAIT_REPLACEMENT = String.raw`  if (waitForRender) await waitForChartRender();

  let indicatorLabels = null;
  if (preserveIndicatorLabels !== false) {
    indicatorLabels = await ensureIndicatorLabelsVisible();
    if (waitForRender) await waitForChartRender();
  }

`;
const CAPTURE_API_RETURN_ANCHOR = "success: true, method: 'api', waited_for_render: !!waitForRender,\n        note:";
const CAPTURE_API_RETURN_REPLACEMENT = "success: true, method: 'api', waited_for_render: !!waitForRender,\n        indicator_labels: indicatorLabels,\n        note:";
const CAPTURE_CDP_RETURN_ANCHOR = '    waited_for_render: !!waitForRender,\n    size_bytes:';
const CAPTURE_CDP_RETURN_REPLACEMENT = '    waited_for_render: !!waitForRender,\n    indicator_labels: indicatorLabels,\n    size_bytes:';

const CAPTURE_TOOL_SCHEMA_ANCHOR = "    wait_for_render: z.boolean().optional().describe('Wait for the chart canvas to stabilize before capturing. Use after chart_set_symbol or chart_set_timeframe to avoid stale frames.'),\n";
const CAPTURE_TOOL_SCHEMA_REPLACEMENT = "    wait_for_render: z.boolean().optional().describe('Wait for the chart canvas to stabilize before capturing. Use after chart_set_symbol or chart_set_timeframe to avoid stale frames.'),\n    preserve_indicator_labels: z.boolean().optional().describe('Keep TradingView legend, study, and price-scale labels visible before capture (default true).'),\n";
const CAPTURE_TOOL_HANDLER_ANCHOR = '  }, async ({ region, filename, method, wait_for_render }) => {\n    try { return jsonResult(await core.captureScreenshot({ region, filename, method, waitForRender: wait_for_render })); }';
const CAPTURE_TOOL_HANDLER_REPLACEMENT = '  }, async ({ region, filename, method, wait_for_render, preserve_indicator_labels }) => {\n    try { return jsonResult(await core.captureScreenshot({ region, filename, method, waitForRender: wait_for_render, preserveIndicatorLabels: preserve_indicator_labels })); }';

function replaceOrThrow(source, anchor, replacement, message) {
  if (!source.includes(anchor)) throw new Error(message);
  return source.replace(anchor, replacement);
}

function patchConnection(root) {
  const file = path.join(path.resolve(String(root || '')), 'src', 'connection.js');
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(MARKER)) return { patched: false, file };
  const start = source.indexOf(START);
  const endStart = source.indexOf(END, start);
  if (start < 0 || endStart < 0) {
    throw new Error('Pinned TradingView MCP connection target-selection anchor changed.');
  }
  const patched = source.slice(0, start)
    + REPLACEMENT
    + source.slice(endStart + 2);
  fs.writeFileSync(file, patched, 'utf8');
  return { patched: true, file };
}

function patchCaptureCore(root) {
  const file = path.join(path.resolve(String(root || '')), 'src', 'core', 'capture.js');
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(CAPTURE_LABEL_MARKER)) return { patched: false, file };
  let patched = replaceOrThrow(
    source,
    CAPTURE_CORE_IMPORT_ANCHOR,
    CAPTURE_CORE_IMPORT_ANCHOR + CAPTURE_LABEL_HELPER,
    'Pinned TradingView MCP capture import anchor changed.',
  );
  patched = replaceOrThrow(
    patched,
    CAPTURE_SIGNATURE,
    CAPTURE_SIGNATURE_REPLACEMENT,
    'Pinned TradingView MCP capture signature anchor changed.',
  );
  patched = replaceOrThrow(
    patched,
    CAPTURE_WAIT_ANCHOR,
    CAPTURE_WAIT_REPLACEMENT,
    'Pinned TradingView MCP capture render-wait anchor changed.',
  );
  patched = replaceOrThrow(
    patched,
    CAPTURE_API_RETURN_ANCHOR,
    CAPTURE_API_RETURN_REPLACEMENT,
    'Pinned TradingView MCP API screenshot return anchor changed.',
  );
  patched = replaceOrThrow(
    patched,
    CAPTURE_CDP_RETURN_ANCHOR,
    CAPTURE_CDP_RETURN_REPLACEMENT,
    'Pinned TradingView MCP CDP screenshot return anchor changed.',
  );
  fs.writeFileSync(file, patched, 'utf8');
  return { patched: true, file };
}

function patchCaptureTool(root) {
  const file = path.join(path.resolve(String(root || '')), 'src', 'tools', 'capture.js');
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes('preserve_indicator_labels')) return { patched: false, file };
  let patched = replaceOrThrow(
    source,
    CAPTURE_TOOL_SCHEMA_ANCHOR,
    CAPTURE_TOOL_SCHEMA_REPLACEMENT,
    'Pinned TradingView MCP capture tool schema anchor changed.',
  );
  patched = replaceOrThrow(
    patched,
    CAPTURE_TOOL_HANDLER_ANCHOR,
    CAPTURE_TOOL_HANDLER_REPLACEMENT,
    'Pinned TradingView MCP capture tool handler anchor changed.',
  );
  fs.writeFileSync(file, patched, 'utf8');
  return { patched: true, file };
}

function patchTradingViewMcp(root) {
  const patches = [
    patchConnection(root),
    patchCaptureCore(root),
    patchCaptureTool(root),
  ];
  return {
    patched: patches.some((patch) => patch.patched),
    file: patches.map((patch) => patch.file).join(', '),
    patches,
  };
}

if (require.main === module) {
  const root = process.argv[2];
  if (!root || !path.isAbsolute(root)) {
    throw new Error('TradingView MCP patch root must be an absolute path.');
  }
  patchTradingViewMcp(root);
}

module.exports = { MARKER, CAPTURE_LABEL_MARKER, patchTradingViewMcp };
