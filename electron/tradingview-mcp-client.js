const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { spawn } = require('child_process');

const SYMBOL = /^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/;
const PREFIX = /^[A-Z0-9._-]{1,32}$/;
const HEALTH_RETRY_MS = 20_000;
const HEALTH_RETRY_INTERVAL_MS = 500;
const RECOVERY_TIMEOUT_MS = 45_000;
const PANE_READY_TIMEOUT_MS = 3_000;
const MAX_PROCESS_OUTPUT_BYTES = 64 * 1024;
const MAX_SCREENSHOT_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_SCREENSHOT_JPEG_BYTES = 2 * 1024 * 1024;
const MAX_CAPTURE_TARGETS = 16;

function createTradingViewMcpClient(options = {}) {
  const addonRoot = options.addonRoot
    || process.env.CORTEX_DOPAMINE_ADDON_ROOT
    || path.join(
      process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions-w3i'),
      'addons',
      'dopamine-hyperliquid',
    );
  const runtimeRoot = path.join(addonRoot, 'current');
  const mcpRoot = path.join(runtimeRoot, 'tradingview-mcp');
  const serverPath = path.join(mcpRoot, 'src', 'server.js');
  const recoveryPath = path.join(runtimeRoot, 'scripts', 'tradingview-ensure.js');
  const connect = options.connect || (() => connectMcp({ mcpRoot, serverPath }));
  const recover = options.recover || (() => runRecovery({ runtimeRoot, recoveryPath }));
  let captureQueue = Promise.resolve();
  const tabTargetsByKey = new Map();

  async function openCharts(input) {
    const request = normalizeOpenChartsInput(input);
    assertInstalled(serverPath, recoveryPath);
    const session = await connect();
    try {
      await ensureHealthy(session.client, recover);
      const prioritizedTargets = [...request.primaryTradingViewTargets, ...request.contextTradingViewTargets];
      if (prioritizedTargets.length > 1) {
        const tabResult = await openSymbolsInTabs(session.client, prioritizedTargets, { tabTargetsByKey });
        const openedTradingViewSymbols = tabResult.opened;
        const omittedTradingViewSymbols = request.tradingViewSymbols.filter(
          (symbol) => !openedTradingViewSymbols.includes(symbol),
        );
        if (openedTradingViewSymbols.length > 0) {
          return {
            success: true,
            source: 'tradingview-mcp',
            chartsOpened: true,
            selectedSymbols: request.symbols,
            tradingViewSymbols: request.tradingViewSymbols,
            openedTradingViewSymbols,
            omittedTradingViewSymbols,
            layout: 'tabs',
            paneCount: 0,
            tabCount: openedTradingViewSymbols.length,
            createdTabCount: tabResult.createdCount,
            reusedTabCount: tabResult.reusedCount,
            openedChartCount: openedTradingViewSymbols.length,
            requestedPaneCount: request.tradingViewSymbols.length,
            requestedTimeframes: request.timeframes,
            openedTradingViewTimeframes: tabResult.openedTargets
              .filter((row) => row.timeframe)
              .map((row) => ({ symbol: row.symbol, tradingViewSymbol: row.tradingViewSymbol, timeframe: row.timeframe })),
            layoutLimited: omittedTradingViewSymbols.length > 0,
            usedTabFallback: false,
            usedTabMode: true,
            tabFallbackError: tabResult.error,
            allChartsOpened: omittedTradingViewSymbols.length === 0,
            includedBtcContext: request.includedBtcContext,
            openedBtcContext: request.contextTradingViewSymbols.some((symbol) => openedTradingViewSymbols.includes(symbol)),
            skippedBtcContext: request.skippedBtcContext,
          };
        }
      }
      const layoutState = await callChecked(session.client, 'pane_set_layout', { layout: request.layout });
      const availablePanes = await waitForPaneCount(session.client, request.tradingViewSymbols.length, layoutState);
      if (availablePanes < 1) {
        throw coded('TRADINGVIEW_MCP_LAYOUT_UNAVAILABLE', 'TradingView did not make a chart pane available.', 503);
      }
      const layoutLimited = availablePanes < request.tradingViewSymbols.length;
      const paneTargets = prioritizedTargets.slice(0, availablePanes);
      for (const [index, row] of paneTargets.entries()) {
        await callChecked(session.client, 'pane_set_symbol', { index, symbol: row.tradingViewSymbol });
        if (row.timeframe) {
          await callChecked(session.client, 'pane_focus', { index });
          await callChecked(session.client, 'chart_set_timeframe', { timeframe: row.timeframe });
        }
      }
      await callChecked(session.client, 'pane_focus', { index: 0 });
      const tabRequestTargets = prioritizedTargets.slice(paneTargets.length);
      const tabResult = await openSymbolsInTabs(session.client, tabRequestTargets, { tabTargetsByKey });
      const openedTradingViewSymbols = [...paneTargets.map((row) => row.tradingViewSymbol), ...tabResult.opened];
      const omittedTradingViewSymbols = request.tradingViewSymbols.filter(
        (symbol) => !openedTradingViewSymbols.includes(symbol),
      );
      const openedTradingViewTimeframes = [...paneTargets, ...(tabResult.openedTargets || [])]
        .filter((row) => row.timeframe)
        .map((row) => ({ symbol: row.symbol, tradingViewSymbol: row.tradingViewSymbol, timeframe: row.timeframe }));
      return {
        success: true,
        source: 'tradingview-mcp',
        chartsOpened: true,
        selectedSymbols: request.symbols,
        tradingViewSymbols: request.tradingViewSymbols,
        openedTradingViewSymbols,
        omittedTradingViewSymbols,
        layout: request.layout,
        paneCount: paneTargets.length,
        tabCount: tabResult.opened.length,
        openedChartCount: openedTradingViewSymbols.length,
        requestedPaneCount: request.tradingViewSymbols.length,
        requestedTimeframes: request.timeframes,
        openedTradingViewTimeframes,
        layoutLimited,
        usedTabFallback: tabRequestTargets.length > 0,
        tabFallbackError: tabResult.error,
        allChartsOpened: omittedTradingViewSymbols.length === 0,
        includedBtcContext: request.includedBtcContext,
        openedBtcContext: request.contextTradingViewSymbols.some((symbol) => openedTradingViewSymbols.includes(symbol)),
        skippedBtcContext: request.skippedBtcContext,
      };
    } finally {
      await session.close().catch(() => {});
    }
  }

  function captureCharts(input) {
    const run = captureQueue.then(() => captureChartsNow(input));
    captureQueue = run.catch(() => {});
    return run;
  }

  async function captureChartsNow(input) {
    const request = normalizeCaptureChartsInput(input);
    const includeImage = input?.includeImage !== false;
    const includeOhlcv = input?.includeOhlcv === true;
    assertInstalled(serverPath, recoveryPath);
    const session = await connect();
    let primaryError = null;
    let restoreTabs = false;
    try {
      await ensureHealthy(session.client, recover);
      if (request.targets.length > 1) {
        restoreTabs = true;
        const tabTargets = collapseTargetsBySymbol(request.targets);
        const tabResult = await openSymbolsInTabs(session.client, tabTargets, { tabTargetsByKey });
        if (tabResult.error || tabResult.opened.length !== tabTargets.length) {
          throw coded(
            'TRADINGVIEW_MCP_CAPTURE_TABS_FAILED',
            tabResult.error || 'TradingView could not open a dedicated tab for every symbol.',
            502,
          );
        }
        const tabCaptures = await captureChartsFromOpenTabs(session.client, request.targets, {
          mcpRoot,
          tabTargetsByKey,
          includeImage,
          includeOhlcv,
        });
        if (!tabCaptures || tabCaptures.length !== request.targets.length) {
          throw coded(
            'TRADINGVIEW_MCP_CAPTURE_TABS_FAILED',
            'TradingView could not capture every symbol from its dedicated tab.',
            502,
          );
        }
        return {
          captures: tabCaptures,
          source: 'tradingview-mcp',
          requestedTimeframes: request.timeframes,
          captureMode: 'tabs',
        };
      }
      const tabCaptures = await captureChartsFromOpenTabs(session.client, request.targets, {
        mcpRoot,
        tabTargetsByKey,
        includeImage,
        includeOhlcv,
      });
      if (tabCaptures) {
        restoreTabs = true;
        return {
          captures: tabCaptures,
          source: 'tradingview-mcp',
          requestedTimeframes: request.timeframes,
          captureMode: 'tabs',
        };
      }
      await callChecked(session.client, 'pane_set_layout', { layout: 's' });
      const captures = [];
      for (const [index, row] of request.targets.entries()) {
        await callChecked(session.client, 'chart_set_symbol', { symbol: row.tradingViewSymbol });
        if (row.timeframe) {
          await callChecked(session.client, 'chart_set_timeframe', { timeframe: row.timeframe });
        }
        captures.push(await captureCurrentChart(session.client, mcpRoot, index, row, {
          includeImage,
          includeOhlcv,
        }));
      }
      return { captures, source: 'tradingview-mcp', requestedTimeframes: request.timeframes, captureMode: 'single_chart_symbol_switch' };
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      try {
        if (restoreTabs) {
          const targets = [...request.restore.primaryTradingViewTargets, ...request.restore.contextTradingViewTargets];
          const restored = await openSymbolsInTabs(session.client, targets, { tabTargetsByKey });
          if (restored.error) throw coded('TRADINGVIEW_MCP_RESTORE_FAILED', restored.error, 502);
          const first = restored.openedTargets[0];
          if (first?.tabIndex != null) await callChecked(session.client, 'tab_switch', { index: first.tabIndex });
        } else {
          await restorePaneLayout(session.client, request.restore);
        }
      } catch (error) {
        if (!primaryError) throw error;
      } finally {
        await session.close().catch(() => {});
      }
    }
  }

  return { openCharts, captureCharts };
}

