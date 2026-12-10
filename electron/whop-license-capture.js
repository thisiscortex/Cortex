'use strict';

const PLANS = Object.freeze({
  cortex: {
    // The Software app only renders inside whop.com's own page (an iframe that
    // carries the member's auth). Opening software.apps.whop.com directly, as the
    // launcher redirect does, serves Whop's 404. The license is read from that frame.
    hostUrl: 'https://whop.com/cortex-b811/exp_UVtS1YqNEhUNTC/app/',
    openUrl: 'https://whop.com/cortex-b811/exp_UVtS1YqNEhUNTC/app/',
    captureUrl: 'https://software.apps.whop.com/exp_UVtS1YqNEhUNTC/app',
    productTerms: ['cortex'],
    // The experience lists every license the member holds, including the legacy
    // "Cortex Apps access" product whose keys the pass service rejects. A pass
    // restore reads only the rows of the pass it is recovering.
    passLabels: Object.freeze({
      access: Object.freeze(['cortex pass', 'builder pass']),
      builder: Object.freeze(['builder pass']),
    }),
  },
  w3i: {
    openUrl: 'https://whop.com/core/app/launch/?redirect=https%3A%2F%2Fsoftware.apps.whop.com%2Fexp_QWDizcyqJtn3pH%2Fapp',
    captureUrl: 'https://software.apps.whop.com/exp_QWDizcyqJtn3pH/app',
    productTerms: ['w3i', 'web3iintelligence', 'web3intelligence', 'web3 intelligence'],
  },
});

const RESOURCE_ID_RE = /^(?:biz|mber|mem|plan|prod|user|pay|ch)_[A-Za-z0-9_-]+$/i;
const LICENSE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

function capturePlan(productId) {
  return PLANS[String(productId || '').trim().toLowerCase()] || null;
}

function sameLocation(rawUrl, expectedUrl) {
  try {
    const url = new URL(String(rawUrl || ''));
    const expected = new URL(String(expectedUrl || ''));
    return url.protocol === 'https:'
      && url.origin === expected.origin
      && url.pathname.replace(/\/+$/, '') === expected.pathname.replace(/\/+$/, '');
  } catch {
    return false;
  }
}

/** The page the license is read on: the plan's host page, or its capture page when it has no host. */
function pageOriginAllowed(rawUrl, plan) {
  return sameLocation(rawUrl, plan?.captureUrl) || (plan?.hostUrl ? sameLocation(rawUrl, plan.hostUrl) : false);
}

/** The document that holds the license: Whop's frame inside the host page, else the page itself. */
function captureFrameAllowed(rawUrl, plan) {
  return sameLocation(rawUrl, plan?.captureUrl);
}

function normalizeCandidate(value) {
  const normalized = String(value || '').trim();
  if (!LICENSE_RE.test(normalized) || RESOURCE_ID_RE.test(normalized)) return '';
  if (!/[0-9_-]/.test(normalized)) return '';
  return normalized;
}

function normalizeCapturedCandidates(values) {
  const candidates = Array.isArray(values) ? values : [values];
  return [...new Set(candidates.map(normalizeCandidate).filter(Boolean))].slice(0, 16);
}

