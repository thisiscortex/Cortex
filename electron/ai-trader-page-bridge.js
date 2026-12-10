/* CORTEX_AI_TRADER_PAGE_BRIDGE_START */
(() => {
  if (globalThis.__cortexAiTraderPageBridgeInstalled) return;
  globalThis.__cortexAiTraderPageBridgeInstalled = true;

  const LOGIN_TIMEOUT_MS = 30_000;
  const windowsRuntime = /^Win/.test(globalThis.navigator?.platform || '');
  const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
  const EVM_PRIVATE_KEY_RE = /^(?:0x)?[0-9a-fA-F]{64}$/;
  const noticeId = 'cortex-ai-trader-connection-notice';
  const llmSettingsId = 'cortex-ai-trader-llm-settings';
  const analysisResultId = 'cortex-ai-trader-analysis-result';
  const cliSentinel = 'cortex-cli';
  const nativeOptionsUrl = (() => {
    try {
      const scriptUrl = document.currentScript?.src;
      return scriptUrl ? new URL('../options.html', scriptUrl).toString() : '';
    } catch {
      return '';
    }
  })();
  let llmMounting = false;
  let llmMounted = false;
  let activeInferenceSource = null;
  let chartOpenInFlight = false;
  let analysisInFlight = false;

  function field(label) {
    return document.querySelector(`input[aria-label="${label}"]`);
  }

  function reloadNativeOptionsPage() {
    // BrowserRouter uses /login and /trading history entries. Reloading one of
    // those file:// URLs asks Chromium for a nonexistent local file, leaving a
    // white window. Always navigate back through the real reviewed entry file.
    if (nativeOptionsUrl) location.replace(nativeOptionsUrl);
    else location.reload();
  }

  function value(label) {
    return String(field(label)?.value || '').replace(/\s+/g, '');
  }

  function selectedExchange() {
    return String(document.querySelector('select[name="Select Exchange"]')?.value || '').toLowerCase();
  }

  function showNotice(message, kind = 'error', action = null) {
    let notice = document.getElementById(noticeId);
    if (!notice) {
      notice = document.createElement('div');
      notice.id = noticeId;
      notice.setAttribute('role', 'alert');
      document.body.appendChild(notice);
    }
    notice.replaceChildren();
    const messageNode = document.createElement('span');
    messageNode.textContent = String(message || 'AI Trader could not connect to the exchange.');
    notice.appendChild(messageNode);
    if (action?.label && typeof action.onClick === 'function') {
      const actionButton = document.createElement('button');
      actionButton.type = 'button';
      actionButton.textContent = String(action.label);
      Object.assign(actionButton.style, {
        flex: '0 0 auto', padding: '6px 10px', color: '#fff', background: '#b91c1c',
        border: '0', borderRadius: '6px', cursor: 'pointer', font: 'inherit', fontWeight: '600',
      });
      actionButton.addEventListener('click', () => void action.onClick(actionButton));
      notice.appendChild(actionButton);
    }
    notice.dataset.kind = kind;
    const palette = kind === 'success'
      ? { color: '#14532d', background: '#f0fdf4', border: '#86efac' }
      : kind === 'info'
        ? { color: '#1e3a8a', background: '#eff6ff', border: '#93c5fd' }
        : kind === 'warning'
          ? { color: '#78350f', background: '#fffbeb', border: '#fcd34d' }
          : { color: '#7f1d1d', background: '#fef2f2', border: '#fca5a5' };
    Object.assign(notice.style, {
      position: 'fixed', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
      zIndex: '2147483647', top: '16px', left: '50%',
      width: 'min(760px, calc(100vw - 32px))', transform: 'translateX(-50%)', boxSizing: 'border-box',
      padding: '11px 14px', color: palette.color, background: palette.background,
      border: `1px solid ${palette.border}`, borderRadius: '8px', boxShadow: '0 8px 24px rgba(15, 23, 42, .18)',
      font: '13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    });
  }

  function sanitizedError(error) {
    return String(error?.message || error || 'AI Trader could not connect to the exchange.')
      .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
      .slice(0, 2000);
  }

  function tradingViewDesktopMissing(error) {
    return /TradingView Desktop is not installed in a supported location/i.test(sanitizedError(error));
  }

  function settingField(element, text) {
    let current = element?.parentElement || null;
    for (let depth = 0; current && depth < 7; depth += 1, current = current.parentElement) {
      if (String(current.textContent || '').includes(text)) return current;
    }
    return null;
  }

  function llmSettingsAnchor(authField) {
    const tradingViewUrlField = settingField(field('Tradingview Symbol URL'), 'Tradingview Symbol URL');
    if (tradingViewUrlField?.parentElement) return tradingViewUrlField;
    return authField;
  }

  function option(value, label, disabled = false) {
    const row = document.createElement('option');
    row.value = value;
    row.textContent = label;
    row.disabled = disabled;
    return row;
  }

  function styledSelect() {
    const select = document.createElement('select');
    Object.assign(select.style, {
      width: '100%', padding: '8px 12px', border: '1px solid #E2E8F0',
      borderRadius: '6px', fontSize: '14px', backgroundColor: 'white',
    });
    return select;
  }

  function fieldLabel(text) {
    const label = document.createElement('div');
    label.textContent = text;
    Object.assign(label.style, { fontWeight: '600', fontSize: '14px', marginBottom: '8px' });
    return label;
  }

  function radioRow(name, value, labelText, checked) {
    const label = document.createElement('label');
    Object.assign(label.style, { display: 'flex', alignItems: 'center', cursor: 'pointer', gap: '8px', marginBottom: '8px' });
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.value = value;
    input.checked = checked;
    const text = document.createElement('span');
    text.textContent = labelText;
    text.style.fontSize = '14px';
    label.append(input, text);
    return { label, input };
  }

  async function callLlmUi(method, payload = {}) {
    const bridge = globalThis.cortexAiTrader;
    if (typeof bridge?.legacyUi !== 'function') {
      throw new Error('Cortex LLM settings bridge is not ready. Reopen AI Trader from the App Store.');
    }
    const timeoutMs = method === 'openCharts' || method === 'installTradingView'
      ? 45_000
      : method === 'analyze'
        ? 180_000
        : method === 'listProviders' || method === 'listModels'
          ? 90_000
          : 25_000;
    let timer;
    try {
      return await Promise.race([
        bridge.legacyUi(method, payload),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Cortex AI Trader ${method} timed out.`)), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  const settingsBridge = {
    getSettings: () => callLlmUi('getSettings'),
    listProviders: (options = {}) => callLlmUi('listProviders', { force: options.force === true }),
    listModels: (provider, options = {}) => callLlmUi('listModels', { provider, force: options.force === true }),
    testProvider: (provider, model) => callLlmUi('testProvider', { provider, model }),
    startCodexLogin: () => callLlmUi('startCodexLogin'),
    getCodexLogin: (id) => callLlmUi('getCodexLogin', { id }),
    stopCodexLogin: (id) => callLlmUi('stopCodexLogin', { id }),
    updateConfig: (patch) => callLlmUi('updateConfig', patch),
    syncMode: () => callLlmUi('syncMode'),
    openCharts: (payload) => callLlmUi('openCharts', {
      symbols: payload?.symbols,
      isUseBtcUrl: payload?.isUseBtcUrl === true,
      symbolPrefix: payload?.symbolPrefix,
      btcPrefix: payload?.btcPrefix,
      url: payload?.url,
      btcUrl: payload?.btcUrl,
      timeframe: payload?.timeframe,
      btcTimeframe: payload?.btcTimeframe,
    }),
    analyze: (payload) => callLlmUi('analyze', { symbols: payload?.symbols }),
    installTradingView: () => callLlmUi('installTradingView'),
  };

  function nativeScreenshotIds(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value
      .map((item) => String(item || '').trim())
      .filter((item) => /^[A-Za-z0-9._-]{1,180}$/.test(item)))]
      .slice(0, 512);
  }

  // The reviewed UI used a user-selected File System Access directory only to
  // persist chart captures. Electron now owns that private store, while the
  // reviewed Start Trading, scheduler, Ask AI, and rule call sites stay intact.
  globalThis.__cortexAiTraderFilesystem = Object.freeze({
    permission: async () => true,
    read: async (value) => {
      const ids = nativeScreenshotIds(value);
      if (!ids.length) return {};
      const result = await callLlmUi('readScreenshots', { ids });
      return result?.images && typeof result.images === 'object' ? result.images : {};
    },
    remove: async (value) => {
      const ids = nativeScreenshotIds(value);
      if (!ids.length) return { removed: 0 };
      return callLlmUi('deleteScreenshots', { ids });
    },
  });

  async function installTradingViewFromNotice(button) {
    const originalLabel = button.textContent;
    button.disabled = true;
    button.style.cursor = 'wait';
    button.style.opacity = '.75';
    button.textContent = 'Starting download…';
    try {
      const result = await settingsBridge.installTradingView();
      if (result?.download?.state === 'running') {
        showNotice(
          `Downloading ${result.download.filename || 'TradingView'} to Downloads. The installer will open automatically when it is ready.`,
          'info',
        );
        return;
      }
      if (result?.download?.state === 'success') {
        showNotice('TradingView installer opened. Complete the installation, then click Open charts again.', 'success');
        return;
      }
      throw new Error('TradingView download did not start.');
    } catch (error) {
      showTradingViewInstallNotice(`TradingView installation could not start: ${sanitizedError(error)}`);
    } finally {
      button.disabled = false;
      button.style.cursor = 'pointer';
      button.style.opacity = '1';
      button.textContent = originalLabel;
    }
  }

  function showTradingViewInstallNotice(message) {
    showNotice(message, 'error', {
      label: 'Install TradingView',
      onClick: installTradingViewFromNotice,
    });
  }

  function showAnalysisResult(result) {
    document.getElementById(analysisResultId)?.remove();
    const overlay = document.createElement('div');
    overlay.id = analysisResultId;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', zIndex: '2147483646', display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '24px', boxSizing: 'border-box', background: 'rgba(15, 23, 42, .58)',
      font: '14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    });
    const panel = document.createElement('section');
    Object.assign(panel.style, {
      width: 'min(760px, 100%)', maxHeight: '85vh', overflow: 'auto', boxSizing: 'border-box',
      padding: '20px', color: '#1E293B', background: '#FFFFFF', borderRadius: '12px',
      boxShadow: '0 24px 70px rgba(15, 23, 42, .35)',
    });
    const header = document.createElement('div');
    Object.assign(header.style, { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px', marginBottom: '14px' });
    const titleBox = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = result?.status === 'decision' ? 'Cortex chart analysis' : 'Analysis held safely';
    Object.assign(title.style, { margin: '0', fontSize: '20px', lineHeight: '1.3' });
    const subtitle = document.createElement('p');
    subtitle.textContent = result?.status === 'decision'
      ? `${result.provider || 'Cortex CLI'} · ${result.model || 'selected model'} · ${Math.max(0, Math.round(Number(result.latencyMs) || 0))} ms`
      : 'No trade decision was accepted.';
    Object.assign(subtitle.style, { margin: '4px 0 0', color: '#64748B', fontSize: '13px' });
    titleBox.append(title, subtitle);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    Object.assign(close.style, { padding: '7px 12px', border: '1px solid #CBD5E1', borderRadius: '6px', background: '#FFFFFF', cursor: 'pointer' });
    close.addEventListener('click', () => overlay.remove());
    header.append(titleBox, close);
    panel.append(header);
    if (result?.status === 'hold') {
      const hold = document.createElement('div');
      Object.assign(hold.style, { padding: '14px', color: '#78350F', background: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: '8px' });
      const holdTitle = document.createElement('strong');
      holdTitle.textContent = `HOLD · ${String(result.code || 'analysis_unavailable').replaceAll('_', ' ')}`;
      const message = document.createElement('p');
      message.textContent = String(result.message || 'Analysis could not produce a validated result.');
      Object.assign(message.style, { margin: '6px 0 0' });
      hold.append(holdTitle, message);
      panel.append(hold);
    } else {
      const decisions = document.createElement('div');
      Object.assign(decisions.style, { display: 'grid', gap: '10px' });
      for (const decision of Array.isArray(result?.decisions) ? result.decisions : []) {
        const card = document.createElement('article');
        Object.assign(card.style, { padding: '14px', border: '1px solid #E2E8F0', borderRadius: '8px', background: '#F8FAFC' });
        const row = document.createElement('div');
        Object.assign(row.style, { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' });
        const symbol = document.createElement('strong');
        symbol.textContent = String(decision.symbol || 'Unknown symbol');
        const action = document.createElement('span');
        action.textContent = String(decision.action || 'hold').replaceAll('_', ' ').toUpperCase();
        Object.assign(action.style, {
          padding: '3px 8px', borderRadius: '999px', fontSize: '11px', fontWeight: '700',
          color: decision.action === 'hold' ? '#475569' : '#166534',
          background: decision.action === 'hold' ? '#E2E8F0' : '#DCFCE7',
        });
        row.append(symbol, action);
        const rationale = document.createElement('p');
        rationale.textContent = String(decision.rationale || 'No rationale supplied.');
        Object.assign(rationale.style, { margin: '8px 0', whiteSpace: 'pre-wrap' });
        const details = document.createElement('small');
        details.textContent = decision.action === 'hold'
          ? `Confidence ${Number(decision.confidence) || 0}%`
          : `Confidence ${Number(decision.confidence) || 0}% · requested ${Number(decision.requestedNotionalPct) || 0}% · ${Number(decision.requestedLeverage) || 0}× · SL ${decision.stopLossPrice} · TP ${decision.takeProfitPrice}`;
        details.style.color = '#64748B';
        card.append(row, rationale, details);
        decisions.append(card);
      }
      panel.append(decisions);
    }
    const safety = document.createElement('p');
    safety.textContent = 'Analysis only — no order was prepared or submitted.';
    Object.assign(safety.style, { margin: '14px 0 0', color: '#64748B', fontSize: '12px' });
    panel.append(safety);
    overlay.append(panel);
    overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
    document.body.append(overlay);
  }

  async function writeExtensionInferenceMode(source) {
    const stored = await chrome.storage.local.get(['settings']);
    const settings = { ...(stored.settings || {}) };
    if (source === 'cortex_cli') {
      if (settings.gptApiKey && settings.gptApiKey !== cliSentinel) settings.cortexApiKeyBackup = settings.gptApiKey;
      if (settings.aiAuthMode && settings.aiAuthMode !== 'cortex_cli') settings.cortexApiAuthMode = settings.aiAuthMode;
      settings.gptApiKey = cliSentinel;
      settings.aiAuthMode = 'cortex_cli';
      settings.cortexInferenceMode = 'cortex_cli';
    } else {
      settings.gptApiKey = settings.cortexApiKeyBackup || (settings.gptApiKey === cliSentinel ? '' : settings.gptApiKey || '');
      settings.aiAuthMode = settings.cortexApiAuthMode === 'oauth_prep' ? 'oauth_prep' : 'api_key';
      settings.cortexInferenceMode = 'api_key';
      delete settings.cortexApiKeyBackup;
      delete settings.cortexApiAuthMode;
    }
    await chrome.storage.local.set({ settings });
  }

  function setOriginalAuthenticationVisibility(source) {
    const authInput = document.querySelector('input[name="aiAuthMode"]');
    const authField = settingField(authInput, 'AI Authentication');
    const keyInput = document.querySelector('input[name="gptApiKey"]');
    const keyField = settingField(keyInput, 'GPT');
    const modelLabel = Array.from(document.querySelectorAll('label')).find((row) => String(row.textContent || '').trim() === 'GPT Model');
    const modelField = settingField(modelLabel, 'GPT Model');
    const display = source === 'cortex_cli' ? 'none' : '';
    if (authField) authField.style.display = display;
    if (keyField && keyField !== authField) keyField.style.display = display;
    if (modelField && modelField !== authField && modelField !== keyField) modelField.style.display = display;
  }

  function enforceSourceActions(source) {
    for (const button of document.querySelectorAll('button')) {
      const text = String(button.textContent || '').trim();
      if (text === 'Open charts') {
        button.disabled = chartOpenInFlight;
        button.title = 'Open the selected symbols through the local TradingView MCP.';
      }
      if (text === 'Check permission') {
        button.disabled = true;
        button.hidden = true;
        button.style.display = 'none';
      }
    }
  }

  function normalizeOverdueSchedulerCountdown() {
    for (const element of document.querySelectorAll('p, span, div')) {
      if (element.children.length) continue;
      const text = String(element.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length > 120 || !/Next round will run in\s+-/.test(text)) continue;
      element.textContent = '🚨Next round is due';
      element.dataset.cortexAiTraderCountdownClamped = 'true';
    }
  }

  async function mountLlmSettings() {
    if (llmMounting || llmMounted || document.getElementById(llmSettingsId)) return;
    const authInput = document.querySelector('input[name="aiAuthMode"]');
    const authField = settingField(authInput, 'AI Authentication');
    const mountField = llmSettingsAnchor(authField);
    const bridge = settingsBridge;
    if (!mountField) return;
    llmMounting = true;
    try {
      const initial = await bridge.getSettings();
      let config = initial.config;
      const source = config.inferenceSource === 'cortex_cli' ? 'cortex_cli' : 'api_key';
      activeInferenceSource = source;
      const stored = await chrome.storage.local.get(['settings']);
      const extensionSource = stored.settings?.aiAuthMode === 'cortex_cli' || stored.settings?.cortexInferenceMode === 'cortex_cli'
        ? 'cortex_cli'
        : 'api_key';
      if (extensionSource !== source) {
        await writeExtensionInferenceMode(source);
        await bridge.syncMode();
        reloadNativeOptionsPage();
        return;
      }

      const container = document.createElement('section');
      container.id = llmSettingsId;
      Object.assign(container.style, { width: '100%', marginBottom: '16px' });
      container.append(fieldLabel('LLM source'));
      const apiRow = radioRow('cortexInferenceSource', 'api_key', 'API key / GPT access token', source === 'api_key');
      const cliRow = radioRow('cortexInferenceSource', 'cortex_cli', 'Cortex LLM CLI', source === 'cortex_cli');
      container.append(apiRow.label, cliRow.label);

      const cliPanel = document.createElement('div');
      Object.assign(cliPanel.style, {
        display: source === 'cortex_cli' ? 'block' : 'none', width: '100%', boxSizing: 'border-box',
        marginTop: '10px', padding: '12px', border: '1px solid #E2E8F0', borderRadius: '8px', background: '#F8FAFC',
      });
      const description = document.createElement('p');
      description.textContent = 'Uses an authenticated Cortex CLI for the existing AI Trader actions, scheduler, Ask AI, quality checks, and trade-decision flow. All original trading and risk rules remain active.';
      Object.assign(description.style, { margin: '0 0 12px', fontSize: '13px', lineHeight: '1.45', color: '#475569' });
      const providerLabel = fieldLabel('CLI provider');
      const providerSelect = styledSelect();
      providerSelect.append(option('', 'Select an authenticated CLI'));
      if (config.provider) {
        providerSelect.append(option(config.provider, `${config.provider} — configured; checking live state`));
        providerSelect.value = config.provider;
      }
      const modelLabel = fieldLabel('Live model');
      modelLabel.style.marginTop = '12px';
      const modelSelect = styledSelect();
      modelSelect.append(option('', 'Select a provider first'));
      if (config.selectedModel) {
        modelSelect.replaceChildren(option(config.selectedModel, `${config.selectedModel} — configured; checking live catalog`));
        modelSelect.value = config.selectedModel;
      }
      modelSelect.disabled = true;
      const reasoningLabel = fieldLabel('Reasoning');
      reasoningLabel.style.marginTop = '12px';
      const reasoningSelect = styledSelect();
      reasoningSelect.disabled = true;
      reasoningSelect.append(option('', 'Provider-defined'));
      const timeoutLabel = fieldLabel('Timeout');
      timeoutLabel.style.marginTop = '12px';
      const timeoutSelect = styledSelect();
      for (const [value, label] of [[30000, '30 seconds'], [60000, '60 seconds'], [90000, '90 seconds'], [180000, '180 seconds']]) {
        timeoutSelect.append(option(String(value), label));
      }
      timeoutSelect.value = String(config.timeoutMs || 90000);

      const analysisPanel = document.createElement('div');
      Object.assign(analysisPanel.style, {
        display: 'block', width: '100%', boxSizing: 'border-box',
        marginTop: '12px', padding: '12px', border: '1px solid #E2E8F0',
        borderRadius: '8px', background: '#F8FAFC',
      });
      const analysisDescription = document.createElement('p');
      analysisDescription.textContent = 'Controls the analysis inputs sent to the model. Chart images and raw OHLCV bars are optional.';
      Object.assign(analysisDescription.style, { margin: '0 0 12px', fontSize: '13px', lineHeight: '1.45', color: '#475569' });

      const includeCharts = document.createElement('label');
      Object.assign(includeCharts.style, { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', fontSize: '13px' });
      const includeChartsCheckbox = document.createElement('input');
      includeChartsCheckbox.type = 'checkbox';
      includeChartsCheckbox.checked = config.includeCharts !== false;
      includeCharts.append(includeChartsCheckbox, document.createTextNode('Include TradingView Desktop screenshots in analysis'));

      const includeOhlcv = document.createElement('label');
      Object.assign(includeOhlcv.style, { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', fontSize: '13px' });
      const includeOhlcvCheckbox = document.createElement('input');
      includeOhlcvCheckbox.type = 'checkbox';
      includeOhlcvCheckbox.checked = config.includeOhlcv === true;
      includeOhlcv.append(includeOhlcvCheckbox, document.createTextNode('Include raw OHLCV bars'));

      const ohlcvSource = document.createElement('label');
      Object.assign(ohlcvSource.style, { display: 'flex', alignItems: 'flex-start', gap: '8px', marginTop: '8px', marginLeft: '24px', fontSize: '13px', lineHeight: '1.4' });
      const ohlcvSourceCheckbox = document.createElement('input');
      ohlcvSourceCheckbox.type = 'checkbox';
      ohlcvSourceCheckbox.checked = config.ohlcvSource === 'tradingview_mcp';
      ohlcvSource.append(ohlcvSourceCheckbox, document.createTextNode('Use TradingView MCP for raw OHLCV bars'));

      const disclosure = document.createElement('label');
      Object.assign(disclosure.style, { display: 'flex', alignItems: 'flex-start', gap: '8px', marginTop: '12px', fontSize: '13px', lineHeight: '1.4' });
      const disclosureCheckbox = document.createElement('input');
      disclosureCheckbox.type = 'checkbox';
      disclosureCheckbox.setAttribute('aria-label', 'Accept Cortex CLI data disclosure');
      disclosureCheckbox.checked = !!config.providerDisclosureAcceptedAt;
      disclosure.append(disclosureCheckbox, document.createTextNode('Required for Cortex CLI: allow the selected symbols, configured prompts, and chart images to be sent to the selected authenticated CLI for analysis.'));
      const disclosureStatus = document.createElement('p');
      Object.assign(disclosureStatus.style, { margin: '6px 0 0 24px', fontSize: '12px', lineHeight: '1.4' });

      const actions = document.createElement('div');
      Object.assign(actions.style, { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '12px' });
      const refreshButton = document.createElement('button');
      refreshButton.type = 'button';
      refreshButton.textContent = 'Refresh CLIs';
      const testButton = document.createElement('button');
      testButton.type = 'button';
      testButton.textContent = 'Test';
      const reauthButton = document.createElement('button');
      reauthButton.type = 'button';
      reauthButton.textContent = 'Sign in again';
      reauthButton.hidden = true;
      const status = document.createElement('span');
      Object.assign(status.style, { fontSize: '12px', color: '#475569' });
      for (const button of [refreshButton, testButton, reauthButton]) {
        Object.assign(button.style, { padding: '7px 12px', border: '1px solid #CBD5E1', borderRadius: '6px', background: 'white', cursor: 'pointer' });
      }
      const loginStatus = document.createElement('p');
      Object.assign(loginStatus.style, { display: 'none', margin: '8px 0 0', fontSize: '12px', lineHeight: '1.45', color: '#1E3A8A', whiteSpace: 'pre-wrap' });
      actions.append(refreshButton, testButton, reauthButton, status);
      const syncOhlcvControls = () => {
        includeOhlcvCheckbox.checked = config.includeOhlcv === true;
        ohlcvSource.style.display = includeOhlcvCheckbox.checked ? 'flex' : 'none';
        ohlcvSourceCheckbox.checked = config.ohlcvSource === 'tradingview_mcp';
      };
      syncOhlcvControls();
      analysisPanel.append(analysisDescription, includeCharts, includeOhlcv, ohlcvSource);
      cliPanel.append(description, providerLabel, providerSelect, modelLabel, modelSelect, reasoningLabel, reasoningSelect, timeoutLabel, timeoutSelect, disclosure, disclosureStatus, actions, loginStatus);
      container.append(analysisPanel, cliPanel);
      mountField.parentElement?.insertBefore(container, mountField);
      setOriginalAuthenticationVisibility(source);
      enforceSourceActions(source);

      let catalog = null;
      const setStatus = (message, error = false) => {
        status.textContent = message;
        status.style.color = error ? '#B91C1C' : '#475569';
      };
      const renderDisclosureState = () => {
        const accepted = !!config.providerDisclosureAcceptedAt;
        disclosureCheckbox.checked = accepted;
        disclosureStatus.textContent = accepted
          ? 'Accepted and saved. Start Trading and Ask AI may send the disclosed data to this CLI.'
          : 'Not accepted. Start Trading and Ask AI will not send prompts or charts to a Cortex CLI.';
        disclosureStatus.style.color = accepted ? '#166534' : '#B91C1C';
        disclosure.style.fontWeight = accepted ? '400' : '600';
        cliPanel.style.borderColor = accepted ? '#E2E8F0' : '#FCA5A5';
      };
      renderDisclosureState();
      const save = async (patch) => {
        setStatus('Saving…');
        try {
          config = await bridge.updateConfig(patch);
          setStatus('Saved');
          return config;
        } catch (error) {
          setStatus(sanitizedError(error), true);
          return null;
        }
      };
      const renderCatalog = async (provider, force = false) => {
        const configuredModel = config.provider === provider ? config.selectedModel : null;
        modelSelect.replaceChildren(option('', provider ? 'Loading live models…' : 'Select a provider first'));
        if (configuredModel) {
          modelSelect.append(option(configuredModel, `${configuredModel} — configured; checking live catalog`));
          modelSelect.value = configuredModel;
        }
        modelSelect.disabled = true;
        reasoningSelect.replaceChildren(option('', 'Provider-defined'));
        reasoningSelect.disabled = true;
        if (!provider || provider === 'antigravity') return;
        try {
          catalog = await bridge.listModels(provider, { force });
          modelSelect.replaceChildren(option('', 'Select a live model'));
          for (const row of catalog.models || []) modelSelect.append(option(row.value, row.label, row.disabled === true));
          modelSelect.disabled = false;
          const selected = config.provider === provider ? config.selectedModel : null;
          if (selected && (catalog.models || []).some((row) => row.value === selected && !row.disabled)) {
            modelSelect.value = selected;
          } else {
            const first = (catalog.models || []).find((row) => !row.disabled);
            if (first) {
              modelSelect.value = first.value;
              const next = await save({ model: first.value, reasoning: first.defaultReasoning || 'medium' });
              if (next) config = next;
            }
          }
          renderReasoning();
        } catch (error) {
          modelSelect.replaceChildren(option('', 'Live catalog unavailable'));
          setStatus(sanitizedError(error), true);
        }
      };
      const renderReasoning = () => {
        const row = catalog?.models?.find((item) => item.value === modelSelect.value);
        reasoningSelect.replaceChildren();
        if (!row?.reasoningLevels?.length) {
          reasoningSelect.append(option('', 'Provider-defined'));
          reasoningSelect.disabled = true;
          return;
        }
        for (const level of row.reasoningLevels) reasoningSelect.append(option(level, level));
        reasoningSelect.value = config.selectedReasoning || row.defaultReasoning || row.reasoningLevels[0];
        reasoningSelect.disabled = false;
      };
      const loadProviders = async (force = false, skipCatalog = false) => {
        setStatus(config.provider ? `Checking ${config.provider} and other CLIs…` : 'Checking CLIs…');
        try {
          const providers = await bridge.listProviders({ force });
          providerSelect.replaceChildren(option('', 'Select an authenticated CLI'));
          for (const row of providers) {
            const disabled = row.provider === 'antigravity' || !row.usable;
            providerSelect.append(option(row.provider, `${row.label} — ${String(row.state).replaceAll('_', ' ')}`, disabled));
          }
          providerSelect.value = config.provider || '';
          providerSelect.disabled = false;
          const configured = providers.find((row) => row.provider === config.provider);
          reauthButton.hidden = configured?.provider !== 'codex';
          if (configured && !configured.usable) {
            setStatus(`${configured.message || `${configured.label} is not ready.`}${configured.loginCommand ? ` ${configured.loginCommand}` : ''}`, true);
          } else {
            setStatus('');
          }
          if (providerSelect.value && !skipCatalog) await renderCatalog(providerSelect.value, force);
        } catch (error) {
          setStatus(sanitizedError(error), true);
        } finally {
          providerSelect.disabled = false;
        }
      };

      apiRow.input.addEventListener('change', async () => {
        if (!apiRow.input.checked) return;
        await bridge.updateConfig({ inferenceSource: 'api_key' });
        await writeExtensionInferenceMode('api_key');
        await bridge.syncMode();
        reloadNativeOptionsPage();
      });
      cliRow.input.addEventListener('change', async () => {
        if (!cliRow.input.checked) return;
        await bridge.updateConfig({ inferenceSource: 'cortex_cli' });
        await writeExtensionInferenceMode('cortex_cli');
        await bridge.syncMode();
        reloadNativeOptionsPage();
      });
      providerSelect.addEventListener('change', async () => {
        catalog = null;
        const next = await save({ provider: providerSelect.value || null });
        if (next) {
          config = next;
          await renderCatalog(providerSelect.value, true);
        }
      });
      modelSelect.addEventListener('change', async () => {
        const row = catalog?.models?.find((item) => item.value === modelSelect.value);
        const next = await save({ model: modelSelect.value, reasoning: row?.defaultReasoning || 'medium' });
        if (next) { config = next; renderReasoning(); }
      });
      reasoningSelect.addEventListener('change', async () => {
        const next = await save({ reasoning: reasoningSelect.value });
        if (next) config = next;
      });
      timeoutSelect.addEventListener('change', async () => {
        const next = await save({ timeoutMs: Number(timeoutSelect.value) });
        if (next) config = next;
      });
      includeChartsCheckbox.addEventListener('change', async () => {
        const next = await save({ includeCharts: includeChartsCheckbox.checked });
        if (next) config = next;
        else includeChartsCheckbox.checked = config.includeCharts !== false;
      });
      includeOhlcvCheckbox.addEventListener('change', async () => {
        const next = await save({ includeOhlcv: includeOhlcvCheckbox.checked });
        if (next) {
          config = next;
          syncOhlcvControls();
        } else {
          syncOhlcvControls();
        }
      });
      ohlcvSourceCheckbox.addEventListener('change', async () => {
        const next = await save({ ohlcvSource: ohlcvSourceCheckbox.checked ? 'tradingview_mcp' : 'hyperliquid' });
        if (next) {
          config = next;
          syncOhlcvControls();
        } else {
          syncOhlcvControls();
        }
      });
      disclosureCheckbox.addEventListener('change', async () => {
        const requested = disclosureCheckbox.checked;
        const next = await save({ acceptDisclosure: requested });
        if (next) config = next;
        else disclosureCheckbox.checked = !!config.providerDisclosureAcceptedAt;
        renderDisclosureState();
      });
      refreshButton.addEventListener('click', () => { void loadProviders(true); });
      reauthButton.addEventListener('click', async () => {
        reauthButton.disabled = true;
        refreshButton.disabled = true;
        testButton.disabled = true;
        loginStatus.style.display = 'block';
        loginStatus.textContent = 'Starting Codex sign-in…';
        let sessionId = '';
        try {
          let snapshot = await bridge.startCodexLogin();
          sessionId = String(snapshot?.id || '');
          if (!sessionId) throw new Error('Codex login did not return a session.');
          let openedUrl = '';
          for (let attempt = 0; attempt < 600; attempt += 1) {
            const loginUrl = String(snapshot?.loginUrl || '');
            const deviceCode = String(snapshot?.deviceCode || '');
            if (loginUrl && loginUrl !== openedUrl) {
              const parsed = new URL(loginUrl);
              // Browser OAuth (/oauth/authorize) by default; /codex/device for the device-code fallback.
              if (parsed.protocol !== 'https:' || parsed.hostname !== 'auth.openai.com'
                || !(parsed.pathname.startsWith('/oauth/authorize') || parsed.pathname.startsWith('/codex/device'))) {
                throw new Error('Codex returned an unexpected sign-in URL.');
              }
              openedUrl = loginUrl;
              await globalThis.cortexAiTraderLegacy.openExternal(loginUrl);
            }
            loginStatus.textContent = deviceCode
              ? `The Codex sign-in page is open in your browser. Enter this one-time code: ${deviceCode}`
              : openedUrl
                ? 'Finish signing in to Codex on the page that opened in your browser.'
                : 'Starting Codex sign-in…';
            if (snapshot?.status === 'done') {
              loginStatus.textContent = 'Codex sign-in completed. Validating this CLI login…';
              if (modelSelect.value) {
                const result = await bridge.testProvider('codex', modelSelect.value);
                if (result?.status !== 'ok') throw new Error(result?.message || 'Codex login validation failed.');
              }
              await loadProviders(true);
              loginStatus.textContent = 'Codex CLI is signed in and ready.';
              loginStatus.style.color = '#166534';
              return;
            }
            if (snapshot?.status === 'error') throw new Error(snapshot?.error || 'Codex sign-in failed.');
            await new Promise((resolve) => setTimeout(resolve, 1_000));
            snapshot = await bridge.getCodexLogin(sessionId);
          }
          throw new Error('Codex sign-in timed out.');
        } catch (error) {
          loginStatus.textContent = sanitizedError(error);
          loginStatus.style.color = '#B91C1C';
          setStatus(sanitizedError(error), true);
          if (sessionId) void bridge.stopCodexLogin(sessionId).catch(() => {});
        } finally {
          reauthButton.disabled = false;
          refreshButton.disabled = false;
          testButton.disabled = false;
        }
      });
      testButton.addEventListener('click', async () => {
        if (!providerSelect.value || !modelSelect.value) return setStatus('Select a provider and live model first.', true);
        setStatus('Testing…');
        try {
          const result = await bridge.testProvider(providerSelect.value, modelSelect.value);
          setStatus(result.message, result.status !== 'ok');
        } catch (error) {
          setStatus(sanitizedError(error), true);
        }
      });
      if (source === 'cortex_cli') {
        if (config.provider) void renderCatalog(config.provider, false);
        void loadProviders(false, !!config.provider);
      }
      llmMounted = true;
    } catch (error) {
      llmMounted = true;
      showNotice(`Cortex LLM settings could not load: ${sanitizedError(error)}`);
    } finally {
      llmMounting = false;
    }
  }

  function relabelExchangeFields() {
    const exchange = selectedExchange();
    const labels = exchange === 'hyperliquid'
      ? [
        ['Api key', 'Account / public address'],
        ['Secret key', 'API wallet private key'],
      ]
      : exchange === 'aster'
        ? [
          ['Api key', 'API wallet / signer address'],
          ['Secret key', 'API wallet private key'],
          ['Wallet Address', 'Login wallet address'],
        ]
        : [
          ['Api key', 'API key'],
          ['Secret key', 'Secret key'],
          ['Wallet Address', 'Wallet Address'],
        ];
    for (const [ariaLabel, text] of labels) {
      const input = field(ariaLabel);
      // Chakra places several fields in the same ancestor. Its first label
      // can belong to a different field; alternating two rewrites there keeps
      // this MutationObserver running forever and prevents auth from loading.
      const container = windowsRuntime ? null : input?.closest('label') || input?.parentElement?.parentElement;
      const label = windowsRuntime ? input?.labels?.[0] || input?.closest('label')
        : container?.querySelector('label') || container?.firstElementChild;
      if (label && label !== input && label.childNodes.length) {
        const textNode = Array.from(label.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
        if (textNode && textNode.textContent !== text) textNode.textContent = text;
      }
      if (input && input.placeholder !== text) input.placeholder = text;
    }
  }

  function validateLogin() {
    const exchange = selectedExchange();
    const api = value('Api key');
    const secret = value('Secret key');
    if (!api) return exchange === 'hyperliquid'
      ? 'Enter the Hyperliquid master account / public address—not the API wallet address.'
      : 'Enter the exchange API key. For Aster, this is the API wallet / signer address.';
    if (!secret) return exchange === 'hyperliquid'
      ? 'Enter the Hyperliquid API wallet private key.'
      : 'Enter the exchange secret key. For Aster, this is the API wallet private key—not the login wallet key.';
    if (exchange === 'gate' && !value('UID')) return 'Enter the Gate UID.';
    if (exchange === 'bitget' && !value('Password')) return 'Enter the Bitget API passphrase.';
    if (exchange === 'hyperliquid') {
      if (!EVM_ADDRESS_RE.test(api)) {
        return 'Hyperliquid account / public address must be a valid 0x-prefixed EVM address. Use the master account address, not the API wallet address.';
      }
      if (!EVM_PRIVATE_KEY_RE.test(secret)) {
        return 'Hyperliquid API wallet private key must be a 32-byte hexadecimal key (with or without the 0x prefix).';
      }
      const vaultAddress = value('Vault address');
      if (vaultAddress && !EVM_ADDRESS_RE.test(vaultAddress)) {
        return 'Hyperliquid vault address must be a valid 0x-prefixed EVM address.';
      }
    }
    if (exchange === 'aster') {
      const walletAddress = value('Wallet Address');
      if (!walletAddress) return 'Enter the Aster login wallet address.';
      if (!EVM_ADDRESS_RE.test(api)) return 'Aster API key must be the 0x-prefixed API wallet / signer address.';
      if (!EVM_ADDRESS_RE.test(walletAddress)) return 'Aster login wallet address must be a valid 0x-prefixed EVM address.';
    }
    return '';
  }

  document.addEventListener('click', (event) => {
    const button = event.target?.closest?.('button');
    const text = String(button?.textContent || '').trim();
    if (!button || (text !== 'Login' && text !== 'Logging in...')) return;
    const error = validateLogin();
    if (!error) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    showNotice(error);
  }, true);

  document.addEventListener('change', () => {
    relabelExchangeFields();
    const notice = document.getElementById(noticeId);
    if (notice) notice.style.display = 'none';
  }, true);

  const observer = new MutationObserver(() => {
    relabelExchangeFields();
    normalizeOverdueSchedulerCountdown();
    if (llmMounted && !document.getElementById(llmSettingsId)) {
      llmMounted = false;
    }
    if (!llmMounted) void mountLlmSettings();
    const source = document.querySelector('input[name="cortexInferenceSource"]:checked')?.value;
    if (source) activeInferenceSource = source;
    if (activeInferenceSource) enforceSourceActions(activeInferenceSource);
  });
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
  relabelExchangeFields();
  normalizeOverdueSchedulerCountdown();
  void chrome.storage.local.get(['settings']).then((stored) => {
    activeInferenceSource = stored.settings?.aiAuthMode === 'cortex_cli' || stored.settings?.cortexInferenceMode === 'cortex_cli'
      ? 'cortex_cli'
      : 'api_key';
    enforceSourceActions(activeInferenceSource);
  }).catch(() => {});
  void mountLlmSettings();

  // The reviewed UI catches login failures without rendering them. The
  // installed runtime copy calls this hook from that catch boundary so the
  // button's own finally block always clears its loading state and the native
  // window always shows a sanitized explanation.
  globalThis.__cortexAiTraderLoginError = (error) => {
    showNotice(sanitizedError(error));
  };

  const runtime = globalThis.chrome?.runtime;
  const originalSendMessage = runtime?.sendMessage?.bind(runtime);
  if (!originalSendMessage) return;

  const openChartsThroughMcp = async (message, callback) => {
    try {
      const result = await settingsBridge.openCharts(message.payload || {});
      const openedCount = Number(result?.openedChartCount || result?.paneCount || result?.opened || message.payload?.symbols?.length || 0);
      const tabCount = Number(result?.tabCount || 0);
      const omittedCount = Array.isArray(result?.omittedTradingViewSymbols) ? result.omittedTradingViewSymbols.length : 0;
      if (result?.usedTabMode && omittedCount === 0) {
        showNotice(
          `Opened ${openedCount || 1} chart${openedCount === 1 ? '' : 's'} in dedicated TradingView tab${openedCount === 1 ? '' : 's'}.`,
          'success',
        );
      } else if (result?.usedTabFallback && omittedCount === 0) {
        showNotice(
          `Opened ${openedCount || 1} chart${openedCount === 1 ? '' : 's'} in TradingView Desktop. ${tabCount} additional chart${tabCount === 1 ? '' : 's'} opened in separate tab${tabCount === 1 ? '' : 's'} because the current layout supports ${Number(result?.paneCount || 1)} pane${Number(result?.paneCount || 1) === 1 ? '' : 's'}.`,
          'success',
        );
      } else if (result?.layoutLimited) {
        showNotice(
          `Opened ${openedCount || 1} chart${openedCount === 1 ? '' : 's'} in TradingView Desktop. TradingView could not create ${omittedCount || 'all'} of the additional chart tab${omittedCount === 1 ? '' : 's'} requested by this layout.`,
          'warning',
        );
      } else {
        showNotice(`Opened ${openedCount || 'the selected'} chart${openedCount === 1 ? '' : 's'} in TradingView Desktop.`, 'success');
      }
      const response = {
        type: 'SUCCESS_RESPONSE',
        payload: { requestId: message.id || '', data: result, messageType: 'OPEN_CHART_TABS' },
        timestamp: Date.now(),
      };
      callback?.(response);
      return response;
    } catch (error) {
      const messageText = `TradingView MCP could not open charts: ${sanitizedError(error)}`;
      if (tradingViewDesktopMissing(error)) showTradingViewInstallNotice(messageText);
      else showNotice(messageText);
      const response = {
        type: 'ERROR_RESPONSE',
        payload: { requestId: message.id || '', error: messageText, code: 'TRADINGVIEW_MCP_OPEN_FAILED' },
        timestamp: Date.now(),
      };
      callback?.(response);
      return response;
    }
  };

  const openChartsThroughSelectedSource = async (message, callback) => {
    return openChartsThroughMcp(message, callback);
  };

  function selectedSymbolsFromPage() {
    const matches = String(document.body?.innerText || '').match(/[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?/g) || [];
    return Array.from(new Set(matches)).slice(0, 8);
  }

  async function selectedSymbolsForAction() {
    const stored = await chrome.storage.local.get(['settings', 'startPageSelectedSymbols', 'preSelectedSymbols']);
    const settings = stored.settings || {};
    const selectedState = stored.startPageSelectedSymbols?.data?.data
      || stored.startPageSelectedSymbols?.data
      || stored.startPageSelectedSymbols;
    const candidate = Array.isArray(settings.symbols) || typeof settings.symbols === 'string'
      ? settings.symbols
      : Array.isArray(selectedState)
        ? selectedState
        : stored.preSelectedSymbols;
    const values = Array.isArray(candidate)
      ? candidate
      : String(candidate || '').split(',').map((symbol) => symbol.trim()).filter(Boolean);
    const valid = values
      .map((symbol) => String(symbol || '').trim().toUpperCase())
      .filter((symbol) => /^[A-Z0-9._-]{1,24}\/(?:USDT|USDC)(?::(?:USDT|USDC))?$/.test(symbol));
    return Array.from(new Set(valid.length ? valid : selectedSymbolsFromPage())).slice(0, 8);
  }

  // The reviewed page disables all three chart/permission buttons whenever
  // its legacy browser-tab socket is unavailable. Cortex chart opening is
  // independent of that socket and always belongs to TradingView MCP, so
  // capture the old button before React's disabled-state handler.
  document.addEventListener('click', (event) => {
    const button = event.target?.closest?.('button');
    if (!button || String(button.textContent || '').trim() !== 'Open charts') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (chartOpenInFlight) return;
    chartOpenInFlight = true;
    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = 'Opening charts…';
    button.title = 'Opening the selected symbols through the local TradingView MCP…';
    showNotice('Opening the selected symbols through TradingView MCP…', 'info');
    void Promise.all([chrome.storage.local.get(['settings']), selectedSymbolsForAction()]).then(([stored, symbols]) => {
      const settings = stored.settings || {};
      return openChartsThroughMcp({
        id: `cortex_open_charts_${Date.now()}`,
        payload: {
          symbols,
          isUseBtcUrl: settings.isUseBtcUrl === true,
          symbolPrefix: settings.tradingViewURLEnablePrefix ? settings.tradingViewPrefix : undefined,
          btcPrefix: settings.tradingViewBTCURLEnablePrefix ? settings.tradingViewBTCPrefix : undefined,
          url: settings.tradingViewUrl,
          btcUrl: settings.tradingViewBtcUrl,
        },
      });
    }).catch((error) => {
      const message = `TradingView MCP could not open charts: ${sanitizedError(error)}`;
      if (tradingViewDesktopMissing(error)) showTradingViewInstallNotice(message);
      else showNotice(message);
    }).finally(() => {
      chartOpenInFlight = false;
      button.textContent = originalLabel;
      enforceSourceActions(activeInferenceSource);
    });
  }, true);

  const wrappedSendMessage = (message, callback) => {
    if (message?.type === 'OPEN_CHART_TABS') {
      const request = openChartsThroughSelectedSource(message, typeof callback === 'function' ? callback : undefined);
      return typeof callback === 'function' ? undefined : request;
    }
    if (message?.type !== 'LOGIN' || typeof callback !== 'function') {
      return originalSendMessage(message, callback);
    }
    let settled = false;
    const finish = (response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const data = response?.payload?.data;
      const error = response?.type === 'ERROR_RESPONSE'
        ? response?.payload?.error
        : (!data?.success ? data?.error : data?.warning);
      if (error) showNotice(error, data?.success ? 'warning' : 'error');
      callback(response);
    };
    const timer = setTimeout(() => {
      const error = selectedExchange() === 'hyperliquid'
        ? 'Hyperliquid connection timed out after 30 seconds. Verify the master account address, API wallet private key, vault selection, and network access.'
        : 'Exchange connection timed out after 30 seconds. Verify the API key, secret key, wallet address, network access, and any exchange IP allowlist.';
      showNotice(error);
      finish({
        type: 'ERROR_RESPONSE',
        payload: { requestId: message.id, error },
      });
    }, LOGIN_TIMEOUT_MS);
    try {
      return originalSendMessage(message, finish);
    } catch (error) {
      finish({
        type: 'ERROR_RESPONSE',
        payload: { requestId: message.id, error: sanitizedError(error) },
      });
      return undefined;
    }
  };

  try {
    runtime.sendMessage = wrappedSendMessage;
    if (runtime.sendMessage === wrappedSendMessage) return;
  } catch {}
  try {
    Object.defineProperty(runtime, 'sendMessage', { configurable: true, value: wrappedSendMessage });
  } catch {
    try {
      showNotice('Cortex could not install the exchange connection guard. Restart the AI Trader window and try again.');
    } catch {}
  }
})();
/* CORTEX_AI_TRADER_PAGE_BRIDGE_END */