function captureFilename(index, timestamp = Date.now(), id = randomUUID()) {
  return `cortex_ai_trader_${timestamp}_${process.pid}_${id}_${index}`;
}

async function connectMcp({ mcpRoot, serverPath }) {
  const [{ Client }, { StdioClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/stdio.js'),
  ]);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    cwd: mcpRoot,
    env: sanitizedEnvironment(),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'cortex-ai-trader', version: '1.0.0' });
  await client.connect(transport);
  return {
    client,
    close: () => client.close(),
  };
}

function runRecovery({ runtimeRoot, recoveryPath }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [recoveryPath], {
      cwd: runtimeRoot,
      env: sanitizedEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const append = (chunk) => {
      if (Buffer.byteLength(output) >= MAX_PROCESS_OUTPUT_BYTES) return;
      output += String(chunk).slice(0, MAX_PROCESS_OUTPUT_BYTES - Buffer.byteLength(output));
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(coded('TRADINGVIEW_MCP_RECOVERY_TIMEOUT', 'TradingView MCP recovery timed out.', 504));
    }, RECOVERY_TIMEOUT_MS);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(coded('TRADINGVIEW_MCP_RECOVERY_FAILED', publicMessage(error), 502));
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      let detail = 'TradingView Desktop could not be opened through the managed MCP runtime.';
      let pendingStartup = false;
      try {
        const parsed = JSON.parse(output.trim());
        if (typeof parsed?.error === 'string' && parsed.error.trim()) detail = parsed.error.trim();
        pendingStartup = parsed?.installed === true
          && (parsed?.decision === 'launch' || parsed?.decision === 'restart')
          && /debugging connection (?:is not|did not become) ready|exited during startup/i.test(detail);
      } catch {}
      if (pendingStartup) return resolve();
      reject(coded('TRADINGVIEW_MCP_RECOVERY_FAILED', publicMessage(detail), 502));
    });
  });
}

