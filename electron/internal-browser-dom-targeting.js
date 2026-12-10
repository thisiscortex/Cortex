'use strict';

const DEFAULT_VIEWPORT = Object.freeze({ width: 1280, height: 900 });
const DEFAULT_ELEMENT_QUERY_LIMIT = 40;
const MAX_ELEMENT_QUERY_LIMIT = 100;
const DEFAULT_WAIT_TIMEOUT_MS = 5000;
const MAX_WAIT_TIMEOUT_MS = 10_000;

function clampFocusPoint(point, viewport = DEFAULT_VIEWPORT) {
  const width = clampInteger(viewport?.width, 0, 10000);
  const height = clampInteger(viewport?.height, 0, 10000);
  return {
    x: clampInteger(point?.x, 0, width),
    y: clampInteger(point?.y, 0, height),
  };
}

function elementRef(epoch, index) {
  return `e${Math.max(1, Math.trunc(Number(epoch) || 1))}-${Math.max(0, Math.trunc(Number(index) || 0))}`;
}

function parseElementRef(value) {
  const match = /^e([1-9]\d*)-(\d+)$/.exec(String(value || '').trim());
  if (!match) return null;
  const epoch = Number(match[1]);
  const index = Number(match[2]);
  if (!Number.isSafeInteger(epoch) || !Number.isSafeInteger(index)) return null;
  return { epoch, index };
}

function elementQueryLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_ELEMENT_QUERY_LIMIT;
  return Math.max(1, Math.min(MAX_ELEMENT_QUERY_LIMIT, Math.round(number)));
}

function waitTimeoutMs(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_WAIT_TIMEOUT_MS;
  return Math.max(0, Math.min(MAX_WAIT_TIMEOUT_MS, Math.round(number)));
}

function clampInteger(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, Math.round(number)));
}

/**
 * Runs inside the controlled page through Playwright `page.evaluate` or
 * Electron `webContents.executeJavaScript`. It intentionally returns only
 * bounded, redacted structures and never exposes a general page-eval surface.
 */
