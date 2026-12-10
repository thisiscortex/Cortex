// Fixed, provider-scoped API-key creation for the optional Voice TTS feature.
//
// This is intentionally not a general browser automation API. The only caller
// can select one of the two providers below; it cannot supply a URL, selector,
// JavaScript expression, key name, or key permissions. The user supplies only
// the provider's normal interactive login in the Cortex Browser.

const PROVIDERS = Object.freeze({
  openai: {
    openUrl: 'https://platform.openai.com/settings/organization/api-keys',
    origins: ['https://platform.openai.com'],
    pathPrefixes: ['/settings/organization/api-keys'],
    label: 'OpenAI',
  },
  elevenlabs: {
    openUrl: 'https://elevenlabs.io/app/developers/api-keys',
    origins: ['https://elevenlabs.io'],
    pathPrefixes: ['/app/developers/api-keys'],
    label: 'ElevenLabs',
  },
});

function providerPlan(provider) {
  return PROVIDERS[String(provider || '').trim().toLowerCase()] || null;
}

function pageOriginAllowed(rawUrl, plan) {
  try {
    const url = new URL(String(rawUrl || ''));
    return !!plan
      && plan.origins.includes(url.origin)
      && plan.pathPrefixes.some((prefix) => url.pathname.startsWith(prefix));
  } catch {
    return false;
  }
}

/**
 * Keep acceptance deliberately narrow. A created provider key is a one-time
 * secret; treating arbitrary clipboard or page text as one could persist an
 * unrelated credential. The provider page may display it in text or copy it
 * to Electron's clipboard, both flowing through this same validator.
 */
function normalizeCapturedKey(provider, value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  const pattern = provider === 'openai'
    ? /^sk-(?:proj-)?[A-Za-z0-9_-]{16,}$/
    : /^(?:sk_|xi-)[A-Za-z0-9_-]{20,}$/;
  return pattern.test(trimmed) ? trimmed : '';
}