async function ensureHealthy(client, recover) {
  if (await healthCheck(client)) return;
  await recover();
  const deadline = Date.now() + HEALTH_RETRY_MS;
  while (Date.now() < deadline) {
    if (await healthCheck(client)) return;
    await delay(HEALTH_RETRY_INTERVAL_MS);
  }
  throw coded(
    'TRADINGVIEW_MCP_UNAVAILABLE',
    'TradingView opened, but TradingView MCP could not connect within 20 seconds.',
    503,
  );
}

async function healthCheck(client) {
  try {
    const result = await client.callTool({ name: 'tv_health_check', arguments: {} });
    const body = toolBody(result);
    return result?.isError !== true && body?.success !== false && body?.connected !== false;
  } catch {
    return false;
  }
}

async function callChecked(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const body = toolBody(result);
  if (result?.isError === true || body?.success === false) {
    throw coded('TRADINGVIEW_MCP_TOOL_FAILED', publicMessage(body?.error || `${name} failed.`), 502);
  }
  return body;
}

async function waitForPaneCount(client, expected, initialState = {}) {
  let available = paneCount(initialState);
  if (available >= expected) return available;
  const deadline = Date.now() + PANE_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await delay(300);
    const state = await callChecked(client, 'pane_list', {});
    available = paneCount(state);
    if (available >= expected) break;
  }
  return available;
}

async function captureCurrentChart(client, mcpRoot, index, row, options = {}) {
  const includeImage = options.includeImage !== false;
  const includeOhlcv = options.includeOhlcv === true;
  const ohlcv = includeOhlcv ? await callChecked(client, 'data_get_ohlcv', { count: 100 }) : null;
  const screenshot = includeImage ? await callChecked(client, 'capture_screenshot', {
    // The pinned Desktop build can expose a 384x4 helper canvas as its
    // first "pane-canvas" match. Capture the complete chart page instead.
    region: 'full',
    method: 'cdp',
    wait_for_render: true,
    preserve_indicator_labels: true,
    filename: captureFilename(index),
  }) : null;
  const capturedAt = new Date().toISOString();
  const capture = {
    symbol: row.symbol,
    timeframe: row.timeframe || null,
    tradingViewSymbol: row.tradingViewSymbol,
    capturedAt,
  };
  if (includeImage) {
    const jpeg = consumeScreenshot(screenshot.file_path, mcpRoot);
    capture.mimeType = 'image/jpeg';
    capture.data = jpeg.toString('base64');
  }
  if (includeOhlcv) {
    const bars = normalizeOhlcvBars(ohlcv, row.symbol);
    capture.analysisContext = {
      id: `${index}:ohlcv`,
      symbol: row.symbol,
      timeframe: row.timeframe || null,
      capturedAt,
      barCount: bars.barCount,
      totalAvailable: bars.totalAvailable,
      source: bars.source,
      bars: bars.bars,
    };
  }
  return capture;
}