async function evaluateBrowserDomOperation(input) {
  const operation = String(input?.operation || '');
  const sensitiveName = /authorization|cookie|set-cookie|token|secret|password|passwd|credential|session|api[-_]?key|csrf|xsrf|assertion|code|state/i;
  const sensitiveValue = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|sk-[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9._-]+/i;
  const interactiveSelector = [
    'a[href]',
    'button',
    'input',
    'select',
    'textarea',
    'summary',
    '[role="button"]',
    '[role="link"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="switch"]',
    '[role="option"]',
    '[contenteditable=""]',
    '[contenteditable="true"]',
    '[contenteditable="plaintext-only"]',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  const visualViewport = window.visualViewport;
  const viewportLeft = finiteNumber(visualViewport?.offsetLeft, 0);
  const viewportTop = finiteNumber(visualViewport?.offsetTop, 0);
  const viewportWidth = finitePositive(visualViewport?.width, finitePositive(input?.viewport?.width, window.innerWidth || document.documentElement?.clientWidth || 0));
  const viewportHeight = finitePositive(visualViewport?.height, finitePositive(input?.viewport?.height, window.innerHeight || document.documentElement?.clientHeight || 0));
  const viewportRight = viewportLeft + viewportWidth;
  const viewportBottom = viewportTop + viewportHeight;

  if (operation === 'query') {
    const requestedSelector = clipped(String(input?.selector || '').trim(), 512);
    const selector = requestedSelector || interactiveSelector;
    const nodes = query(selector);
    if (!nodes.ok) return nodes;

    const roleFilter = normalized(String(input?.role || ''));
    const textFilter = folded(String(input?.text || ''));
    const matching = [];
    for (const element of nodes.elements) {
      const role = roleFor(element);
      const name = accessibleName(element);
      if (roleFilter && normalized(role) !== roleFilter) continue;
      if (textFilter && !folded(name).includes(textFilter)) continue;
      matching.push(describe(element));
    }

    const limit = Math.max(1, Math.min(100, Math.round(Number(input?.limit) || 40)));
    return {
      ok: true,
      total: matching.length,
      truncated: matching.length > limit,
      elements: matching.slice(0, limit),
    };
  }

  if (operation === 'read-at') {
    const x = finiteNumber(input?.x, 0);
    const y = finiteNumber(input?.y, 0);
    const element = document.elementFromPoint(x, y) || document.body || document.documentElement;
    if (!(element instanceof Element)) return { ok: false, code: 'not-found' };
    const rect = element.getBoundingClientRect();
    const attributes = {};
    for (const attr of Array.from(element.attributes || [])) {
      if (sensitiveName.test(attr.name) || sensitiveValue.test(attr.value)) attributes[attr.name] = '[redacted]';
      else if (!(attr.name === 'value' && /input|textarea/i.test(element.tagName))) attributes[attr.name] = clipped(attr.value, 500);
    }
    return {
      ok: true,
      element: {
        selector: selectorFor(element),
        tagName: element.tagName.toLowerCase(),
        text: clipped(accessibleName(element), 1200),
        attributes,
        rect: roundedRect(rect),
        click: { x: Math.round(x), y: Math.round(y) },
        snippet: clipped(redactedOuterHtml(element), 2200),
      },
    };
  }

  if (operation === 'resolve' || operation === 'select-option') {
    const result = await resolveElement();
    if (!result.ok) return result;
    const element = result.element;

    if (operation === 'select-option') {
      if (!(element instanceof HTMLSelectElement)) {
        return { ok: false, code: 'not-select', tagName: element.tagName.toLowerCase() };
      }
      const selection = input?.selection || {};
      const kind = String(selection.kind || '');
      const options = Array.from(element.options);
      let option = null;
      if (kind === 'value') option = options.find((candidate) => candidate.value === String(selection.value ?? '')) || null;
      if (kind === 'label') option = options.find((candidate) => (candidate.label || candidate.text).trim() === String(selection.value ?? '').trim()) || null;
      if (kind === 'index') option = options[Math.trunc(Number(selection.value))] || null;
      if (!option) {
        return {
          ok: false,
          code: 'option-not-found',
          options: options.slice(0, 20).map((candidate, index) => ({ index, label: clipped(candidate.label || candidate.text, 120) })),
        };
      }
      if (element.multiple) option.selected = true;
      else element.selectedIndex = options.indexOf(option);
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        ok: true,
        point: result.point,
        element: result.description,
        selected: { index: options.indexOf(option), label: clipped(option.label || option.text, 120) },
      };
    }

    return {
      ok: true,
      point: result.point,
      element: result.description,
    };
  }

  if (operation === 'focus-editable-at') {
    const x = finiteNumber(input?.x, 0);
    const y = finiteNumber(input?.y, 0);
    const hit = document.elementFromPoint(x, y);
    const editable = editableFrom(hit);
    if (!editable) return { ok: false, code: 'not-editable', tagName: hit?.tagName?.toLowerCase?.() || 'element' };
    editable.focus({ preventScroll: true });
    return { ok: true, point: { x: Math.round(x), y: Math.round(y) }, element: describe(editable) };
  }

  if (operation === 'resolve-pair') {
    for (const definition of [input?.from, input?.to]) {
      if (!definition || definition.point) continue;
      const candidate = elementForDefinition(definition);
      if (!candidate.ok) return candidate;
      candidate.element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
    await nextFrame();
    await nextFrame();
    const from = pairEndpoint(input?.from, 'from');
    if (!from.ok) return from;
    const to = pairEndpoint(input?.to, 'to');
    if (!to.ok) return to;
    return { ok: true, from, to };
  }

  if (operation === 'wait-check') {
    let matched = false;
    if (typeof input?.selector === 'string' && input.selector) {
      const nodes = query(input.selector);
      if (!nodes.ok) return nodes;
      matched = nodes.elements.length > 0;
    } else if (typeof input?.text === 'string' && input.text) {
      matched = folded(document.body?.innerText || document.documentElement?.innerText || '').includes(folded(input.text));
    }
    return { ok: true, matched: input?.absent === true ? !matched : matched };
  }

  return { ok: false, code: 'unsupported-operation' };

  async function resolveElement() {
    let element = null;
    if (input?.point && typeof input.point === 'object') {
      element = document.elementFromPoint(
        finiteNumber(input.point.x, 0),
        finiteNumber(input.point.y, 0),
      );
    } else {
      const selector = String(input?.selector || '');
      const matchIndex = Math.max(0, Math.trunc(Number(input?.matchIndex) || 0));
      const nodes = query(selector);
      if (!nodes.ok) return nodes;
      element = nodes.elements[matchIndex];
    }
    if (!(element instanceof Element)) return { ok: false, code: 'not-found' };

    if (input?.editable === true) {
      const editable = editableFrom(element);
      if (!editable) return { ok: false, code: 'not-editable', tagName: element.tagName.toLowerCase() };
      element = editable;
    }

    let rect = element.getBoundingClientRect();
    if (rect.bottom <= viewportTop || rect.top >= viewportBottom || rect.right <= viewportLeft || rect.left >= viewportRight) {
      element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await nextFrame();
      await nextFrame();
      rect = element.getBoundingClientRect();
    }

    const left = Math.max(viewportLeft, Math.min(viewportRight, rect.left));
    const top = Math.max(viewportTop, Math.min(viewportBottom, rect.top));
    const right = Math.max(viewportLeft, Math.min(viewportRight, rect.right));
    const bottom = Math.max(viewportTop, Math.min(viewportBottom, rect.bottom));
    if (right - left < 1 || bottom - top < 1 || !isVisible(element)) {
      return { ok: false, code: 'not-visible', tagName: element.tagName.toLowerCase() };
    }

    const point = {
      x: Math.round(left + ((right - left) / 2)),
      y: Math.round(top + ((bottom - top) / 2)),
    };
    if (input?.checkOcclusion !== false) {
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit && hit !== element && !element.contains(hit)) {
        return {
          ok: false,
          code: 'occluded',
          occludedBy: { tagName: hit.tagName.toLowerCase(), role: roleFor(hit) },
        };
      }
    }
    if (input?.focus === true && element instanceof HTMLElement) element.focus({ preventScroll: true });
    return { ok: true, point, element, description: describe(element) };
  }

  function query(selector) {
    try {
      return { ok: true, elements: Array.from(document.querySelectorAll(selector)) };
    } catch {
      return { ok: false, code: 'invalid-selector' };
    }
  }

  function elementForDefinition(definition) {
    if (definition?.point && typeof definition.point === 'object') {
      const point = {
        x: finiteNumber(definition.point.x, 0),
        y: finiteNumber(definition.point.y, 0),
      };
      const element = document.elementFromPoint(point.x, point.y);
      return element instanceof Element ? { ok: true, element, point } : { ok: false, code: 'not-found' };
    }
    const selector = String(definition?.selector || '');
    const matchIndex = Math.max(0, Math.trunc(Number(definition?.matchIndex) || 0));
    const nodes = query(selector);
    if (!nodes.ok) return nodes;
    const element = nodes.elements[matchIndex];
    return element instanceof Element ? { ok: true, element } : { ok: false, code: 'not-found' };
  }

  function pairEndpoint(definition, endpoint) {
    const found = elementForDefinition(definition);
    if (!found.ok) return { ...found, endpoint };
    const element = found.element;
    const rect = element.getBoundingClientRect();
    const left = Math.max(viewportLeft, Math.min(viewportRight, rect.left));
    const top = Math.max(viewportTop, Math.min(viewportBottom, rect.top));
    const right = Math.max(viewportLeft, Math.min(viewportRight, rect.right));
    const bottom = Math.max(viewportTop, Math.min(viewportBottom, rect.bottom));
    if (right - left < 1 || bottom - top < 1 || !isVisible(element)) {
      return { ok: false, code: 'not-visible', endpoint, tagName: element.tagName.toLowerCase() };
    }
    const point = found.point || {
      x: Math.round(left + ((right - left) / 2)),
      y: Math.round(top + ((bottom - top) / 2)),
    };
    if (!found.point) {
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit && hit !== element && !element.contains(hit)) {
        return {
          ok: false,
          code: 'occluded',
          endpoint,
          occludedBy: { tagName: hit.tagName.toLowerCase(), role: roleFor(hit) },
        };
      }
    }
    return { ok: true, endpoint, point, element: describe(element) };
  }

  function describe(element) {
    const rect = element.getBoundingClientRect();
    const left = Math.max(viewportLeft, Math.min(viewportRight, rect.left));
    const top = Math.max(viewportTop, Math.min(viewportBottom, rect.top));
    const right = Math.max(viewportLeft, Math.min(viewportRight, rect.right));
    const bottom = Math.max(viewportTop, Math.min(viewportBottom, rect.bottom));
    const selector = selectorFor(element);
    let matchIndex = 0;
    try { matchIndex = Math.max(0, Array.from(document.querySelectorAll(selector)).indexOf(element)); } catch {}
    return {
      // Keep the private resolution selector long enough to be re-queried.
      // Callers shorten the public copy before returning it to the agent.
      selector: clipped(selector, 512),
      matchIndex,
      tagName: element.tagName.toLowerCase(),
      role: clipped(roleFor(element), 80),
      name: clipped(accessibleName(element), 200),
      // Callers that harvest links or read list content need more than the
      // accessible name: a virtualized feed exposes its items only as anchors
      // plus inner text, and re-inspecting one coordinate at a time cannot
      // enumerate them.
      href: absoluteHref(element),
      text: clipped(normalized(element.textContent), 600) || undefined,
      rect: roundedRect(rect),
      click: {
        x: Math.round(left + ((Math.max(0, right - left)) / 2)),
        y: Math.round(top + ((Math.max(0, bottom - top)) / 2)),
      },
      visible: isVisible(element),
      inViewport: right > left && bottom > top,
      enabled: !element.matches('[disabled], [aria-disabled="true"]'),
    };
  }

  // Anchors are reported with a resolved absolute URL so a caller can use the
  // value directly. Non-anchors inherit the nearest enclosing link, which is
  // how most list and card markup attaches a destination to a whole row.
  function absoluteHref(element) {
    const anchor = element.matches('a[href]') ? element : element.closest?.('a[href]');
    if (!anchor) return undefined;
    const raw = anchor.getAttribute('href');
    if (!raw) return undefined;
    try {
      return clipped(new URL(raw, document.baseURI).toString(), 512);
    } catch {
      return clipped(raw, 512);
    }
  }

  function accessibleName(element) {
    const ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel) return normalized(ariaLabel);
    const labelledBy = String(element.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
    if (labelledBy.length) {
      const label = labelledBy.map((id) => document.getElementById(id)?.textContent || '').join(' ');
      if (label.trim()) return normalized(label);
    }
    for (const attribute of ['alt', 'placeholder', 'title']) {
      const value = element.getAttribute(attribute);
      if (value) return normalized(value);
    }
    return normalized(element.innerText || element.textContent || '');
  }

  function roleFor(element) {
    const explicit = String(element.getAttribute('role') || '').trim().toLowerCase();
    if (explicit) return explicit;
    const tag = element.tagName.toLowerCase();
    if (tag === 'a' && element.hasAttribute('href')) return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'textarea' || element.isContentEditable) return 'textbox';
    if (tag === 'select') return element.multiple ? 'listbox' : 'combobox';
    if (tag !== 'input') return '';
    const type = String(element.getAttribute('type') || 'text').toLowerCase();
    if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'range') return 'slider';
    return 'textbox';
  }

  function selectorFor(element) {
    const id = element.getAttribute('id');
    if (id && id.length <= 120 && !sensitiveName.test(id) && !sensitiveValue.test(id)) return `#${cssEscape(id)}`;
    for (const attribute of ['data-testid', 'data-test', 'data-cy', 'name']) {
      const value = element.getAttribute(attribute);
      if (value && value.length <= 120 && !sensitiveName.test(attribute) && !sensitiveValue.test(value)) {
        return `${element.tagName.toLowerCase()}[${attribute}="${String(value).replace(/"/g, '\\"')}"]`;
      }
    }
    const parts = [];
    let node = element;
    while (node && node.nodeType === Node.ELEMENT_NODE && parts.length < 5) {
      let part = node.tagName.toLowerCase();
      const classes = Array.from(node.classList || [])
        .filter((name) => name && name.length <= 80 && !sensitiveValue.test(name))
        .slice(0, 2)
        .map((name) => `.${cssEscape(name)}`)
        .join('');
      part += classes;
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((candidate) => candidate.tagName === node.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function editableFrom(element) {
    if (!(element instanceof Element)) return null;
    if (element instanceof HTMLLabelElement && element.control instanceof HTMLElement) {
      const control = editableElement(element.control);
      if (control) return control;
    }
    const label = element.closest('label');
    if (label?.control instanceof HTMLElement) {
      const control = editableElement(label.control);
      if (control) return control;
    }
    return editableElement(element)
      || editableElement(element.querySelector?.(editableSelector()))
      || editableElement(element.closest(editableSelector()));
  }

  function editableSelector() {
    return 'input,textarea,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]';
  }

  function editableElement(element) {
    if (!(element instanceof HTMLElement)) return null;
    if (element.matches('[disabled], [aria-disabled="true"]')) return null;
    if (element instanceof HTMLInputElement) {
      const inert = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);
      return !inert.has(element.type) && !element.readOnly ? element : null;
    }
    if (element instanceof HTMLTextAreaElement) return !element.readOnly ? element : null;
    return element.isContentEditable ? element : null;
  }

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0
      && rect.height > 0
      && style.display !== 'none'
      && style.visibility !== 'hidden'
      && Number(style.opacity || 1) > 0;
  }

  function roundedRect(rect) {
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  }

  function redactedOuterHtml(element) {
    const clone = element.cloneNode(true);
    if (!(clone instanceof Element)) return '';
    for (const node of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
      for (const attr of Array.from(node.attributes || [])) {
        const inputValue = attr.name === 'value' && /input|textarea/i.test(node.tagName);
        if (inputValue) node.removeAttribute(attr.name);
        else if (sensitiveName.test(attr.name) || sensitiveValue.test(attr.value)) node.setAttribute(attr.name, '[redacted]');
      }
    }
    return String(clone.outerHTML || '').replace(new RegExp(sensitiveValue.source, 'gi'), '[redacted]');
  }

  function cssEscape(value) {
    return window.CSS?.escape ? window.CSS.escape(String(value)) : String(value).replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);
  }

  function clipped(value, max) {
    const text = String(value || '');
    return text.length > max ? `${text.slice(0, Math.max(0, max - 3))}...` : text;
  }

  function normalized(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function folded(value) {
    return normalized(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  function finiteNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function finitePositive(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : Math.max(0, Number(fallback) || 0);
  }

  function nextFrame() {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      requestAnimationFrame(finish);
      setTimeout(finish, 50);
    });
  }
}

module.exports = {
  DEFAULT_ELEMENT_QUERY_LIMIT,
  DEFAULT_WAIT_TIMEOUT_MS,
  MAX_ELEMENT_QUERY_LIMIT,
  MAX_WAIT_TIMEOUT_MS,
  clampFocusPoint,
  elementQueryLimit,
  elementRef,
  evaluateBrowserDomOperation,
  parseElementRef,
  waitTimeoutMs,
};