// Serialized into Whop's page. Inputs are fixed product terms and previously
// rejected candidates; callers cannot provide selectors or executable code.
function inspectWhopLicensePage(productTerms, rejectedValues, labelTerms) {
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const folded = (value) => clean(value).toLowerCase();
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const rejected = new Set(Array.isArray(rejectedValues) ? rejectedValues : []);
  const candidatePattern = /\b[A-Za-z0-9][A-Za-z0-9_-]{7,127}\b/g;
  const resourcePattern = /^(?:biz|mber|mem|plan|prod|user|pay|ch)_[A-Za-z0-9_-]+$/i;
  const candidates = [];
  const addCandidates = (value) => {
    for (const candidate of String(value || '').match(candidatePattern) || []) {
      if (resourcePattern.test(candidate) || !/[0-9_-]/.test(candidate) || rejected.has(candidate)) continue;
      if (!candidates.includes(candidate)) candidates.push(candidate);
    }
  };
  const productMatch = (value) => productTerms.some((term) => folded(value).includes(term));
  const pageText = clean(document.body?.innerText || document.body?.textContent || '');
  const productVisible = productMatch(pageText);

  const labels = Array.isArray(labelTerms) ? labelTerms : [];
  const directFields = Array.from(document.querySelectorAll(
    'input, textarea, code, pre, [data-testid*="license" i], [aria-label*="license" i], [title*="license" i]',
  )).filter(visible);
  for (const element of directFields) {
    const value = 'value' in element ? element.value : '';
    let region = element;
    for (let depth = 0; region && depth < 4; depth += 1, region = region.parentElement) {
      const surrounding = clean(region.innerText || region.textContent || '');
      if (/license(?:\s+key)?/i.test(surrounding) || /license/i.test(element.getAttribute?.('aria-label') || '')) {
        // The first ancestor that names a license is that license's own row.
        if (labels.length && !labels.some((label) => folded(surrounding).includes(label))) break;
        addCandidates(value);
        addCandidates(element.innerText || element.textContent || '');
        addCandidates(surrounding);
        break;
      }
    }
  }

  if (labels.length) {
    return candidates.length
      ? { status: 'captured', candidates: candidates.slice(0, 16) }
      : { status: 'waiting-for-license', actionAttempted: '', copyClicked: false, candidates: [] };
  }

  const licenseLabels = Array.from(document.querySelectorAll('label, dt, th, span, p, div'))
    .filter((element) => visible(element) && /(?:software\s+)?license(?:\s+key)?/i.test(clean(element.textContent || '')));
  for (const label of licenseLabels.slice(0, 40)) {
    let region = label;
    for (let depth = 0; region && depth < 3; depth += 1, region = region.parentElement) {
      addCandidates(region.innerText || region.textContent || '');
    }
  }

  if (productVisible && /license(?:\s+key)?/i.test(pageText)) addCandidates(pageText);
  if (candidates.length) return { status: 'captured', candidates: candidates.slice(0, 16) };

  const controls = Array.from(document.querySelectorAll('button, a[href], [role="button"]')).filter(visible);
  const pointFor = (element, status, actionAttempted, copyClicked = false) => {
    const rect = element.getBoundingClientRect();
    return {
      status,
      actionAttempted,
      copyClicked,
      candidates: [],
      pointerClick: {
        x: Math.round(rect.left + (rect.width / 2)),
        y: Math.round(rect.top + (rect.height / 2)),
      },
    };
  };

  if (productVisible) {
    const reveal = controls.find((element) => {
      const text = folded([
        element.innerText,
        element.textContent,
        element.getAttribute?.('aria-label'),
        element.getAttribute?.('title'),
      ].filter(Boolean).join(' '));
      const region = clean(element.parentElement?.innerText || element.parentElement?.textContent || '');
      return /^(?:copy|copy key|copy license|copy license key|reveal|show|show key|reveal key)$/.test(text)
        && /license|key/i.test(region);
    });
    if (reveal) {
      const text = folded(reveal.innerText || reveal.textContent || reveal.getAttribute?.('aria-label') || '');
      return pointFor(reveal, 'revealing-license', 'reveal-license', text.startsWith('copy'));
    }
  }

  const productElements = Array.from(document.querySelectorAll('article, li, [role="row"], a, button, div'))
    .filter((element) => visible(element) && productMatch(element.innerText || element.textContent || ''))
    .sort((a, b) => clean(a.textContent || '').length - clean(b.textContent || '').length);
  for (const productElement of productElements.slice(0, 20)) {
    let region = productElement;
    for (let depth = 0; region && depth < 5; depth += 1, region = region.parentElement) {
      const target = Array.from(region.querySelectorAll?.('button, a[href], [role="button"]') || [])
        .find((element) => visible(element) && /^(?:view|view details|manage|open|access|details)$/.test(folded(element.innerText || element.textContent || '')));
      if (target) return pointFor(target, 'opening-product', 'open-product');
    }
    if (productElement.matches?.('a[href], button, [role="button"]')) {
      return pointFor(productElement, 'opening-product', 'open-product');
    }
  }

  return {
    status: productVisible ? 'waiting-for-license' : 'waiting-for-product',
    actionAttempted: '',
    copyClicked: false,
    candidates: [],
  };
}

function captureExpression(productId, rejectedValues = [], pass) {
  const plan = capturePlan(productId);
  if (!plan) return '';
  const labels = plan.passLabels?.[pass] || [];
  return `(${inspectWhopLicensePage.toString()})(${JSON.stringify(plan.productTerms)}, ${JSON.stringify(normalizeCapturedCandidates(rejectedValues))}, ${JSON.stringify(labels)})`;
}

// Whop lists licenses in a scrolling panel and may render rows only as they
// come into view. Scroll every scrollable panel to its end so the next read
// sees them. Fixed script: no caller input reaches the page.
const REVEAL_MORE_EXPRESSION = `(() => {
  const scrollers = Array.from(document.querySelectorAll('*')).filter((element) => {
    const style = window.getComputedStyle(element);
    return /(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 40;
  });
  for (const element of scrollers) element.scrollTop = element.scrollHeight;
  (document.scrollingElement || document.body).scrollTop = 1e7;
  return scrollers.length;
})()`;

module.exports = {
  REVEAL_MORE_EXPRESSION,
  captureExpression,
  capturePlan,
  normalizeCandidate,
  normalizeCapturedCandidates,
  captureFrameAllowed,
  pageOriginAllowed,
};