async function captureChartsFromOpenTabs(client, targets, { mcpRoot, tabTargetsByKey, includeImage = true, includeOhlcv = true } = {}) {
  const symbolTargets = collapseTargetsBySymbol(targets);
  const matches = await resolveTabTargets(client, symbolTargets, tabTargetsByKey);
  if (!matches) return null;
  const tabsBySymbol = new Map(matches.map(({ row, tab }) => [tabTargetKey(row), tab]));
  const captures = [];
  for (const [index, row] of targets.entries()) {
    const tab = tabsBySymbol.get(tabTargetKey(row));
    if (!tab) return null;
    await callChecked(client, 'tab_switch', { index: tab.index });
    await applyChartTarget(client, row);
    captures.push(await captureCurrentChart(client, mcpRoot, index, row, { includeImage, includeOhlcv }));
  }
  return captures;
}

async function applyChartTarget(client, row) {
  await callChecked(client, 'chart_set_symbol', { symbol: row.tradingViewSymbol });
  if (row.timeframe) await callChecked(client, 'chart_set_timeframe', { timeframe: row.timeframe });
}

async function openSymbolsInTabs(client, targets, options = {}) {
  if (!targets.length) return { opened: [], openedTargets: [], createdCount: 0, reusedCount: 0, error: null };
  const normalizedTargets = targets.map(normalizeOpenTabTarget);
  let layoutName;
  const opened = [];
  const openedTargets = [];
  let createdCount = 0;
  let reusedCount = 0;
  let errorMessage = null;
  const used = new Set();
  for (const row of normalizedTargets) {
    try {
      const tabs = await listChartTabs(client).catch(() => []);
      const existingTab = findMatchingTabForTarget(tabs, row, { used, tabTargetsByKey: options.tabTargetsByKey });
      if (existingTab) {
        await callChecked(client, 'tab_switch', { index: existingTab.index });
        await callChecked(client, 'pane_set_layout', { layout: 's' });
        await applyChartTarget(client, row);
        rememberTabTarget(options.tabTargetsByKey, row, existingTab);
        used.add(tabIdentity(existingTab));
        opened.push(row.tradingViewSymbol);
        openedTargets.push({ ...row, tabIndex: existingTab.index, tabId: existingTab.id, chartId: existingTab.chart_id });
        reusedCount += 1;
        continue;
      }
      if (layoutName === undefined) {
        const layoutState = await callChecked(client, 'layout_list', {});
        layoutName = Array.isArray(layoutState?.layouts)
          ? layoutState.layouts.find((layout) => typeof layout?.name === 'string' && layout.name.trim())?.name.trim() || null
          : null;
      }
      const beforeTabs = await listChartTabs(client).catch(() => []);
      let newTab = null;
      if (layoutName) {
        newTab = await callChecked(client, 'tab_new', { layout: layoutName });
      } else {
        newTab = await callChecked(client, 'tab_new', { layout: 'new', name: 'Cortex AI Trader' });
      }
      await callChecked(client, 'pane_set_layout', { layout: 's' });
      await applyChartTarget(client, row);
      const tabInfo = await findOpenedTabInfo(client, beforeTabs, newTab, row);
      rememberTabTarget(options.tabTargetsByKey, row, tabInfo);
      used.add(tabIdentity(tabInfo || newTab));
      opened.push(row.tradingViewSymbol);
      openedTargets.push({ ...row, tabIndex: tabInfo?.index ?? null, tabId: tabInfo?.id ?? null, chartId: tabInfo?.chart_id ?? newTab?.chart_id ?? null });
      createdCount += 1;
    } catch (error) {
      errorMessage = publicMessage(error);
      break;
    }
  }
  return { opened, openedTargets, createdCount, reusedCount, error: errorMessage };
}

function normalizeOpenTabTarget(value) {
  if (typeof value === 'string') return { symbol: value, tradingViewSymbol: value, timeframe: null };
  return {
    symbol: value?.symbol || value?.tradingViewSymbol,
    tradingViewSymbol: value?.tradingViewSymbol || value?.symbol,
    timeframe: value?.timeframe || null,
  };
}

async function listChartTabs(client) {
  const state = await callChecked(client, 'tab_list', {});
  return Array.isArray(state?.tabs) ? state.tabs.filter((tab) => tab?.is_chart !== false) : [];
}

async function resolveTabTargets(client, targets, tabTargetsByKey) {
  const tabs = await listChartTabs(client).catch(() => []);
  if (!tabs.length) return null;
  const matches = [];
  const used = new Set();
  for (const row of targets) {
    const tab = findMatchingTabForTarget(tabs, row, { used, tabTargetsByKey });
    if (!tab) return null;
    used.add(tabIdentity(tab));
    matches.push({ row, tab });
  }
  return matches;
}