// Serialized into a provider page's main world by setupExpression(). It must
// stay self-contained and only make the fixed UI changes needed to name and
// create this feature's key. It does not inspect cookies, local/session
// storage, network traffic, or any arbitrary page data.
function driveVoiceApiKeySetup(provider, priorAttempts) {
  const attempts = new Set(Array.isArray(priorAttempts) ? priorAttempts : []);
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const folded = (value) => clean(value).toLowerCase();
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const keyPattern = provider === 'openai'
    ? /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/g
    : /\b(?:sk_|xi-)[A-Za-z0-9_-]{20,}\b/g;
  const keyFrom = (value) => {
    const matches = String(value || '').match(keyPattern);
    return matches?.[0] || '';
  };
  const buttonText = (element) => folded([
    element?.innerText,
    element?.textContent,
    element?.getAttribute?.('aria-label'),
    element?.getAttribute?.('title'),
  ].filter(Boolean).join(' '));
  const controls = Array.from(document.querySelectorAll('button, select, [role="button"], [role="combobox"], input[role="combobox"], input[placeholder*="project" i], input[type="button"], input[type="submit"]'))
    .filter(visible);
  const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(visible);
  const result = { status: 'waiting', key: '', actionAttempted: '', copyClicked: false };
  let elevenLabsCreateDialog = null;

  // First prefer an unmasked full key already presented by the provider's
  // confirmation UI. Limit the scan to confirmation elements rather than
  // reading the document body or arbitrary page data.
  for (const input of inputs) {
    const key = keyFrom(input.value || input.getAttribute('value'));
    if (key) return { ...result, status: 'captured', key };
  }
  const secretElements = Array.from(document.querySelectorAll('code, pre, [role="dialog"]')).filter(visible);
  for (const element of secretElements) {
    const key = keyFrom(element.innerText || element.textContent || '');
    if (key) return { ...result, status: 'captured', key };
  }

  if (provider === 'openai' && attempts.has('confirm-create-key')) {
    // The native main process already pressed the fixed confirmation. Wait for
    // the provider's one-time-key panel instead of reopening the Project UI.
    return { ...result, status: 'creating-key' };
  }

  const clickOnce = (attempt, predicate, status) => {
    if (attempts.has(attempt)) return false;
    const target = controls.find((element) => !element.disabled && predicate(buttonText(element)));
    if (!target) return false;
    target.click();
    return { ...result, status, actionAttempted: attempt };
  };
  const pointerTarget = (attempt, element, status) => {
    if (attempts.has(attempt) || !element || !visible(element)) return false;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    return {
      ...result,
      status,
      actionAttempted: attempt,
      pointerClick: {
        x: Math.round(rect.left + (rect.width / 2)),
        y: Math.round(rect.top + (rect.height / 2)),
      },
    };
  };
  const setName = () => {
    if (attempts.has('set-name')) return false;
    const input = inputs.find((element) => {
      const text = folded([
        element.getAttribute('name'),
        element.getAttribute('id'),
        element.getAttribute('placeholder'),
        element.getAttribute('aria-label'),
        element.closest('label')?.innerText,
        element.parentElement?.parentElement?.innerText,
      ].filter(Boolean).join(' '));
      return element instanceof HTMLInputElement && element.type !== 'password' && /(^|\s)(name|label)(\s|$)/.test(text);
    });
    // ElevenLabs now pre-populates a randomly generated key name. This form
    // belongs to the fixed setup flow, so replace that provider default with
    // the feature-owned label before the key can be created.
    if (!input || input.value === 'Cortex Voice TTS') return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter && input instanceof HTMLInputElement) setter.call(input, 'Cortex Voice TTS');
    else input.value = 'Cortex Voice TTS';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { ...result, status: 'naming', actionAttempted: 'set-name' };
  };

  // OpenAI's create-secret dialog requires a project. Prefer its Default
  // project and, for accounts where that label is absent, the only/first
  // project exposed by the open picker. This stays limited to the fixed
  // create-secret dialog: it never creates, renames, or changes a project.
  const selectOpenAiProject = () => {
    if (provider !== 'openai') return false;
    // OpenAI portals the form outside its ARIA dialog node. Query the fixed
    // API-keys document rather than that incomplete dialog subtree so the
    // rendered selected-project span is visible to the state check below.
    const scope = document;
    const fieldText = (element) => {
      const id = element?.getAttribute?.('id') || '';
      const labelledBy = String(element?.getAttribute?.('aria-labelledby') || '')
        .split(/\s+/)
        .map((labelId) => document.getElementById(labelId)?.innerText || document.getElementById(labelId)?.textContent || '');
      const associatedLabels = id
        ? Array.from(document.querySelectorAll('label'))
          .filter((label) => label.getAttribute('for') === id)
          .map((label) => label.innerText || label.textContent || '')
        : [];
      return folded([
        buttonText(element),
        element?.getAttribute?.('name'),
        element?.getAttribute?.('id'),
        element?.getAttribute?.('placeholder'),
        element?.getAttribute?.('aria-label'),
        element?.closest?.('label')?.innerText,
        ...labelledBy,
        ...associatedLabels,
      ].filter(Boolean).join(' '));
    };
    const chooseProject = (attempt, choices) => {
      if (attempts.has(attempt)) return false;
      const available = choices.filter((element) => {
        if (!visible(element) || element.disabled) return false;
        return !/\b(?:create|manage|settings)\b/.test(folded(element.innerText || element.textContent || ''));
      });
      const target = available.find((element) => /\bdefault project\b/.test(folded(element.innerText || element.textContent || '')))
        || available[0];
      if (!target) return false;
      return pointerTarget(attempt, target, 'selecting-openai-project');
    };

    const nativeProjectSelect = Array.from(scope.querySelectorAll('select')).find((element) => /\bproject\b/.test(fieldText(element)));
    const nativeSelectedText = nativeProjectSelect?.selectedOptions?.[0]?.text || '';
    if (nativeProjectSelect && nativeProjectSelect.value && !/^(select|choose)\b/.test(folded(nativeSelectedText))) {
      // The project is already selected. Do not reopen its picker; let the
      // normal Create-secret action run on this scan.
      return false;
    }
    // Do not treat a "Default project" row in the open picker as selected.
    // OpenAI gives the current value its own api-key-entity-select wrapper;
    // that is the only place where this state check is meaningful.
    const selectedProjectControl = Array.from(scope.querySelectorAll('.api-key-entity-select span'))
      .find((element) => {
        const text = folded(element.innerText || element.textContent || '');
        return text && !/^(?:select|choose)\s+project(?:\s*(?:…|\.\.\.))?$/.test(text);
      });
    if (selectedProjectControl) return false;

    if (nativeProjectSelect) {
      const openedNativePicker = pointerTarget('open-openai-project-picker', nativeProjectSelect, 'opening-openai-project-picker');
      if (openedNativePicker) return { ...openedNativePicker, selectFirstNativeProject: true };
    }

    const menuOptions = Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], [role="menuitemradio"], [role="treeitem"], [data-radix-collection-item]'))
      .filter((element) => {
        const text = folded(element.innerText || element.textContent || '');
        return /\bdefault project\b/.test(text)
          || !!element.closest('[role="listbox"], [role="menu"], [data-radix-popper-content-wrapper], [data-radix-select-content]');
      });
    const defaultProjectText = Array.from(document.querySelectorAll('button, [role="button"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="treeitem"], div, span, li'))
      .filter(visible)
      .filter((element) => /^default\s+project$/.test(folded(element.innerText || element.textContent || '')));
    const selected = chooseProject('select-openai-project', [...menuOptions, ...defaultProjectText]);
    if (selected) return selected;

    const labels = Array.from(scope.querySelectorAll('label')).filter((label) => /\bproject\b/.test(folded(label.innerText || label.textContent || '')));
    const textPicker = Array.from(scope.querySelectorAll('button, select, [role="button"], [role="combobox"], [aria-haspopup], div, span'))
      .filter(visible)
      .find((element) => /^select\s+project(?:\s*(?:…|\.\.\.))?$/.test(clean(element.innerText || element.textContent || '')));
    const labelledPicker = labels.flatMap((label) => {
      const fieldId = label.getAttribute('for');
      const referenced = fieldId ? document.getElementById(fieldId) : null;
      const nested = Array.from(label.querySelectorAll('button, select, [role="button"], [role="combobox"], input'));
      const sibling = label.nextElementSibling
        ? [
          ...(label.nextElementSibling.matches('button, select, [role="button"], [role="combobox"], input') ? [label.nextElementSibling] : []),
          ...Array.from(label.nextElementSibling.querySelectorAll('button, select, [role="button"], [role="combobox"], input')),
        ]
        : [];
      return [referenced, ...nested, ...sibling].filter(Boolean);
    });
    const picker = controls.find((element) => {
      if (!scope.contains(element)) return false;
      const text = fieldText(element);
      return /\b(?:select|choose)?\s*project\b/.test(text) && !/create|delete|manage/.test(text);
    }) || textPicker || labelledPicker.find((element) => visible(element) && !element.disabled);
    if (!picker || picker.disabled) return false;
    if (attempts.has('open-openai-project-picker') && attempts.has('retry-open-openai-project-picker')) return false;
    return pointerTarget(
      attempts.has('open-openai-project-picker')
        ? 'retry-open-openai-project-picker'
        : 'open-openai-project-picker',
      picker,
      'opening-openai-project-picker',
    );
  };

  // ElevenLabs renders permissions as rows with separate No Access / Access
  // tabs. Work only inside its Create API Key dialog, require the key
  // restriction switch, then activate the Text to Speech row's Access tab.
  // No broad/unrestricted permission setting is ever chosen by Cortex.
  if (provider === 'elevenlabs') {
    const elevenLabsDialog = Array.from(document.querySelectorAll('[role="dialog"]'))
      .find((element) => visible(element) && /create\s+api\s+key/.test(folded(element.innerText || element.textContent || '')));
    if (elevenLabsDialog) {
      const restrictLabel = Array.from(elevenLabsDialog.querySelectorAll('label'))
        .find((element) => folded(element.innerText || element.textContent || '') === 'restrict key');
      const restrictKey = restrictLabel?.htmlFor
        ? document.getElementById(restrictLabel.htmlFor)
        : null;
      if (!(restrictKey instanceof HTMLButtonElement) || restrictKey.getAttribute('role') !== 'switch') {
        return { ...result, status: 'waiting-for-restricted-key' };
      }
      if (restrictKey.getAttribute('aria-checked') !== 'true') {
        if (attempts.has('restrict-elevenlabs-key')) {
          return { ...result, status: 'configuring-permissions' };
        }
        restrictKey.click();
        return { ...result, status: 'configuring-permissions', actionAttempted: 'restrict-elevenlabs-key' };
      }

      const textToSpeechRow = Array.from(elevenLabsDialog.querySelectorAll('li'))
        .find((element) => Array.from(element.querySelectorAll('span'))
          .some((label) => folded(label.innerText || label.textContent || '') === 'text to speech'));
      const textToSpeechAccess = textToSpeechRow
        ? Array.from(textToSpeechRow.querySelectorAll('button[role="tab"]'))
          .find((element) => /(?:^|-)content-access$/.test(String(element.getAttribute('aria-controls') || '')))
        : null;
      if (!(textToSpeechAccess instanceof HTMLButtonElement)) {
        return { ...result, status: 'waiting-for-text-to-speech-permission' };
      }
      if (textToSpeechAccess.getAttribute('aria-selected') !== 'true') {
        if (attempts.has('enable-text-to-speech')) {
          return { ...result, status: 'configuring-permissions' };
        }
        // ElevenLabs ignores HTMLElement.click() for this Radix tab. Scroll
        // the fixed permission control into the visible dialog and have the
        // trusted Electron process issue the native input event instead.
        textToSpeechAccess.scrollIntoView({ block: 'center', inline: 'nearest' });
        const selectTextToSpeech = pointerTarget(
          'enable-text-to-speech',
          textToSpeechAccess,
          'configuring-permissions',
        );
        return selectTextToSpeech || { ...result, status: 'waiting-for-text-to-speech-permission' };
      }
      elevenLabsCreateDialog = elevenLabsDialog;
    }
  }

  const named = setName();
  if (named) return named;

  const selectedOpenAiProject = selectOpenAiProject();
  if (selectedOpenAiProject) return selectedOpenAiProject;

  if (provider === 'elevenlabs' && elevenLabsCreateDialog) {
    const createKeyButton = Array.from(elevenLabsCreateDialog.querySelectorAll('button'))
      .find((element) => visible(element) && folded(element.innerText || element.textContent || '') === 'create key');
    const confirmedElevenLabsKey = pointerTarget('confirm-create-key', createKeyButton, 'creating-key');
    if (confirmedElevenLabsKey) return confirmedElevenLabsKey;
  }

  // OpenAI's enabled confirmation is a custom button in the portalled form.
  // Use an exact native pointer click here; a synthetic DOM click can be
    // ignored by the form even though it carries the visible label.
  if (provider === 'openai') {
    const createSecretLabel = Array.from(document.querySelectorAll('span, button'))
      .find((element) => visible(element) && folded(element.innerText || element.textContent) === 'create secret key');
    const createSecretButton = createSecretLabel?.closest?.('button')
      || (createSecretLabel instanceof HTMLButtonElement ? createSecretLabel : null);
    const confirmedOpenAiSecret = pointerTarget('confirm-create-key', createSecretButton, 'creating-key');
    if (confirmedOpenAiSecret) return confirmedOpenAiSecret;
  }

  // The first action opens the provider's create-key dialog. The second is
  // restricted to a visible confirmation in that dialog; exact wording varies
  // across provider releases, so accept the documented Create/Generate terms.
  const openCreate = clickOnce(
    'open-create-dialog',
    (text) => /(?:create|new|generate).{0,24}(?:api\s*)?(?:secret\s*)?key/.test(text),
    'opening-create-dialog',
  );
  if (openCreate) return openCreate;

  const confirmCreate = clickOnce(
    'confirm-create-key',
    (text) => /^(?:create|generate)(?:\s+(?:api|secret))?\s+key(?:\s+now)?$/.test(text),
    'creating-key',
  );
  if (confirmCreate) return confirmCreate;

  // ElevenLabs presents the one-time secret in a confirmation dialog with a
  // fixed Copy to Clipboard label. Use a native click because this page also
  // ignores synthetic clicks on its action controls. Electron reads and
  // validates the resulting clipboard value in the trusted main process; no
  // clipboard is exposed to webpage JavaScript or the general renderer.
  if (provider === 'elevenlabs' && attempts.has('confirm-create-key')) {
    const createdKeyDialog = Array.from(document.querySelectorAll('[role="dialog"]'))
      .find((element) => visible(element) && /copy your new api key/.test(folded(element.innerText || element.textContent || '')));
    const copyToClipboard = createdKeyDialog
      ? Array.from(createdKeyDialog.querySelectorAll('button'))
        .find((element) => visible(element) && folded(element.innerText || element.textContent || '') === 'copy to clipboard')
      : null;
    const copiedElevenLabsKey = pointerTarget('copy-created-key', copyToClipboard, 'copying-key');
    if (copiedElevenLabsKey) return { ...copiedElevenLabsKey, copyClicked: true };
  }

  // Other provider confirmations may use a shorter Copy label. Electron reads
  // and validates the resulting value in the trusted main process.
  const copy = clickOnce(
    'copy-created-key',
    (text) => /^(?:copy|copy key|copy api key|copy secret key)$/.test(text),
    'copying-key',
  );
  if (copy) return { ...copy, copyClicked: true };

  return result;
}

function setupExpression(provider, attempts) {
  return `(${driveVoiceApiKeySetup.toString()})(${JSON.stringify(provider)}, ${JSON.stringify(attempts)})`;
}

// OpenAI renders Project as a native select, whose OS popup is not enumerable
// from DOM JavaScript. After Electron has chosen its first option by keyboard,
// this fixed follow-up returns only the enabled confirmation button's center.
function openAiConfirmExpression() {
  return `(() => {
    const clean = (value) => String(value || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const visible = (element) => {
      if (!element || typeof element.getBoundingClientRect !== 'function') return false;
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const label = Array.from(document.querySelectorAll('span, button')).find((element) => (
      visible(element) && clean(element.innerText || element.textContent) === 'create secret key'
    ));
    const button = label?.closest?.('button') || (label instanceof HTMLButtonElement ? label : null);
    if (button?.disabled) return null;
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return { x: Math.round(rect.left + (rect.width / 2)), y: Math.round(rect.top + (rect.height / 2)) };
  })()`;
}

module.exports = {
  normalizeCapturedKey,
  openAiConfirmExpression,
  pageOriginAllowed,
  providerPlan,
  setupExpression,
};