async function findOpenedTabInfo(client, beforeTabs, newTab, row) {
  const beforeIds = new Set((beforeTabs || []).map((tab) => String(tab?.id || '')));
  const tabs = await listChartTabs(client).catch(() => []);
  if (!tabs.length) return null;
  const chartId = String(newTab?.chart_id || '');
  if (chartId) {
    const byChartId = tabs.find((tab) => String(tab?.chart_id || '') === chartId);
    if (byChartId) return byChartId;
  }
  const opened = tabs.find((tab) => tab?.id && !beforeIds.has(String(tab.id)));
  if (opened) return opened;
  return findMatchingTabForTarget(tabs, row);
}

function findMatchingTabForTarget(tabs, row, options = {}) {
  const used = options.used || new Set();
  const exactKey = tabTargetKey(row);
  const symbolKey = tabSymbolKey(row);
  const cached = options.tabTargetsByKey?.get(exactKey) || null;
  if (cached) {
    const byId = tabs.find((tab) => tabIdentity(tab) === cached.identity || String(tab?.id || '') === String(cached.id || ''));
    if (byId && !used.has(tabIdentity(byId))) return byId;
  }
  const cachedSymbol = options.tabTargetsByKey?.get(symbolKey) || null;
  if (cachedSymbol) {
    const byId = tabs.find((tab) => tabIdentity(tab) === cachedSymbol.identity || String(tab?.id || '') === String(cachedSymbol.id || ''));
    if (byId && !used.has(tabIdentity(byId))) return byId;
  }
  const needles = tabTargetNeedles(row);
  return tabs.find((tab) => {
    if (used.has(tabIdentity(tab))) return false;
    const haystack = normalizeTabSearchText(`${tab?.title || ''} ${tab?.url || ''}`);
    return needles.some((needle) => haystack.includes(needle));
  }) || null;
}

function rememberTabTarget(tabTargetsByKey, row, tab) {
  if (!tabTargetsByKey || !tab) return;
  const exactKey = tabTargetKey(row);
  const symbolKey = tabSymbolKey(row);
  const entry = {
    id: tab.id || null,
    index: tab.index,
    chartId: tab.chart_id || null,
    identity: tabIdentity(tab),
  };
  tabTargetsByKey.set(exactKey, entry);
  tabTargetsByKey.set(symbolKey, entry);
}

function tabTargetKey(row) {
  return `symbol:${tabSymbolValue(row)}`;
}

function tabSymbolKey(row) {
  return tabTargetKey(row);
}

function tabSymbolValue(row) {
  return normalizeTabSearchText(row.tradingViewSymbol || row.symbol);
}

function tabIdentity(tab) {
  return String(tab?.id ?? tab?.chart_id ?? tab?.index ?? '');
}

function tabTargetNeedles(row) {
  const values = [
    row.tradingViewSymbol,
    row.symbol,
    String(row.tradingViewSymbol || '').split(':').pop(),
    compactPair(row.symbol),
  ].map(normalizeTabSearchText).filter(Boolean);
  return [...new Set(values)];
}

function countTabTargets(targets) {
  const counts = new Map();
  for (const row of targets || []) {
    const key = tabSymbolValue(row);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function collapseTargetsBySymbol(targets) {
  const collapsed = [];
  const seen = new Set();
  for (const row of targets || []) {
    const key = tabTargetKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    collapsed.push(row);
  }
  return collapsed;
}

function compactPair(symbol) {
  const match = String(symbol || '').toUpperCase().match(/^([A-Z0-9._-]+)\/(USDT|USDC)/);
  return match ? `${match[1]}${match[2]}` : symbol;
}

function normalizeTabSearchText(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

function paneCount(state) {
  const reported = Number(state?.chart_count);
  if (Array.isArray(state?.panes)) return state.panes.length;
  return Number.isInteger(reported) && reported > 0 ? reported : 0;
}

function toolBody(result) {
  const text = Array.isArray(result?.content)
    ? result.content.find((item) => item?.type === 'text' && typeof item.text === 'string')?.text
    : '';
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { success: result?.isError !== true, text }; }
}

function normalizeOhlcvBars(ohlcv, symbol) {
  if (!ohlcv || typeof ohlcv !== 'object' || Array.isArray(ohlcv)) {
    throw coded('TRADINGVIEW_MCP_OHLCV_INVALID', `TradingView returned an invalid OHLCV payload for ${symbol}.`, 502);
  }
  const barsRaw = Array.isArray(ohlcv.bars) ? ohlcv.bars : null;
  if (!barsRaw || barsRaw.length < 1) {
    throw coded('TRADINGVIEW_MCP_OHLCV_INVALID', `TradingView returned no OHLCV bars for ${symbol}.`, 502);
  }
  const bars = barsRaw.map((bar, index) => {
    if (!bar || typeof bar !== 'object' || Array.isArray(bar)) {
      throw coded('TRADINGVIEW_MCP_OHLCV_INVALID', `TradingView returned an invalid OHLCV bar for ${symbol}.`, 502);
    }
    const time = Number(bar.time);
    const open = Number(bar.open);
    const high = Number(bar.high);
    const low = Number(bar.low);
    const close = Number(bar.close);
    const volume = Number(bar.volume);
    if (![time, open, high, low, close, volume].every(Number.isFinite)) {
      throw coded('TRADINGVIEW_MCP_OHLCV_INVALID', `TradingView returned a non-numeric OHLCV bar for ${symbol}.`, 502);
    }
    return { time, open, high, low, close, volume };
  });
  const barCount = Number(ohlcv.bar_count);
  if (Number.isFinite(barCount) && barCount !== bars.length) {
    throw coded('TRADINGVIEW_MCP_OHLCV_INVALID', `TradingView returned a mismatched OHLCV bar count for ${symbol}.`, 502);
  }
  const totalAvailable = Number(ohlcv.total_available);
  return {
    barCount: bars.length,
    totalAvailable: Number.isFinite(totalAvailable) ? totalAvailable : null,
    source: String(ohlcv.source || 'tradingview-mcp'),
    bars,
  };
}

function normalizeOpenChartsInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw coded('TRADINGVIEW_MCP_INPUT_INVALID', 'Invalid TradingView chart request.', 400);
  }
  const allowed = new Set(['symbols', 'isUseBtcUrl', 'symbolPrefix', 'btcPrefix', 'url', 'btcUrl', 'timeframe', 'btcTimeframe']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw coded('TRADINGVIEW_MCP_INPUT_INVALID', 'Invalid TradingView chart request.', 400);
  }
  const symbols = normalizeSymbols(input.symbols);
  const symbolPrefix = normalizePrefix(input.symbolPrefix, 'HYPERLIQUID');
  const btcPrefix = normalizePrefix(input.btcPrefix, symbolPrefix);
  const primaryTimeframe = normalizeOptionalTimeframe(input.timeframe) || timeframeFromTradingViewUrl(input.url);
  const btcTimeframe = normalizeOptionalTimeframe(input.btcTimeframe) || timeframeFromTradingViewUrl(input.btcUrl) || primaryTimeframe;
  const wantsBtcContext = input.isUseBtcUrl === true;
  const hasBtc = symbols.some(isBtcSymbol);
  const includedBtcContext = wantsBtcContext && !hasBtc && symbols.length < 8;
  const skippedBtcContext = wantsBtcContext && !hasBtc && !includedBtcContext;
  const chartSymbols = includedBtcContext ? ['BTC/USDC:USDC', ...symbols] : symbols;
  const makeTarget = (symbol) => ({
    symbol,
    tradingViewSymbol: toTradingViewSymbol(symbol, isBtcSymbol(symbol) ? btcPrefix : symbolPrefix),
    timeframe: isBtcSymbol(symbol) ? btcTimeframe : primaryTimeframe,
  });
  const tradingViewTargets = chartSymbols.map(makeTarget);
  const primaryTradingViewTargets = symbols.map(makeTarget);
  const contextTradingViewTargets = includedBtcContext
    ? [makeTarget('BTC/USDC:USDC')]
    : [];
  const tradingViewSymbols = tradingViewTargets.map((row) => row.tradingViewSymbol);
  const primaryTradingViewSymbols = primaryTradingViewTargets.map((row) => row.tradingViewSymbol);
  const contextTradingViewSymbols = contextTradingViewTargets.map((row) => row.tradingViewSymbol);
  const timeframes = uniqueDefined([
    ...primaryTradingViewTargets.map((row) => row.timeframe),
    ...contextTradingViewTargets.map((row) => row.timeframe),
  ]);
  return {
    symbols,
    tradingViewSymbols,
    primaryTradingViewSymbols,
    contextTradingViewSymbols,
    tradingViewTargets,
    primaryTradingViewTargets,
    contextTradingViewTargets,
    timeframes,
    includedBtcContext,
    skippedBtcContext,
    layout: layoutForCount(tradingViewSymbols.length),
  };
}

function normalizeCaptureChartsInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw coded('TRADINGVIEW_MCP_INPUT_INVALID', 'Invalid TradingView capture request.', 400);
  }
  const allowed = new Set(['symbols', 'includeBtc', 'symbolPrefix', 'btcPrefix', 'url', 'btcUrl', 'timeframe', 'timeframes', 'btcTimeframe', 'includeImage', 'includeOhlcv']);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw coded('TRADINGVIEW_MCP_INPUT_INVALID', 'Invalid TradingView capture request.', 400);
  }
  const symbols = normalizeSymbols(input.symbols);
  const symbolPrefix = normalizePrefix(input.symbolPrefix, 'HYPERLIQUID');
  const btcPrefix = normalizePrefix(input.btcPrefix, symbolPrefix);
  const primaryTimeframe = normalizeOptionalTimeframe(input.timeframe) || timeframeFromTradingViewUrl(input.url);
  const btcTimeframe = normalizeOptionalTimeframe(input.btcTimeframe) || timeframeFromTradingViewUrl(input.btcUrl) || primaryTimeframe;
  const explicitTimeframes = Object.prototype.hasOwnProperty.call(input, 'timeframes') && input.timeframes != null
    ? normalizeTimeframeList(input.timeframes)
    : [];
  const targetSymbols = input.includeBtc !== false && !symbols.some(isBtcSymbol)
    ? ['BTC/USDC:USDC', ...symbols]
    : symbols;
  const targets = [];
  for (const symbol of targetSymbols) {
    const symbolTimeframes = explicitTimeframes.length
      ? explicitTimeframes
      : [isBtcSymbol(symbol) ? btcTimeframe : primaryTimeframe];
    for (const timeframe of symbolTimeframes.length ? symbolTimeframes : [null]) {
      targets.push({
        symbol,
        timeframe: timeframe || null,
        tradingViewSymbol: toTradingViewSymbol(symbol, isBtcSymbol(symbol) ? btcPrefix : symbolPrefix),
      });
    }
  }
  if (targets.length > MAX_CAPTURE_TARGETS) {
    throw coded('TRADINGVIEW_MCP_CAPTURE_TARGETS_INVALID', 'Capture at most 16 symbol/timeframe charts.', 400);
  }
  const restoreTimeframe = explicitTimeframes[0] || primaryTimeframe || null;
  return {
    targets,
    timeframes: uniqueDefined(targets.map((row) => row.timeframe)),
    restore: normalizeOpenChartsInput({
      symbols,
      isUseBtcUrl: input.includeBtc !== false,
      symbolPrefix,
      btcPrefix,
      url: input.url,
      btcUrl: input.btcUrl,
      timeframe: restoreTimeframe,
      btcTimeframe: explicitTimeframes[0] || btcTimeframe || restoreTimeframe,
    }),
  };
}

async function restorePaneLayout(client, request) {
  const layoutState = await callChecked(client, 'pane_set_layout', { layout: request.layout });
  const availablePanes = await waitForPaneCount(client, request.tradingViewSymbols.length, layoutState);
  const prioritizedTargets = [...request.primaryTradingViewTargets, ...request.contextTradingViewTargets];
  for (const [index, row] of prioritizedTargets.slice(0, availablePanes).entries()) {
    await callChecked(client, 'pane_set_symbol', { index, symbol: row.tradingViewSymbol });
    if (row.timeframe) {
      await callChecked(client, 'pane_focus', { index });
      await callChecked(client, 'chart_set_timeframe', { timeframe: row.timeframe });
    }
  }
  if (availablePanes > 0) await callChecked(client, 'pane_focus', { index: 0 });
}

function consumeScreenshot(filePath, mcpRoot) {
  const screenshotRoot = path.resolve(mcpRoot, 'screenshots');
  const resolved = path.resolve(String(filePath || ''));
  const actualRoot = fs.realpathSync.native(screenshotRoot);
  const actualParent = fs.realpathSync.native(path.dirname(resolved));
  if (path.relative(actualRoot, actualParent) !== '') {
    throw coded('TRADINGVIEW_MCP_SCREENSHOT_INVALID', 'TradingView MCP returned an invalid screenshot path.', 502);
  }
  let source;
  try {
    const info = fs.lstatSync(resolved);
    if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > MAX_SCREENSHOT_SOURCE_BYTES) {
      throw coded('TRADINGVIEW_MCP_SCREENSHOT_INVALID', 'TradingView MCP returned an invalid screenshot file.', 502);
    }
    source = fs.readFileSync(resolved);
  } finally {
    try { fs.unlinkSync(resolved); } catch {}
  }
  const { nativeImage } = require('electron');
  let image = nativeImage.createFromBuffer(source);
  if (image.isEmpty()) throw coded('TRADINGVIEW_MCP_SCREENSHOT_INVALID', 'TradingView MCP returned an unreadable screenshot.', 502);
  const size = image.getSize();
  if (size.width < 320 || size.height < 180) {
    throw coded(
      'TRADINGVIEW_MCP_SCREENSHOT_VIEWPORT_SMALL',
      'TradingView returned a collapsed chart surface. Restore its window and try again.',
      503,
    );
  }
  const maxDimension = Math.max(size.width, size.height);
  if (maxDimension > 1600) {
    const scale = 1600 / maxDimension;
    image = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: 'good',
    });
  }
  for (const quality of [82, 72, 62, 52]) {
    const jpeg = image.toJPEG(quality);
    if (jpeg.length > 0 && jpeg.length <= MAX_SCREENSHOT_JPEG_BYTES) return jpeg;
  }
  throw coded('TRADINGVIEW_MCP_SCREENSHOT_TOO_LARGE', 'TradingView chart screenshot is too large for AI Trader.', 413);
}

function normalizeSymbols(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) {
    throw coded('TRADINGVIEW_MCP_SYMBOLS_INVALID', 'Choose between 1 and 8 symbols.', 400);
  }
  const result = value.map((symbol) => String(symbol || '').trim().toUpperCase());
  if (new Set(result).size !== result.length || result.some((symbol) => !SYMBOL.test(symbol))) {
    throw coded('TRADINGVIEW_MCP_SYMBOLS_INVALID', 'The TradingView symbol list is invalid or contains duplicates.', 400);
  }
  return result;
}

function normalizePrefix(value, fallback) {
  if (value == null || value === '') return fallback;
  const result = String(value).trim().toUpperCase().replace(/:$/, '');
  if (!PREFIX.test(result)) throw coded('TRADINGVIEW_MCP_PREFIX_INVALID', 'Invalid TradingView symbol prefix.', 400);
  return result;
}

function normalizeTimeframe(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const upper = raw.toUpperCase().replace(/\s+/g, '');
  if (['D', '1D', 'DAY', 'DAILY'].includes(upper)) return 'D';
  if (['W', '1W', 'WEEK', 'WEEKLY'].includes(upper)) return 'W';
  if (['M', '1M', 'MONTH', 'MONTHLY'].includes(upper)) return 'M';

  const compact = raw.toLowerCase().replace(/[\s_-]+/g, '');
  const hour = compact.match(/^(\d{1,3})(h|hr|hrs|hour|hours)$/);
  if (hour) {
    const minutes = Number(hour[1]) * 60;
    return minutes >= 60 && minutes <= 10_080 ? String(minutes) : null;
  }
  const minute = compact.match(/^(\d{1,5})(m|min|mins|minute|minutes)?$/);
  if (minute) {
    const minutes = Number(minute[1]);
    return Number.isInteger(minutes) && minutes >= 1 && minutes <= 10_080 ? String(minutes) : null;
  }
  return null;
}

function normalizeOptionalTimeframe(value) {
  if (value == null || value === '') return null;
  const normalized = normalizeTimeframe(value);
  if (!normalized) throw coded('TRADINGVIEW_MCP_TIMEFRAME_INVALID', 'Invalid TradingView timeframe.', 400);
  return normalized;
}

function normalizeTimeframeList(value) {
  const raw = Array.isArray(value) ? value : [value];
  const result = uniqueDefined(raw.map(normalizeTimeframe));
  if (!result.length || result.length > 4) {
    throw coded('TRADINGVIEW_MCP_TIMEFRAME_INVALID', 'Choose between 1 and 4 valid TradingView timeframes.', 400);
  }
  return result;
}

function timeframeFromTradingViewUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  for (const key of ['interval', 'timeframe', 'resolution', 'tf']) {
    try {
      const parsed = new URL(raw, 'https://www.tradingview.com');
      const valueFromUrl = parsed.searchParams.get(key);
      const normalized = normalizeTimeframe(valueFromUrl);
      if (normalized) return normalized;
    } catch {}
    const match = raw.match(new RegExp(`[?&#]${key}=([^&#]+)`, 'i'));
    const normalized = normalizeTimeframe(match ? decodeURIComponent(match[1]) : '');
    if (normalized) return normalized;
  }
  return null;
}

function uniqueDefined(values) {
  return [...new Set((values || []).filter((value) => value != null && value !== ''))];
}

function toTradingViewSymbol(symbol, prefix) {
  const ticker = symbol
    .replace('/USDC:USDC', 'USDC')
    .replace('/USDT:USDT', 'USDT')
    .replace('/', '');
  return prefix ? `${prefix}:${ticker}` : ticker;
}

function isBtcSymbol(symbol) {
  return /^BTC\/(?:USDT|USDC)/.test(symbol) || /^BTC(?:USDT|USDC)$/.test(symbol);
}

function layoutForCount(count) {
  if (count <= 1) return 's';
  if (count === 2) return '2h';
  if (count === 3) return '3h';
  if (count === 4) return '4';
  if (count <= 6) return '6';
  return '8';
}

function sanitizedEnvironment() {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  for (const key of Object.keys(env)) {
    if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
  }
  return env;
}

function assertInstalled(serverPath, recoveryPath) {
  if (fs.existsSync(serverPath) && fs.existsSync(recoveryPath)) return;
  throw coded(
    'TRADINGVIEW_MCP_NOT_INSTALLED',
    'TradingView MCP is not installed. Install or repair Dopamine Trading from the Cortex App Store.',
    503,
  );
}

function publicMessage(error) {
  return String(error?.message || error || 'TradingView MCP failed.')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 500);
}

function coded(code, message, status) {
  return Object.assign(new Error(message), { code, status });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  createTradingViewMcpClient,
  __testUtils: {
    layoutForCount,
    captureFilename,
    normalizeTimeframe,
    normalizeTimeframeList,
    normalizeCaptureChartsInput,
    normalizeOpenChartsInput,
    openSymbolsInTabs,
    collapseTargetsBySymbol,
    tabTargetKey,
    tabSymbolKey,
    timeframeFromTradingViewUrl,
    toTradingViewSymbol,
  },
};
