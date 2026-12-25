'use strict';

// Native-only Comp CRM OAuth onboarding. The renderer may select Google or
// Microsoft and the API port; it cannot provide a URL, selector, expression,
// output key, or executable code. Values remain transient browser/renderer
// state until the owner reviews the CRM form and explicitly saves it.

const PROVIDERS = Object.freeze({
  google: {
    openUrl: 'https://console.cloud.google.com/apis/credentials',
    origins: ['https://console.cloud.google.com'],
    callbackPath: '/api/auth/callback/google',
    resourceName: 'Cortex Comp AI CRM',
    autoCreateSummary: [
      'Create or use a Google Cloud project named Cortex Comp AI CRM',
      'Enable Gmail API and Google Calendar API',
      'Create a Web OAuth client with the Cortex callback URL',
    ],
    requiredFields: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    fields: {
      ALLOWED_SIGN_IN: 'email',
      GOOGLE_CLIENT_ID: 'google-client-id',
      GOOGLE_CLIENT_SECRET: 'google-client-secret',
    },
  },
  microsoft: {
    openUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
    origins: ['https://entra.microsoft.com', 'https://portal.azure.com'],
    callbackPath: '/api/auth/callback/microsoft',
    resourceName: 'Cortex Comp AI CRM',
    autoCreateSummary: [
      'Register a single-tenant Microsoft Entra app named Cortex Comp AI CRM',
      'Configure the Cortex Web callback URL',
      'Create one new six-month client secret without deleting existing secrets; CRM requests Mail.Read at sign-in',
    ],
    requiredFields: ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'],
    fields: {
      ALLOWED_SIGN_IN: 'email',
      MICROSOFT_CLIENT_ID: 'uuid',
      MICROSOFT_CLIENT_SECRET: 'microsoft-client-secret',
      MICROSOFT_TENANT_ID: 'microsoft-tenant',
    },
  },
});

function capturePlan(provider) {
  const plan = PROVIDERS[String(provider || '').trim().toLowerCase()];
  return plan ? {
    ...plan,
    origins: [...plan.origins],
    requiredFields: [...plan.requiredFields],
    autoCreateSummary: [...plan.autoCreateSummary],
    fields: { ...plan.fields },
  } : null;
}

function pageOriginAllowed(value, plan) {
  try {
    const url = new URL(value);
    return plan.origins.includes(url.origin) && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

function validCapturedValue(kind, value) {
  if (typeof value !== 'string') return '';
  const candidate = value.trim();
  if (!candidate || candidate.length > 4096) return '';
  if (kind === 'email') {
    return /^[^\s,@]+@[^\s,@]+\.[^\s,@]+$/.test(candidate) ? candidate.toLowerCase() : '';
  }
  if (kind === 'google-client-id') {
    return /^\d{6,}-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(candidate) ? candidate : '';
  }
  if (kind === 'google-client-secret') {
    return /^GOCSPX-[A-Za-z0-9_-]{8,}$/.test(candidate) ? candidate : '';
  }
  if (kind === 'uuid') {
    return /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(candidate)
      ? candidate.toLowerCase()
      : '';
  }
  if (kind === 'microsoft-tenant') {
    return /^(?:common|organizations|consumers|[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/i.test(candidate)
      ? candidate.toLowerCase()
      : '';
  }
  if (kind === 'microsoft-client-secret') {
    // Entra secret Values are opaque and may change format. Reject masks,
    // whitespace, UUID-shaped Secret IDs, and short UI labels while accepting
    // the one-time Value exactly as displayed.
    if (/[*\u2022]{3,}/.test(candidate) || /\s/.test(candidate) || candidate.length < 16) return '';
    if (/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(candidate)) return '';
    return candidate;
  }
  return '';
}

function sanitizeCapturedValues(value, plan) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const output = {};
  for (const [key, kind] of Object.entries(plan.fields)) {
    const candidate = validCapturedValue(kind, input[key]);
    if (candidate) output[key] = candidate;
  }
  return output;
}

function scanCrmOauthConsole(provider, actionAttempts, setup) {
  const attempted = new Set(Array.isArray(actionAttempts) ? actionAttempts : []);
  const options = setup && typeof setup === 'object' ? setup : {};
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const callbackUrl = clean(options.callbackUrl);
  const credentialsReady = options.credentialsReady === true;
  const knownValues = options.knownValues && typeof options.knownValues === 'object' ? options.knownValues : {};
  const personalGoogle = provider === 'google' && options.personalGoogle === true;
  // A saved client only counts while its project is the one being set up: once
  // that project is confirmed gone, or another one was picked or created, the
  // wizard makes a new client there instead of giving up on the mismatch.
  const usableClient = (client) => !attempted.has(`google-project-missing:${client.projectId}`)
    && ![...attempted].some((key) => /^google-(project-resolved|create-project):/.test(key)
      && key.slice(key.indexOf(':') + 1) !== client.projectId);
  const savedClient = personalGoogle && options.savedClient?.projectId && options.savedClient?.clientId
    && usableClient(options.savedClient) ? options.savedClient : null;
  const productName = personalGoogle ? 'Cortex Google Cloud' : 'Cortex Comp AI CRM';
  const clientName = personalGoogle ? 'Cortex Google Cloud MCP' : productName;
  const appNameForConsent = personalGoogle ? 'Cortex' : productName;
  const autoCreate = options.autoCreate === true;
  const currentUrl = new URL(window.location.href);
  const path = currentUrl.pathname || '/';
  const overlayId = personalGoogle ? 'cortex-google-account-helper' : 'cortex-comp-crm-oauth-helper';
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = element.ownerDocument?.defaultView?.getComputedStyle?.(element) || window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none'
      && style.visibility !== 'hidden' && Number(style.opacity || '1') > 0;
  };
  const documents = () => {
    const rows = [document];
    for (const frame of Array.from(document.querySelectorAll('iframe'))) {
      try {
        if (frame.contentDocument?.body) rows.push(frame.contentDocument);
      } catch {
        // Same-origin documents only. Cross-origin login/consent frames remain
        // outside the capture boundary.
      }
    }
    return rows;
  };
  const all = (selector) => documents().flatMap((owner) => Array.from(owner.querySelectorAll(selector)));
  const textPartsFor = (element) => [...new Set([
    element?.value,
    element?.innerText,
    element?.textContent,
    element?.getAttribute?.('aria-label'),
    element?.getAttribute?.('title'),
    element?.getAttribute?.('data-email'),
    element?.getAttribute?.('data-upn'),
  ].map(clean).filter(Boolean))];
  const textFor = (element) => textPartsFor(element).join(' ');
  const pageText = () => documents().map((owner) => String(owner.body?.innerText || '')).join('\n');
  const officialPageText = () => documents().map((owner) => {
    const body = owner.body;
    const nodeFilter = owner.defaultView?.NodeFilter;
    if (!body || !nodeFilter || typeof owner.createTreeWalker !== 'function') return '';
    const walker = owner.createTreeWalker(body, nodeFilter.SHOW_TEXT);
    const parts = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest?.(`#${overlayId}`)) continue;
      const value = clean(node.nodeValue);
      if (value) parts.push(value);
    }
    return parts.join('\n');
  }).join('\n');
  const contextFor = (element) => clean([
    element?.getAttribute?.('aria-label'),
    element?.getAttribute?.('placeholder'),
    element?.closest?.('label')?.innerText,
    element?.parentElement?.innerText,
    element?.parentElement?.parentElement?.innerText,
  ].filter(Boolean).join(' '));
  const actionElements = () => all('button, a, [role="button"], [role="link"], [role="option"], [role="menuitem"], [role="tab"], [role="radio"], [role="checkbox"], [role="combobox"], input[type="radio"], input[type="checkbox"], cfc-button, cfc-progress-button, cfc-option, cfc-select, mat-option, mat-radio-button, mat-checkbox').filter(visible);
  const matches = (pattern, value) => {
    pattern.lastIndex = 0;
    return pattern.test(value);
  };
  const actionByText = (pattern, context = null) => actionElements().find((element) => {
    const parts = textPartsFor(element);
    return parts.some((part) => matches(pattern, part))
      && (!context || matches(context, clean(element.parentElement?.innerText || parts.join(' '))));
  }) || null;
  const inputByContext = (patterns) => all('input, textarea').filter(visible).find((input) => {
    const context = contextFor(input);
    return patterns.some((pattern) => pattern.test(context));
  }) || null;
  const setInputValue = (input, value) => {
    if (!input || !value || clean(input.value) === value) return false;
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const pressEnter = (element) => {
    if (!element) return false;
    const ownerWindow = element.ownerDocument?.defaultView || window;
    const KeyboardEventClass = ownerWindow?.KeyboardEvent;
    if (!KeyboardEventClass) return false;
    for (const type of ['keydown', 'keyup']) {
      element.dispatchEvent?.(new KeyboardEventClass(type, {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      }));
    }
    return true;
  };
  const clickTargetFor = (element) => {
    if (!element) return null;
    const tagName = String(element.tagName || '').toLowerCase();
    if (tagName === 'mat-radio-button') {
      return element.querySelector?.('input[type="radio"], .mdc-radio, label') || element;
    }
    if (tagName === 'mat-checkbox') {
      return element.querySelector?.('input[type="checkbox"], .mdc-checkbox, label') || element;
    }
    if (tagName === 'cfc-select') {
      return element.querySelector?.('.cfc-select-trigger .cfc-select-value, .cfc-select-trigger, [role="combobox"]') || element;
    }
    if (element.matches?.('.cfc-select-trigger')) {
      return element.querySelector?.('.cfc-select-value') || element;
    }
    if (tagName === 'cfc-button' || tagName === 'cfc-progress-button') {
      return element.querySelector?.('button, [role="button"]') || element;
    }
    return element;
  };
  const clickNow = (element) => {
    if (!element || !visible(element)) return false;
    element.scrollIntoView?.({ block: 'center', inline: 'center' });
    const target = clickTargetFor(element);
    target?.focus?.();
    const ownerWindow = target?.ownerDocument?.defaultView || window;
    const MouseEventClass = ownerWindow?.MouseEvent;
    if (MouseEventClass) {
      for (const type of ['mousedown', 'mouseup']) {
        target?.dispatchEvent?.(new MouseEventClass(type, {
          bubbles: true,
          cancelable: true,
          view: ownerWindow,
          button: 0,
        }));
      }
    }
    target?.click?.();
    return true;
  };
  const navigateAfterReturn = (target) => window.setTimeout(() => window.location.assign(target), 0);
  const oneShotClick = (key, element, status, values = {}) => {
    if (!element || attempted.has(key)) return null;
    if (!clickNow(element)) return null;
    return { status, values, actionAttempted: key };
  };
  const retryableClick = (key, element, status, values = {}, maxAttempts = 3) => {
    const count = [...attempted].filter((attempt) => attempt.startsWith(`${key}:`)).length;
    if (!element || count >= maxAttempts) return null;
    if (!clickNow(element)) return null;
    return { status, values, actionAttempted: `${key}:${count + 1}` };
  };
  const oneShotNavigate = (key, target, status, values = {}) => {
    if (attempted.has(key)) return null;
    navigateAfterReturn(target);
    return { status, values, actionAttempted: key };
  };
  const retryableNavigate = (key, target, status, values = {}, maxAttempts = 3) => {
    const count = [...attempted].filter((attempt) => attempt.startsWith(`${key}:`)).length;
    if (count >= maxAttempts) return null;
    navigateAfterReturn(target);
    return { status, values, actionAttempted: `${key}:${count + 1}` };
  };
  const nearLabel = (labels, matcher) => {
    const folded = labels.map((label) => label.toLowerCase());
    const candidates = all('input, textarea, code, pre, [role="textbox"], [data-testid], dd').filter(visible);
    for (const candidate of candidates) {
      const context = contextFor(candidate).toLowerCase();
      if (!folded.some((label) => context.includes(label))) continue;
      const match = matcher(textFor(candidate));
      if (match) return match;
    }
    const lines = pageText().split(/\n+/).map(clean).filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) {
      if (!folded.some((label) => lines[index].toLowerCase().includes(label))) continue;
      for (let next = index; next < Math.min(lines.length, index + 8); next += 1) {
        const match = matcher(lines[next]);
        if (match) return match;
      }
    }
    return '';
  };
  const accountEmail = () => {
    // The console header's account button ("Google Account: Name (email)")
    // names exactly the signed-in user, even when other emails appear on the
    // page or several Google accounts share the browser session.
    const headerEmails = new Set(all('[aria-label^="Google Account" i]').filter(visible)
      .flatMap((element) => [...clean(element.getAttribute?.('aria-label')).matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)])
      .map((match) => match[0].toLowerCase()));
    if (headerEmails.size === 1) return [...headerEmails][0];
    const values = new Set();
    const accountElements = all([
      '[aria-label*="account" i]', '[aria-label*="profile" i]', '[data-email]',
      '[data-upn]', '[title*="@"]', 'button[aria-label*="@"]',
    ].join(',')).filter(visible);
    for (const element of accountElements) {
      for (const match of textFor(element).matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)) {
        values.add(match[0].toLowerCase());
      }
    }
    return values.size === 1 ? [...values][0] : '';
  };
  let overlay = document.getElementById(overlayId);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText = [
      'position:fixed', 'right:14px', 'top:14px', 'z-index:2147483647',
      'width:min(390px,calc(100vw - 28px))', 'box-sizing:border-box',
      'padding:12px 14px', 'border-radius:9px', 'background:#f7f7f4',
      'color:#202431', 'font:13px/1.4 Inter,Arial,sans-serif',
      'box-shadow:0 16px 44px rgba(0,0,0,.28)',
      'border:1px solid rgba(15,23,42,.1)', 'pointer-events:none',
    ].join(';');
    (document.documentElement || document.body)?.appendChild(overlay);
  }
  const show = (title, detail) => {
    if (!overlay) return;
    if (personalGoogle && title !== 'Google needs your confirmation') return;
    overlay.replaceChildren();
    const badge = document.createElement('div');
    badge.textContent = personalGoogle ? 'CORTEX' : 'CORTEX · COMP CRM';
    badge.style.cssText = 'font-size:10px;font-weight:800;letter-spacing:1.6px;color:#1a73e8;margin-bottom:7px';
    const heading = document.createElement('div');
    heading.textContent = title;
    heading.style.cssText = 'font-size:15px;font-weight:800;margin-bottom:5px';
    const body = document.createElement('div');
    body.textContent = detail;
    body.style.cssText = 'font-size:12px;color:#4b5565;white-space:pre-line';
    overlay.append(badge, heading, body);
  };
  const knownEmail = clean(knownValues.ALLOWED_SIGN_IN).match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)?.[0]?.toLowerCase() || '';
  const email = accountEmail() || knownEmail;
  if (provider === 'google') {
    const clientIdMatch = (value) => clean(value).match(/\b\d{6,}-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com\b/)?.[0] || '';
    const secretMatch = (value) => clean(value).match(/\bGOCSPX-[A-Za-z0-9_-]{8,}\b/)?.[0] || '';
    const pinnedKey = [...attempted].find((key) => key.startsWith('google-project-resolved:') || key.startsWith('google-create-project:')) || '';
    const expectedProject = pinnedKey.split(':')[1];
    const resolvedClientPath = [...attempted].find((key) => key.startsWith('google-open-existing-client:'))?.slice('google-open-existing-client:'.length);
    const createdClient = attempted.has('google-create-oauth-client');
    const canCapture = !personalGoogle || Boolean(expectedProject && currentUrl.searchParams.get('project') === expectedProject
      && ((resolvedClientPath && path === resolvedClientPath && /\bdesktop app\b|client id for desktop/i.test(pageText()))
        || (createdClient && /^\/auth\/clients(?:\/create)?\/?$/i.test(path)
          && /oauth client created/i.test(pageText()))));
    const clientId = (canCapture && (nearLabel(['client id', 'oauth client id'], clientIdMatch) || clientIdMatch(pageText()))) || clientIdMatch(knownValues.GOOGLE_CLIENT_ID);
    const secret = (canCapture && (nearLabel(['client secret', 'oauth client secret'], secretMatch) || secretMatch(pageText()))) || secretMatch(knownValues.GOOGLE_CLIENT_SECRET);
    const values = {
      ...(email ? { ALLOWED_SIGN_IN: email } : {}),
      ...(clientId ? { GOOGLE_CLIENT_ID: clientId } : {}),
      ...(secret ? { GOOGLE_CLIENT_SECRET: secret } : {}),
    };
    if (clientId && secret && !autoCreate) {
      show('Google credentials captured', 'Return to Cortex, review the captured Client ID, Client Secret, and sign-in allow-list, then save.');
      return { status: 'completed', values };
    }
    if (autoCreate) {
      const projectIdMatch = (value) => clean(value).match(personalGoogle
        ? /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
        : /\bcortex-comp-ai-crm(?:-[a-z0-9]+)*\b/i)?.[0]?.toLowerCase() || '';
      const resolvedProjectKey = [...attempted].find((key) => key.startsWith('google-project-resolved:')) || '';
      const resolvedProject = projectIdMatch(resolvedProjectKey.slice('google-project-resolved:'.length));
      const createdProjectKey = [...attempted].find((key) => key.startsWith('google-create-project:')) || '';
      const createdProject = projectIdMatch(createdProjectKey.slice('google-create-project:'.length));
      const selectedProjectCandidate = projectIdMatch(currentUrl.searchParams.get('project'));
      const exactProjectNameRendered = documents().some((owner) => {
        const titleSegments = String(owner.title || '').split(/\s+[\u2013\u2014-]\s+/).map(clean);
        const projectLabels = Array.from(owner.querySelectorAll?.([
          '[aria-label*="project" i]',
          '[data-project-name]',
          'cfc-project-picker',
          'cfc-resource-selector',
        ].join(',')) || []).flatMap((element) => textPartsFor(element));
        return [...titleSegments, ...projectLabels]
          .some((label) => label.toLowerCase() === productName.toLowerCase());
      });
      const selectedNamedProject = selectedProjectCandidate
        && exactProjectNameRendered
        ? selectedProjectCandidate
        : '';
      const project = resolvedProject || createdProject || selectedNamedProject;
      const projectCreatePage = /\/projectcreate\/?$/i.test(path);
      const projectListPage = /\/cloud-resource-manager\/?$/i.test(path);
      const authClientCreatePage = /\/auth\/clients\/create(?:\/|$)/i.test(path);
      const authClientDetailsPage = /\/auth\/clients\/(?!create(?:\/|$))[^/?#]+|\/apis\/credentials\/oauthclient\/[^/?#]+/i.test(path);
      const authClientsListPage = /^\/auth\/clients\/?$/i.test(path);
      const authAudiencePage = /^\/auth\/audience\/?$/i.test(path);
      const credentialsPage = /^\/apis\/credentials\/?$/i.test(path) || authClientsListPage;
      const serviceName = path.match(/\/apis\/library\/([^/?#]+)/i)?.[1] || '';
      const language = personalGoogle ? '&hl=en' : '';
      const projectUrl = (targetPath) => `https://console.cloud.google.com${targetPath}?project=${encodeURIComponent(project)}${language}`;

      if (personalGoogle && /google cloud platform terms of service|google cloud terms of service|agree to the google cloud/i.test(pageText())
        && all('[role="dialog"], mat-dialog-container, cfc-dialog').some((dialog) => visible(dialog) && /terms of service/i.test(textFor(dialog)))) {
        show('Google needs your confirmation', 'Review and accept the Google terms to continue.');
        return { status: 'google-account-needs-terms', values };
      }

      if (selectedNamedProject && !resolvedProject && !createdProject) {
        show('CRM Google project verified', 'Cortex matched the fixed-prefix Project ID and exact rendered project name. It is pinning that identity before any further navigation.');
        return { status: 'google-project-ready', values, actionAttempted: `google-project-resolved:${selectedNamedProject}` };
      }

      // Personal Google: never depend on the project list or its filter. Google
      // changes that page often and it may render no filter at all (empty
      // account, new filter bar, localized labels). Instead check the one
      // project this device knows (saved client, or one created earlier in
      // this run) by opening it directly; otherwise go straight to creation.
      if (!project && personalGoogle) {
        // The saved client's project first, then one left over from an earlier
        // attempt. Its ID is what identifies it: the project may be one the
        // user picked, with any name.
        const knownProject = [savedClient?.projectId, options.knownProjectId].map(projectIdMatch)
          .find((id) => id && !attempted.has(`google-project-missing:${id}`));
        if (knownProject) {
          const onKnownDashboard = /^\/(home\/dashboard|welcome)\/?$/i.test(path) && currentUrl.searchParams.get('project') === knownProject;
          if (!onKnownDashboard) {
            show('Checking your Google connection', 'Cortex is opening the project it created for you before.');
            const opened = oneShotNavigate(`google-check-project:${knownProject}`, `https://console.cloud.google.com/home/dashboard?project=${encodeURIComponent(knownProject)}&hl=en`, 'opening-known-google-project', values);
            return opened || { status: 'waiting-for-known-google-project', values };
          }
          const denied = /you (?:don't|do not) have (?:permission|access)|need additional access|project (?:was )?not found|(?:does not|doesn't) exist|has been (?:deleted|shut down)|pending deletion/i.test(officialPageText());
          if (denied) return { status: 'known-google-project-missing', values, actionAttempted: `google-project-missing:${knownProject}` };
          const settleScans = [...attempted].filter((key) => key.startsWith('google-project-check-settle:')).length;
          if (settleScans < 10) {
            return { status: 'checking-known-google-project', values, actionAttempted: `google-project-check-settle:${settleScans + 1}` };
          }
          return { status: 'google-project-ready', values, actionAttempted: `google-project-resolved:${knownProject}` };
        }
        // An account at its project quota cannot create one. Google shows an
        // "Increase Project Limit" page instead of the form, so read the
        // account's existing projects and let the user pick one; the host
        // pins the choice as google-project-resolved:<id> and setup continues
        // on that project. Nothing is created or changed until they choose.
        const projectLimitReached = projectCreatePage
          && /reached your project limit|increase project limit/i.test(officialPageText() || pageText());
        if (projectLimitReached || attempted.has('google-project-limit')) {
          if (!projectListPage) {
            show('Your Google account has no room for a new project', 'Cortex is opening your existing projects so you can choose one.');
            return oneShotNavigate('google-project-limit', 'https://console.cloud.google.com/cloud-resource-manager?hl=en', 'opening-google-project-list-for-choice', values)
              || { status: 'waiting-for-google-project-list', values };
          }
          const collapsed = all('tr button[aria-expanded="false"], [role="row"] button[aria-expanded="false"]').filter(visible);
          if (collapsed.length && !attempted.has('google-expand-project-tree')) {
            collapsed.slice(0, 10).forEach((button) => clickNow(button));
            return { status: 'expanding-google-project-list', values, actionAttempted: 'google-expand-project-tree' };
          }
          // Header and data rows are read with the same cell selector: the live
          // table's leading checkbox cell is a <td> even in the header row, so
          // counting only <th> shifts every column by one (Name read as ID).
          const CELLS = 'th, td, [role="columnheader"], [role="cell"], [role="gridcell"]';
          const rows = all('tr, [role="row"]').filter(visible);
          const headerRow = rows.find((row) => row.querySelectorAll?.('th, [role="columnheader"]').length) || null;
          const headers = Array.from(headerRow?.querySelectorAll?.(CELLS) || []).map((cell) => clean(cell.innerText || cell.textContent).toLowerCase());
          const nameColumn = headers.indexOf('name');
          const idColumn = headers.indexOf('id');
          const statusColumn = headers.indexOf('status');
          // Until the table renders its header there is nothing to read; the
          // host's stall limit ends a list that never appears.
          if (nameColumn < 0 || idColumn < 0) return { status: 'waiting-for-google-project-list', values };
          const choices = new Map();
          for (const row of rows) {
            if (row === headerRow) continue;
            const cells = Array.from(row.querySelectorAll?.(CELLS) || []);
            const cellText = (index) => (index >= 0 && cells[index] ? clean(cells[index].innerText || cells[index].textContent) : '');
            const id = projectIdMatch(cellText(idColumn));
            if (!id || /delet|shut ?down/i.test(cellText(statusColumn))) continue;
            const name = cellText(nameColumn).replace(/[^\p{L}\p{N} ._()'-]/gu, '').slice(0, 80);
            if (!choices.has(id) && choices.size < 50) choices.set(id, name || id);
          }
          const settled = [...attempted].filter((key) => key.startsWith('google-project-choice-settle:')).length;
          if (settled < 3) {
            return { status: 'reading-google-project-list', values, actionAttempted: `google-project-choice-settle:${settled + 1}` };
          }
          if (!choices.size) return { status: 'google-project-limit-no-projects', values };
          const sameName = personalGoogle && [...choices].find(([, name]) => name.toLowerCase() === productName.toLowerCase())?.[0];
          if (sameName) {
            return oneShotNavigate(`google-project-resolved:${sameName}`, `https://console.cloud.google.com/apis/credentials?project=${encodeURIComponent(sameName)}${language}`, 'opening-existing-google-project', values)
              || { status: 'waiting-for-existing-google-project', values };
          }
          show('Choose a Google project in Cortex', 'Return to Cortex and pick the project to use.');
          return { status: 'google-project-choice-required', values, projects: [...choices].map(([id, name]) => ({ id, name })) };
        }
        if (!projectCreatePage) {
          show('Preparing your Google connection', 'Cortex is creating a private Google project for this device.');
          return oneShotNavigate('google-open-project-create', 'https://console.cloud.google.com/projectcreate?hl=en', 'opening-google-project-create', values)
            || { status: 'waiting-for-google-project-create', values };
        }
      }

      if (!project) {
        // Google can carry the last selected project into projectcreate's URL;
        // on that page it is not a project choice.
        if (selectedProjectCandidate && !(personalGoogle && projectCreatePage)) {
          show('Verifying the CRM Google project', 'The fixed-prefix Project ID is present. Cortex is waiting for the official page to render the exact project name before continuing.');
          return { status: 'waiting-for-google-project-identity', values };
        }
        if (!projectCreatePage && !projectListPage) {
          show('Finding the CRM Google project', 'Cortex first checks for one exact project named Cortex Comp AI CRM so a restarted wizard cannot create a duplicate.');
          return oneShotNavigate('google-open-project-list', 'https://console.cloud.google.com/cloud-resource-manager' + (personalGoogle ? '?hl=en' : ''), 'opening-google-project-list', values)
            || { status: 'waiting-for-google-project-list', values };
        }
        if (projectListPage) {
          const noOrganization = personalGoogle && actionElements().find((element) =>
            clean(element.getAttribute?.('aria-expanded')) === 'false' && textPartsFor(element).some(part => /^no organization$/i.test(part)));
          if (noOrganization && !attempted.has('google-expand-personal-projects')) {
            return oneShotClick('google-expand-personal-projects', noOrganization, 'opening-google-personal-projects', values)
              || { status: 'checking-google-project-list', values };
          }
          const projectFilter = all('input').filter(visible).find((input) => /filter|search projects/i.test(clean([
            input.getAttribute?.('aria-label'),
            input.getAttribute?.('placeholder'),
            contextFor(input),
          ].filter(Boolean).join(' '))));
          const filterReady = clean(projectFilter?.value).toLowerCase() === productName.toLowerCase();
          if (projectFilter && !filterReady) {
            setInputValue(projectFilter, productName);
            show('Checking for an existing CRM project', `Cortex is filtering the official project list for the exact name: ${productName}`);
            return { status: 'filtering-google-project-list', values, actionAttempted: 'google-filter-project-list' };
          }
          if (!projectFilter) {
            show('Waiting for the Google project filter', 'Cortex will not create another project until the official list can be searched for the exact CRM project name.');
            return { status: 'waiting-for-google-project-filter', values };
          }
          const matchingRows = all('tr, [role="row"], mat-row, cfc-table-row, [data-project-id]').filter(visible).filter((row) => {
            const fields = [
              row.getAttribute?.('data-project-name'),
              ...Array.from(row.querySelectorAll?.('th, td, [role="cell"], [role="gridcell"]') || [])
                .flatMap((cell) => [cell.innerText, cell.textContent, cell.getAttribute?.('aria-label')]),
              ...String(row.innerText || row.textContent || '').split(/\n+/),
            ].map(clean).filter(Boolean);
            return fields.some((field) => field.toLowerCase() === productName.toLowerCase());
          });
          const projects = new Set();
          for (const row of matchingRows) {
            const rowProject = personalGoogle
              ? projectIdMatch(row.getAttribute?.('data-project-id'))
                || projectIdMatch(Array.from(row.querySelectorAll?.('td, [role="cell"], [role="gridcell"]') || [])
                  .find((cell) => /project\s*id/i.test(cell.getAttribute?.('data-label') || cell.getAttribute?.('aria-label') || cell.getAttribute?.('headers') || ''))?.textContent)
              : projectIdMatch(row.innerText || row.textContent);
            if (rowProject) projects.add(rowProject);
            for (const link of Array.from(row.querySelectorAll?.('a[href]') || [])) {
              try {
                const target = new URL(link.href, window.location.href);
                const candidate = projectIdMatch(target.searchParams.get('project'));
                if (target.origin === window.location.origin && candidate) projects.add(candidate);
              } catch {}
            }
          }
          // Personal setup takes the first of several same-named projects.
          if (projects.size === 1 || (personalGoogle && projects.size > 1)) {
            const existingProject = [...projects][0];
            show('Existing CRM Google project found', 'Cortex found a matching project and will reuse it instead of creating a duplicate.');
            return oneShotNavigate(`google-project-resolved:${existingProject}`, `https://console.cloud.google.com/apis/credentials?project=${encodeURIComponent(existingProject)}${language}`, 'opening-existing-google-project', values)
              || { status: 'waiting-for-existing-google-project', values };
          }
          if (matchingRows.length > 0) {
            show('Choose the intended Google project', 'A matching project exists but Google did not expose one unambiguous project ID. Select the correct row once; Cortex will reuse your explicit choice instead of creating a duplicate.');
            return { status: 'waiting-for-google-project-choice', values };
          }
          const settledScans = [...attempted].filter((key) => key.startsWith('google-project-list-settle:')).length;
          if (settledScans < 8) {
            show('Checking for an existing CRM project', 'The exact-name filter is active. Cortex is waiting for the official list to settle before it may create anything.');
            return { status: 'checking-google-project-list', values, actionAttempted: `google-project-list-settle:${settledScans + 1}` };
          }
          if (personalGoogle && savedClient) return { status: 'waiting-for-google-project-choice', values };
          if (personalGoogle && !/no (?:projects|results)(?: found)?|0 (?:projects|results)/i.test(officialPageText())) {
            return { status: 'checking-google-project-list', values };
          }
          show('No CRM Google project found', 'Cortex is opening project creation with the fixed name.');
          return oneShotNavigate('google-open-project-create', 'https://console.cloud.google.com/projectcreate' + (personalGoogle ? '?hl=en' : ''), 'opening-google-project-create', values)
            || { status: 'waiting-for-google-project-create', values };
        }
        const projectName = inputByContext([/project name/i, /^name$/i]);
        if (projectName) setInputValue(projectName, productName);
        const projectIdInput = inputByContext([/project id/i]);
        // Google no longer always derives the ID from the name: it can propose
        // a random one ("daring-tracer-515210-n2"). For personal setup, pin
        // whatever ID the official form shows after "Project ID:".
        const shownProjectId = personalGoogle
          ? projectIdMatch(officialPageText().match(/project id:?\s*([a-z][a-z0-9-]{4,28}[a-z0-9])\b/i)?.[1])
          : '';
        const projectId = projectIdMatch(projectIdInput?.value)
          || shownProjectId
          || nearLabel(['project id'], personalGoogle ? (value) => clean(value).match(/\bcortex-google-cloud(?:-[a-z0-9]+)*\b/i)?.[0] || '' : projectIdMatch);
        const parentPicker = inputByContext([/organization/i, /location/i, /parent resource/i]);
        const parentContext = clean(parentPicker?.value || parentPicker?.parentElement?.innerText || '');
        if (parentPicker && !parentContext && !/no organization/i.test(pageText())) {
          show('Choose where the Google project belongs', 'Your account requires an organization or folder choice. Select the correct owner once; Cortex will continue without guessing company policy.');
          return { status: 'waiting-for-google-project-parent', values };
        }
        const createProject = actionByText(/^create$|^create project$/i);
        if (projectName && clean(projectName.value) === productName && projectId && createProject && !createProject.disabled) {
          show('Creating the CRM Google project', 'Cortex filled the fixed project name and is submitting it once.');
          return oneShotClick(`google-create-project:${projectId}`, createProject, 'creating-google-project', values)
            || { status: 'waiting-for-google-project', values };
        }
        show('Ready to create the Google project', `Project name: ${productName}\nCortex will submit only after Google exposes the exact Project ID it can pin. If Google requires an organization or billing policy choice, complete that choice and Cortex will continue.`);
        return { status: 'waiting-for-google-project-form', values };
      }

      // This scanner may run against a project explicitly opened by the human
      // during sign-in. Never change it unless it is the pinned exact match.
      if (personalGoogle && currentUrl.searchParams.get('project') !== project) {
        return retryableNavigate('google-repin-project', projectUrl('/auth/overview'), 'opening-existing-google-project', values, 8)
          || { status: 'waiting-for-google-project-identity', values };
      }
      const apiSteps = personalGoogle ? [
        { service: 'gmail.googleapis.com', label: 'Gmail API', key: 'google-gmail-api' },
        { service: 'drive.googleapis.com', label: 'Drive API', key: 'google-drive-api' },
        { service: 'sheets.googleapis.com', label: 'Sheets API', key: 'google-sheets-api' },
        { service: 'docs.googleapis.com', label: 'Docs API', key: 'google-docs-api' },
        { service: 'calendar-json.googleapis.com', label: 'Google Calendar API', key: 'google-calendar-api' },
      ] : [
        { service: 'gmail.googleapis.com', label: 'Gmail API', key: 'google-gmail-api' },
        { service: 'calendar-json.googleapis.com', label: 'Google Calendar API', key: 'google-calendar-api' },
      ];
      // After "Enable", Google leaves the library page for the API's own
      // overview (/apis/api/<service>/metrics), which exists only once the API
      // is on. Count it as enabled; the library check alone waited forever.
      const apiOverviewService = path.match(/\/apis\/api\/([^/?#]+)/i)?.[1] || '';
      for (const api of apiSteps) {
        if (attempted.has(`${api.key}-ready`)) continue;
        if (personalGoogle && apiOverviewService === api.service
          && currentUrl.searchParams.get('project') === project) {
          show(`${api.label} is ready`, 'Cortex verified the API and is continuing to the next fixed step.');
          return { status: `${api.key}-ready`, values, actionAttempted: `${api.key}-ready` };
        }
        if (personalGoogle && serviceName !== api.service && attempted.has(`${api.key}-open`)) {
          return retryableNavigate(`${api.key}-reopen`, projectUrl(`/apis/library/${api.service}`), `opening-${api.key}`, values, 3)
            || { status: `waiting-for-${api.key}`, values };
        }
        if (serviceName !== api.service) {
          show(`Enabling ${api.label}`, `Cortex is opening the official ${api.label} page for project ${project}.`);
          return oneShotNavigate(`${api.key}-open`, projectUrl(`/apis/library/${api.service}`), `opening-${api.key}`, values)
            || { status: `waiting-for-${api.key}`, values };
        }
        const enable = actionByText(/^enable$|^enable api$/i);
        if (enable && !enable.disabled) {
          show(`Enabling ${api.label}`, `Cortex is enabling only ${api.label} for this project.`);
          return oneShotClick(`${api.key}-enable`, enable, `enabling-${api.key}`, values)
            || { status: `waiting-for-${api.key}`, values };
        }
        const enabled = personalGoogle ? Boolean(actionByText(/^disable$|^disable api$/i) || actionByText(/^manage$/i)
          || /\bapi enabled\b/i.test(officialPageText())) : /\b(disable|manage)\b/i.test(pageText()) || /api enabled/i.test(pageText());
        if (enabled) {
          show(`${api.label} is ready`, 'Cortex verified the API and is continuing to the next fixed step.');
          return { status: `${api.key}-ready`, values, actionAttempted: `${api.key}-ready` };
        }
        show(`Waiting for ${api.label}`, 'Google is still loading or an organization policy requires attention. Cortex will continue as soon as the API shows as enabled.');
        return { status: `waiting-for-${api.key}`, values };
      }

      if (personalGoogle && !attempted.has('google-open-overview')) {
        return oneShotNavigate('google-open-overview', projectUrl('/auth/overview'), 'opening-google-consent-setup', values)
          || { status: 'waiting-for-google-consent-setup', values };
      }

      const configureConsent = actionByText(/^configure consent screen$/i);
      if (configureConsent) {
        show('Opening Google consent setup', 'OAuth clients require one project-level consent configuration. Cortex is opening the official setup wizard.');
        return oneShotClick('google-open-consent-setup', configureConsent, 'opening-google-consent-setup', values)
          || { status: 'waiting-for-google-consent-setup', values };
      }
      const getStarted = actionByText(/^get started$/i);
      if (getStarted) {
        show('Starting Google consent setup', 'Cortex is starting the fixed CRM consent configuration.');
        return oneShotClick('google-start-consent-setup', getStarted, 'starting-google-consent-setup', values)
          || { status: 'waiting-for-google-consent-setup', values };
      }

      const consentSetupPage = /\/auth\/overview\/create(?:\/|$)/i.test(path);
      if (consentSetupPage) {
        const next = () => actionByText(/^next$|^save and continue$/i);
        if (!attempted.has('google-consent-app-next')) {
          const appName = inputByContext([/app name/i, /application name/i]);
          if (appName) setInputValue(appName, appNameForConsent);
          const supportPickerCandidate = actionElements().find((element) => {
            const tagName = String(element.tagName || '').toLowerCase();
            const role = clean(element.getAttribute?.('role')).toLowerCase();
            const isPickerControl = role === 'combobox' || tagName === 'cfc-select' || Boolean(element.closest?.('cfc-select, [role="combobox"]'));
            return tagName !== 'a' && isPickerControl
              && /user support email/i.test(clean(`${textFor(element)} ${contextFor(element)}`));
          });
          const supportPicker = supportPickerCandidate?.matches?.('cfc-select, [role="combobox"]')
            ? supportPickerCandidate
            : supportPickerCandidate?.closest?.('cfc-select, [role="combobox"]');
          const supportPickerTrigger = supportPicker?.querySelector?.('.cfc-select-trigger, [role="combobox"]') || supportPicker;
          // When the account email cannot be read from the page header, the
          // only option Google offers is the signed-in account (live run,
          // 19/11/2026): a picker that now shows an email is ready.
          const supportEmailReady = Boolean(supportPicker) && (email
            ? textFor(supportPicker).toLowerCase().includes(email)
            : personalGoogle && /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/.test(textFor(supportPicker)));
          if (supportEmailReady && !email) {
            const pickedEmail = textFor(supportPicker).match(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/)?.[0]?.toLowerCase();
            if (pickedEmail) values.ALLOWED_SIGN_IN = pickedEmail;
          }
          if (!supportEmailReady) {
            const emailChoices = actionElements().filter((element) => textPartsFor(element).some((part) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part)));
            // A click that did not take falls through to the next way of
            // picking, never to a wait that can only end in a stall.
            if (email && emailChoices.length > 0) {
              const exactEmail = emailChoices.find((element) => textPartsFor(element).some((part) => part.toLowerCase() === email));
              if (exactEmail) {
                show('Selecting the Google support email', `Cortex is selecting the signed-in account: ${email}`);
                const picked = oneShotClick(`google-select-support-email:${email}`, exactEmail, 'selecting-google-support-email', values);
                if (picked) return picked;
              }
            }
            if (emailChoices.length === 1) {
              show('Selecting the Google support email', 'Cortex found one unambiguous account email in the official selector.');
              const picked = oneShotClick('google-select-only-support-email', emailChoices[0], 'selecting-google-support-email', values);
              if (picked) return picked;
            }
            // Google's current select renders its options in an overlay as
            // plain elements without an option role (live run, 19/11/2026), so
            // actionElements() misses them. Read the email out of each row of
            // the open overlay/listbox (a row may show a name beside it) and
            // click the innermost one.
            if (personalGoogle) {
              const overlayRows = all('.cdk-overlay-container *, [role="listbox"] *, [role="menu"] *, [role="option"], mat-option, cfc-option').filter(visible)
                .map((element) => {
                  const found = clean(element.innerText || element.textContent).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
                  return { element, emails: [...new Set(found.map((value) => value.toLowerCase()))], length: clean(element.innerText || element.textContent).length };
                })
                .filter((row) => row.emails.length === 1)
                .sort((left, right) => left.length - right.length);
              const overlayEmails = [...new Set(overlayRows.map((row) => row.emails[0]))];
              // Several can be offered (a Workspace user also gets the Google
              // Groups they manage). Take Google's default: the first listed,
              // which is the signed-in account.
              const listed = all('.cdk-overlay-container, [role="listbox"], [role="menu"]').filter(visible)
                .map((element) => String(element.innerText || element.textContent || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi))
                .find(Boolean)?.[0]?.toLowerCase();
              const target = overlayEmails.includes(email) ? email
                : overlayEmails.includes(listed) ? listed : overlayEmails[0] || '';
              const row = overlayRows.find((entry) => entry.emails[0] === target)?.element;
              if (row) {
                const clickable = row.closest?.('[role="option"], mat-option, cfc-option, li, [tabindex]') || row;
                show('Selecting the Google support email', `Cortex is selecting the signed-in account: ${target}`);
                const picked = retryableClick(`google-select-support-email-row:${target}`, clickable, 'selecting-google-support-email', values);
                // Google offers only the console's signed-in account here, so it
                // is the account email later steps (contact, consent) must use.
                if (picked && !email) values.ALLOWED_SIGN_IN = target;
                if (picked) return picked;
              }
            }
            if (supportPickerTrigger) {
              show('Opening the Google support email selector', 'Cortex will select the signed-in account when Google exposes one unambiguous option.');
              if (personalGoogle) {
                // Clicking again closes a list that is still loading: give each
                // click a few scans, and never click a picker that is open.
                const opens = [...attempted].filter((key) => key.startsWith('google-open-support-email:')).length;
                const waits = [...attempted].filter((key) => key.startsWith('google-support-email-wait:')).length;
                const expanded = [supportPicker, supportPickerTrigger]
                  .some((element) => clean(element?.getAttribute?.('aria-expanded')) === 'true');
                if (waits < opens * 4 || (expanded && waits < 12)) {
                  return { status: 'loading-google-support-email', values, actionAttempted: `google-support-email-wait:${waits + 1}` };
                }
              }
              return retryableClick('google-open-support-email', supportPickerTrigger, 'opening-google-support-email', values)
                || { status: 'waiting-for-google-support-email', values };
            }
            show('Choose the support email', 'Google exposed more than one possible support email without identifying the signed-in account. Choose the intended email once; Cortex will continue automatically.');
            return { status: 'waiting-for-google-support-email-choice', values };
          }
          const appNext = next();
          if (appName && clean(appName.value) === appNameForConsent && appNext && !appNext.disabled) {
            show('Saving Google app information', 'The fixed CRM name and signed-in support email are ready.');
            return oneShotClick('google-consent-app-next', appNext, 'saving-google-consent-app', values)
              || { status: 'waiting-for-google-consent-app', values };
          }
          return { status: 'waiting-for-google-consent-app', values };
        }

        if (!attempted.has('google-consent-audience-next')) {
          const enabledAudience = (label) => actionElements().find((element) => {
            const tagName = String(element.tagName || '').toLowerCase();
            const role = clean(element.getAttribute?.('role')).toLowerCase();
            const type = clean(element.getAttribute?.('type')).toLowerCase();
            const disabled = element.disabled === true
              || clean(element.getAttribute?.('aria-disabled')).toLowerCase() === 'true'
              || Boolean(element.closest?.('[aria-disabled="true"], .mdc-radio--disabled, .mat-mdc-radio-disabled'));
            const audienceText = clean(`${textFor(element)} ${element.getAttribute?.('value') || ''}`);
            return !disabled && (role === 'radio' || type === 'radio' || tagName === 'mat-radio-button')
              && new RegExp(`\\b${label}\\b`, 'i').test(audienceText);
          });
          const internal = enabledAudience('internal');
          const external = enabledAudience('external');
          const selectedAudience = internal ? 'internal' : external ? 'external' : '';
          const audienceControl = internal || external;
          const audienceKey = selectedAudience ? `google-consent-${selectedAudience}` : '';
          const audienceNext = next();
          const audienceSelected = Boolean(all('input[type="radio"]:checked').find((input) => /^(?:internal|external)$/i.test(clean(input.value))))
            || Boolean(all('mat-radio-button.mat-mdc-radio-checked, mat-radio-button.mat-radio-checked').find((radio) => /\b(?:internal|external)\b/i.test(textFor(radio))));
          if (audienceSelected && audienceNext && !audienceNext.disabled) {
            return oneShotClick('google-consent-audience-next', audienceNext, 'saving-google-consent-audience', values)
              || { status: 'waiting-for-google-consent-audience', values };
          }
          if (audienceKey && audienceControl) {
            show(
              selectedAudience === 'internal' ? 'Selecting Internal access' : 'Selecting External testing',
              selectedAudience === 'internal'
                ? 'This CRM OAuth client will be restricted to users in your Google Workspace organization.'
                : 'Internal is unavailable for this project, so Cortex is using Google testing mode for the signed-in account.',
            );
            return retryableClick(audienceKey, audienceControl, 'selecting-google-consent-audience', values)
              || { status: 'waiting-for-google-consent-audience', values };
          }
          if (!audienceControl) {
            show('No Google audience is available', 'Cortex could not find an enabled Internal or External audience option. Resolve the Google organization policy shown on this page, then Cortex will continue.');
            return { status: 'waiting-for-google-consent-audience-policy', values };
          }
          return { status: 'waiting-for-google-consent-audience', values };
        }

        if (!attempted.has('google-consent-contact-next')) {
          const contactEmail = inputByContext([
            /developer contact/i,
            /contact email/i,
            /email addresses?/i,
            /text field for emails?/i,
            /^email$/i,
          ]);
          const contactRegion = contactEmail?.closest?.('mat-chip-grid, mat-form-field, cfc-form-section, section, fieldset')
            || contactEmail?.parentElement?.parentElement;
          const contactCommitted = Boolean(email && contactRegion
            && textFor(contactRegion).toLowerCase().includes(email)
            && clean(contactEmail?.value).toLowerCase() !== email);
          if (contactEmail && email && !contactCommitted) {
            setInputValue(contactEmail, email);
            const commitAttempts = [...attempted].filter((attempt) => attempt.startsWith('google-commit-contact-email:')).length;
            if (commitAttempts < 3 && pressEnter(contactEmail)) {
              show('Adding the Google developer contact', `Cortex is committing the signed-in account: ${email}`);
              return {
                status: 'setting-google-consent-contact',
                values,
                actionAttempted: `google-commit-contact-email:${commitAttempts + 1}`,
              };
            }
          }
          const contactNext = next();
          if (contactCommitted && contactNext && !contactNext.disabled) {
            show('Saving Google developer contact', `Cortex entered the signed-in account: ${email}`);
            return oneShotClick('google-consent-contact-next', contactNext, 'saving-google-consent-contact', values)
              || { status: 'waiting-for-google-consent-contact', values };
          }
          show('Waiting for the Google contact email', 'Cortex needs one unambiguous signed-in email before it can finish consent setup.');
          return { status: 'waiting-for-google-consent-contact', values };
        }

        const agreement = actionElements().find((element) => {
          const tagName = String(element.tagName || '').toLowerCase();
          const role = clean(element.getAttribute?.('role')).toLowerCase();
          const type = clean(element.getAttribute?.('type')).toLowerCase();
          return (role === 'checkbox' || type === 'checkbox' || tagName === 'mat-checkbox')
            && /agree|user data policy|oauth.*policy/i.test(contextFor(element));
        });
        const agreementChecked = agreement && (agreement.checked === true
          || clean(agreement.getAttribute?.('aria-checked')).toLowerCase() === 'true'
          || agreement.matches?.('.mat-mdc-checkbox-checked, .mat-checkbox-checked')
          || agreement.querySelector?.('input[type="checkbox"]')?.checked === true);
        // Personal setup: the user accepted this policy when pressing
        // "Connect Google" (the button states it and links the policy), so the
        // wizard ticks it here. Without that confirmation, hand it to the user.
        if (personalGoogle && agreement && options.dataPolicyAccepted !== true) {
          show('Google needs your confirmation', 'Review the terms and continue when you are ready.');
          return { status: 'google-account-needs-terms', values };
        }
        if (agreement && !agreementChecked) {
          show('Accepting Google’s User Data Policy acknowledgement', 'This confirmed automatic setup includes the acknowledgement required to create the CRM OAuth configuration.');
          return retryableClick('google-consent-agreement', agreement, 'accepting-google-consent-policy', values)
            || { status: 'waiting-for-google-consent-finish', values };
        }
        // Personal setup's Finish step shows "Continue" (inside the step) and
        // then "Create" (the form). Both stay in the page, so a generic match
        // kept re-clicking "Continue" (live run, 19/11/2026): click each once.
        if (personalGoogle && agreementChecked) {
          const stepContinue = actionByText(/^continue$/i);
          if (stepContinue && !stepContinue.disabled && !attempted.has('google-consent-step-continue')) {
            show('Creating the Google consent configuration', 'Cortex is confirming the last setup step.');
            return oneShotClick('google-consent-step-continue', stepContinue, 'creating-google-consent-config', values)
              || { status: 'waiting-for-google-consent-finish', values };
          }
          const create = actionByText(/^create$/i);
          if (create && !create.disabled) {
            show('Creating the Google consent configuration', 'Cortex is saving the consent configuration.');
            return retryableClick('google-consent-create', create, 'creating-google-consent-config', values, 2)
              || { status: 'waiting-for-google-consent-finish', values };
          }
        }
        const finish = actionByText(/^continue$|^create$|^finish$|^save$/i);
        if ((agreementChecked || (personalGoogle && !agreement)) && finish && !finish.disabled) {
          show('Creating the Google consent configuration', 'The fixed local CRM consent setup is complete.');
          // Personal setup shows "Continue" and then "Create": allow both clicks.
          return retryableClick('google-consent-finish', finish, 'creating-google-consent-config', values, personalGoogle ? 3 : 2)
            || { status: 'waiting-for-google-consent-finish', values };
        }
        return { status: 'waiting-for-google-consent-finish', values };
      }

      if (/get started|configure consent|google auth platform.*not configured/i.test(pageText()) && !authClientCreatePage) {
        show('Preparing the Google audience', [
          'Cortex prefers Internal when the project belongs to a Google Workspace organization.',
          'Otherwise it uses External testing for the signed-in account.',
          'Disabled choices are never clicked.',
        ].join('\n'));
        return { status: 'waiting-for-google-consent-audience', values };
      }

      const testerReadyKey = email ? `google-test-user-ready:${email}` : '';
      const internalAudienceReady = attempted.has('google-internal-audience-ready');
      const productionReady = personalGoogle && attempted.has('google-production-audience-ready');
      // Personal setup publishes to Production when Google allows it. Google
      // now often keeps "Publish app" disabled for personal apps (Branding
      // links required), so the signed-in user as Test user is also accepted.
      const testerReady = (personalGoogle && productionReady) || Boolean(testerReadyKey && attempted.has(testerReadyKey));
      if (!internalAudienceReady && !testerReady) {
        // Personal setup needs the signed-in email to add it as Test user. If
        // the header did not expose it, read the project's own Branding page:
        // its "User support email" is the account this wizard picked there.
        if (personalGoogle && !email) {
          if (/^\/auth\/branding\/?$/i.test(path)) {
            const supportField = actionElements().find((element) => /user support email/i.test(clean(`${textFor(element)} ${contextFor(element)}`)));
            const brandingEmail = textFor(supportField?.closest?.('cfc-select, [role="combobox"], mat-form-field') || supportField)
              .match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)?.[0]?.toLowerCase();
            if (brandingEmail) {
              values.ALLOWED_SIGN_IN = brandingEmail;
              return { status: 'google-account-email-found', values, actionAttempted: 'google-branding-email-read' };
            }
            return { status: 'waiting-for-google-branding-email', values };
          }
          if (!attempted.has('google-branding-email-read')) {
            return retryableNavigate('google-open-branding-for-email', projectUrl('/auth/branding'), 'opening-google-branding', values, 2)
              || { status: 'waiting-for-google-branding-email', values };
          }
        }
        if (!authAudiencePage) {
          show('Verifying Google sign-in access', 'Before Cortex accepts the credentials, it verifies that an External testing app includes the exact CRM sign-in email as a Test user. Internal apps do not need this step.');
          return retryableNavigate('google-open-audience', projectUrl('/auth/audience'), 'opening-google-audience', values)
            || { status: 'waiting-for-google-audience', values };
        }

        const audienceTypeLabels = all('th, td, dt, dd, [role="rowheader"], [role="cell"], [role="gridcell"], [data-label], h1, h2, h3, h4, h5, h6')
          .filter(visible)
          .filter((element) => /^(?:user|audience) type$/i.test(clean(textFor(element))));
        const audienceTypeRegions = audienceTypeLabels.map((label) => label.closest?.([
          'tr', '[role="row"]', 'dl', 'cfc-card', 'mat-card', 'section', '[role="region"]',
        ].join(',')) || label.parentElement?.parentElement || label.parentElement).filter(Boolean);
        const audienceTypeTexts = audienceTypeRegions.map((region) => clean(region.innerText || region.textContent));
        const selectedInternalEarlier = [...attempted].some((key) => key.startsWith('google-consent-internal:'));
        const selectedExternalEarlier = [...attempted].some((key) => key.startsWith('google-consent-external:'));
        const internalAudience = audienceTypeTexts.some((text) => /\binternal\b/i.test(text) && !/\bexternal\b/i.test(text));

        const addTestUsers = actionByText(/^add users?$|^add test users?$/i);
        const testUsersHeading = all('h1, h2, h3, h4, h5, h6, [role="heading"], th, [role="columnheader"]')
          .filter(visible)
          .find((element) => /^test users?$/i.test(clean(textFor(element))));
        const testUsersRegion = testUsersHeading?.closest?.([
          'cfc-card', 'mat-card', 'section', '[role="region"]', '[role="table"]', 'table',
        ].join(','))
          || addTestUsers?.closest?.('cfc-card, mat-card, section, [role="region"], [role="table"], table')
          || testUsersHeading?.parentElement?.parentElement
          || null;
        const testUsersText = clean(testUsersRegion?.innerText || testUsersRegion?.textContent);
        const exactTesterRows = all('tr, [role="row"], mat-row, cfc-table-row, li, [role="listitem"]')
          .filter(visible)
          .filter((row) => [...clean(row.innerText || row.textContent).matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)]
            .some((match) => match[0].toLowerCase() === email));
        const officialText = officialPageText();
        const testUsersStart = officialText.search(/(?:^|\n)test users?(?:\n|$)/i);
        const testUsersSegment = testUsersStart >= 0 ? officialText.slice(testUsersStart, testUsersStart + 6000) : '';
        const testerListedInOfficialSection = [...testUsersSegment.matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)]
          .some((match) => match[0].toLowerCase() === email);
        const testerListed = Boolean(email && (testUsersHeading || addTestUsers)
          && ((testUsersRegion
            && [...testUsersText.matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)]
              .some((match) => match[0].toLowerCase() === email))
            || exactTesterRows.length === 1
            || testerListedInOfficialSection));
        const externalAudience = selectedExternalEarlier
          || Boolean(testUsersHeading || addTestUsers)
          || audienceTypeTexts.some((text) => /\bexternal\b/i.test(text) && !/\binternal\b/i.test(text));

        if (internalAudience || (selectedInternalEarlier && !externalAudience)) {
          show('Google Internal access verified', 'This project is restricted to its Google Workspace organization, so no Test user registration is required.');
          return { status: 'google-internal-audience-ready', values, actionAttempted: 'google-internal-audience-ready' };
        }
        if (!externalAudience) {
          show('Waiting for Google audience status', 'Cortex could not verify whether this app is Internal or External. It will not guess or publish the app.');
          return { status: 'waiting-for-google-audience-status', values };
        }
        if (personalGoogle) {
          const publishingStatus = all('th, td, dt, dd, [role="rowheader"], [role="cell"], [data-label], h1, h2, h3, h4, h5, h6')
            .filter(visible).find((element) => /^(?:app |oauth )?publishing status$/i.test(clean(textFor(element))));
          const publishingRegion = publishingStatus?.closest?.('tr, [role="row"], dl, cfc-card, mat-card, section, [role="region"]')
            || publishingStatus?.parentElement?.parentElement;
          if (/\bin production\b/i.test(clean(publishingRegion?.innerText || publishingRegion?.textContent))
            || Boolean(actionByText(/^back to testing$/i))) {
            return { status: 'google-production-audience-ready', values, actionAttempted: 'google-production-audience-ready' };
          }
          const publishDialog = all('[role="dialog"], mat-dialog-container, cfc-dialog').filter(visible)
            .find((dialog) => /push to production|publishing (?:your|this) app/i.test(textFor(dialog)));
          const productionConfirm = publishDialog && Array.from(publishDialog.querySelectorAll?.('button, [role="button"], cfc-button') || [])
            .filter(visible).find((button) => textPartsFor(button).some((part) => /^confirm$|^publish$|^push to production$/i.test(part)));
          if (attempted.has('google-open-publish') && productionConfirm && !productionConfirm.disabled) {
            return oneShotClick('google-publish-personal-project', productionConfirm, 'publishing-google-personal-project', values)
              || { status: 'waiting-for-google-production-status', values };
          }
          const publish = actionByText(/^publish app$/i);
          if (publish && !publish.disabled && !publish.getAttribute?.('aria-disabled')?.match?.(/true/i)) {
            return oneShotClick('google-open-publish', publish, 'opening-google-publish', values)
              || { status: 'waiting-for-google-production-status', values };
          }
          // Publishing is locked: continue below and add the signed-in user
          // as the app's Test user instead.
        }
        if (!email) {
          show('Sign-in email required', 'Enter ALLOWED_SIGN_IN in Cortex so External testing can add exactly that address as a Google Test user.');
          return { status: 'waiting-for-google-test-user-email', values };
        }
        if (testerListed) {
          show('Google Test user verified', `${email} is listed under Test users. Cortex can now accept this OAuth credential pair.`);
          return { status: 'google-test-user-ready', values, actionAttempted: testerReadyKey };
        }

        const dialogs = all('[role="dialog"], mat-dialog-container, cfc-dialog, .mat-mdc-dialog-container').filter(visible);
        const addUsersDialog = dialogs.find((dialog) => /add users?|test users?/i.test(clean(dialog.innerText || dialog.textContent))) || null;
        if (addUsersDialog) {
          const dialogInputs = Array.from(addUsersDialog.querySelectorAll?.('input, textarea') || []).filter(visible);
          const testerInput = dialogInputs.find((input) => /email|test user|add user/i.test(contextFor(input))) || dialogInputs[0] || null;
          const dialogText = clean(addUsersDialog.innerText || addUsersDialog.textContent);
          const testerCommitted = [...dialogText.matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi)]
            .some((match) => match[0].toLowerCase() === email)
            && clean(testerInput?.value).toLowerCase() !== email;
          if (testerInput && !testerCommitted) {
            setInputValue(testerInput, email);
            const commitAttempts = [...attempted].filter((key) => key.startsWith('google-commit-test-user:')).length;
            if (commitAttempts < 3 && pressEnter(testerInput)) {
              show('Adding the Google Test user', `Cortex is committing exactly ALLOWED_SIGN_IN: ${email}`);
              return {
                status: 'setting-google-test-user',
                values,
                actionAttempted: `google-commit-test-user:${commitAttempts + 1}`,
              };
            }
          }
          const dialogActions = Array.from(addUsersDialog.querySelectorAll?.('button, [role="button"], cfc-button, cfc-progress-button') || []).filter(visible);
          const saveUsers = dialogActions.find((element) => /^save$|^add$|^confirm$/i.test(clean(textFor(element))));
          if (testerCommitted && saveUsers && !saveUsers.disabled) {
            show('Saving the Google Test user', `Cortex is adding only ${email}; it never publishes the OAuth app.`);
            return retryableClick('google-save-test-user', saveUsers, 'saving-google-test-user', values, 2)
              || { status: 'waiting-for-google-test-user-save', values };
          }
          show('Waiting for the Google Test user form', `Cortex will save only after ${email} is committed in the official Add users dialog.`);
          return { status: 'waiting-for-google-test-user-form', values };
        }
        if (addTestUsers) {
          const settledScans = [...attempted].filter((key) => key.startsWith('google-test-user-list-settle:')).length;
          if (settledScans < 8) {
            show('Checking Google Test users', `Cortex is waiting for the official Test users table to settle before it considers adding ${email}.`);
            return {
              status: 'checking-google-test-users',
              values,
              actionAttempted: `google-test-user-list-settle:${settledScans + 1}`,
            };
          }
          show('Opening Google Test users', `Cortex will add exactly ${email} to this External testing app.`);
          return retryableClick('google-open-test-users', addTestUsers, 'opening-google-test-users', values)
            || { status: 'waiting-for-google-test-users', values };
        }
        show('Waiting for Google Test users', 'The project is External, but Google has not exposed its Test users control yet. Cortex will not publish the app or change any other audience setting.');
        return { status: 'waiting-for-google-test-users', values };
      }

      if ((clientId && secret) || credentialsReady || (savedClient?.projectId === project)) {
        show('Google credentials and sign-in access verified', 'The credential pair is visible and its Internal/External audience requirement is satisfied. Return to Cortex to review and save.');
        return { status: 'completed', values, ...(personalGoogle ? { projectId: project, audience: internalAudienceReady ? 'internal' : productionReady ? 'external-production' : 'external-testing' } : {}) };
      }

      if (authClientDetailsPage) {
        if (personalGoogle) {
          // Google no longer displays a new secret, only a copy button next to
          // it (live .app run, 19/11/2026). Intercept that copy inside this page:
          // keep the text if it is a client secret and do not touch the user's
          // system clipboard. The value then goes through the normal capture.
          const copiedSecret = secretMatch(window.__cortexCopiedClientSecret);
          if (copiedSecret) {
            return { status: 'google-client-secret-copied', values: { ...values, GOOGLE_CLIENT_SECRET: copiedSecret } };
          }
          // The console's copy control for a new secret names the secret in its
          // own accessible label ("Copy to clipboard: GOCSPX-..."), which is
          // the one place the value is readable once the row is masked (live
          // console, 20/11/2026). Read it from there: it needs no clipboard
          // and no click. Only a label that starts with Copy counts.
          const labelledSecret = actionElements()
            .map((element) => /^\s*copy\b.*?(GOCSPX-[A-Za-z0-9_-]{8,200})/i.exec(String(element.getAttribute?.('aria-label') || ''))?.[1])
            .find(Boolean);
          if (labelledSecret) {
            return { status: 'google-client-secret-copied', values: { ...values, GOOGLE_CLIENT_SECRET: labelledSecret } };
          }
          // Google's current client details page does not consistently label
          // the just-created row as "New". Match a Copy control only when its
          // own label or nearest small container identifies a Client secret.
          // Any such secret belongs to this already pinned OAuth client and is
          // valid for the local vault, so a retry can reuse it without adding
          // another secret.
          const secretCopyCandidates = actionElements().map((button) => {
            const label = clean([
              button.getAttribute?.('aria-label'),
              button.getAttribute?.('mattooltip'),
              button.getAttribute?.('title'),
              button.innerText,
              button.textContent,
            ].filter(Boolean).join(' '));
            if (!/\bcopy\b/i.test(label)) return null;
            let owner = button;
            let context = '';
            for (let depth = 0; owner && depth < 6; depth += 1, owner = owner.parentElement) {
              const candidate = clean(owner.innerText || owner.textContent);
              if (/client secret/i.test(`${label} ${candidate}`)) {
                context = candidate;
                break;
              }
            }
            if (!/client secret/i.test(`${label} ${context}`)) return null;
            const score = (/client secret/i.test(label) ? 100 : 0)
              + (/\bnew\b|just now|created/i.test(context) ? 20 : 0)
              - Math.min(context.length, 1_000) / 1_000;
            return { button, score };
          }).filter(Boolean).sort((left, right) => right.score - left.score);
          const copyButton = secretCopyCandidates[0]?.button || null;
          if (copyButton) {
            if (!window.__cortexCopyHookInstalled) {
              window.__cortexCopyHookInstalled = true;
              const keep = (text) => {
                const value = clean(text);
                if (/^GOCSPX-[A-Za-z0-9_-]{8,200}$/.test(value)) { window.__cortexCopiedClientSecret = value; return true; }
                return false;
              };
              if (typeof document.execCommand === 'function') {
                const originalExec = document.execCommand.bind(document);
                document.execCommand = (command, ...rest) => {
                  if (String(command).toLowerCase() === 'copy') {
                    const selected = String(document.getSelection?.() || '') || String(document.activeElement?.value || '');
                    if (keep(selected)) return true;
                  }
                  return originalExec(command, ...rest);
                };
              }
              if (navigator.clipboard?.writeText) {
                const originalWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
                navigator.clipboard.writeText = (text) => (keep(text) ? Promise.resolve() : originalWriteText(text));
              }
              if (navigator.clipboard?.write) {
                const originalWrite = navigator.clipboard.write.bind(navigator.clipboard);
                navigator.clipboard.write = async (items) => {
                  try {
                    for (const item of Array.from(items || [])) {
                      if (!Array.from(item?.types || []).includes('text/plain') || typeof item.getType !== 'function') continue;
                      const blob = await item.getType('text/plain');
                      if (keep(await blob.text())) return;
                    }
                  } catch {
                    // Preserve the page's ordinary copy behavior if the
                    // browser does not expose ClipboardItem text to this page.
                  }
                  return originalWrite(items);
                };
              }
            }
            const priorCopyAttempts = (attempted.has('google-copy-personal-secret') ? 1 : 0)
              + [...attempted].filter((key) => key.startsWith('google-copy-personal-secret:')).length;
            if (priorCopyAttempts < 3 && clickNow(copyButton)) {
              show('Preparing your Google connection', 'Cortex is reading the new secret for this device.');
              return {
                status: 'copying-google-client-secret',
                values,
                actionAttempted: `google-copy-personal-secret:${priorCopyAttempts + 1}`,
              };
            }
          }
          const addPersonalSecret = actionByText(/^add client secret$|^add secret$|^\+ ?add secret$/i);
          // Google keeps at most two secrets per client and never shows an old
          // one again, so a full client has nothing Cortex can read and no room
          // for a new secret. Make room by retiring the oldest secret: Google
          // asks to disable it, then to delete it, each with its own dialog.
          // This only ever runs on the full client this wizard already pinned.
          const labelOf = (element) => clean([
            element.getAttribute?.('aria-label'), element.getAttribute?.('mattooltip'),
            element.getAttribute?.('title'), element.innerText, element.textContent,
          ].filter(Boolean).join(' '));
          const ancestorText = (element, depth = 8) => {
            const parts = [];
            for (let owner = element, level = 0; owner && level < depth; owner = owner.parentElement, level += 1) {
              parts.push(clean(owner.innerText || owner.textContent));
            }
            return parts;
          };
          const confirmIn = (title, name) => actionElements().find((element) => (
            new RegExp(`^${name}$`, 'i').test(clean(element.innerText || element.textContent))
            && ancestorText(element).some((text) => text.includes(title))
          )) || null;
          const stepAttempts = (key) => [...attempted].filter((attempt) => attempt.startsWith(`${key}:`)).length;
          const confirmDisable = confirmIn('Disable this secret?', 'disable');
          if (confirmDisable && stepAttempts('google-confirm-secret-disable') < 3) {
            show('Making room for a new secret', 'Google allows two secrets per client, so Cortex is retiring the oldest one.');
            return retryableClick('google-confirm-secret-disable', confirmDisable, 'confirming-google-secret-disable', values);
          }
          const confirmDelete = confirmIn('Delete this secret?', 'delete');
          if (confirmDelete && stepAttempts('google-confirm-secret-delete') < 3) {
            show('Making room for a new secret', 'Google allows two secrets per client, so Cortex is retiring the oldest one.');
            return retryableClick('google-confirm-secret-delete', confirmDelete, 'confirming-google-secret-delete', values);
          }
          // Google's Add secret is a wrapper element around a real button that
          // is only marked aria-disabled / "mat-mdc-button-disabled" when the
          // client is full (live console, 20/11/2026), so look at both. Every
          // button also carries "mat-mdc-button-disabled-interactive", which
          // does not mean disabled, hence the exact class match.
          const isDisabled = (element) => {
            const inner = element?.querySelector?.('button');
            return Boolean(element?.disabled || element?.getAttribute?.('aria-disabled') === 'true'
              || inner?.disabled || inner?.getAttribute?.('aria-disabled') === 'true'
              || /(^|\s)mat-mdc-button-disabled(\s|$)/.test(String(inner?.className || element?.className || '')));
          };
          // One secret row per masked ending ("****AB12"): the smallest ancestor
          // of a control that names exactly one secret.
          const secretRows = [];
          for (const control of actionElements()) {
            const row = ancestorText(control).map((text, level) => ({ text, level }))
              .find(({ text }) => (text.match(/\*{4}[A-Za-z0-9]{2,8}/g) || []).length === 1 && /creation date/i.test(text));
            if (!row) continue;
            const ending = row.text.match(/\*{4}([A-Za-z0-9]{2,8})/)[1];
            let entry = secretRows.find((item) => item.ending === ending);
            if (!entry) {
              const created = Date.parse(row.text.match(/Creation date\s*([A-Za-z]+ \d{1,2}, \d{4}(?:,| at)? [\d:]+ ?[AP]M)/i)?.[1]?.replace(' at ', ', ') || '');
              entry = { ending, created: Number.isFinite(created) ? created : null, disabled: /\bDisabled\b/.test(row.text), controls: [], index: secretRows.length };
              secretRows.push(entry);
            }
            entry.controls.push(control);
          }
          // Two secrets is Google's cap, so a client holding two cannot take a
          // third whatever the button looks like. Once this wizard has added its
          // own secret it never retires anything again: two secrets then means
          // the new one is there, and retiring the oldest would destroy it.
          const addedSecret = attempted.has('google-add-personal-secret')
            || [...attempted].some((attempt) => attempt.startsWith('google-add-secret-after-cleanup:'));
          if (secretRows.length >= 2 && !addedSecret) {
            const byAge = (left, right) => (left.created ?? left.index) - (right.created ?? right.index);
            const retired = secretRows.filter((row) => row.disabled).sort(byAge)[0];
            if (retired) {
              const trash = retired.controls.find((control) => !/^(enable|disable)$/i.test(clean(control.innerText || control.textContent))
                && !isDisabled(control)
                && (/delete|remove|trash/i.test(labelOf(control)) || !clean(control.innerText || control.textContent)));
              show('Making room for a new secret', 'Google allows two secrets per client, so Cortex is retiring the oldest one.');
              const click = trash ? retryableClick('google-delete-old-secret', trash, 'deleting-google-old-secret', values) : null;
              if (click) return click;
            } else {
              const oldest = secretRows.sort(byAge)[0];
              const disable = oldest.controls.find((control) => /^disable$/i.test(clean(control.innerText || control.textContent)));
              show('Making room for a new secret', 'Google allows two secrets per client, so Cortex is retiring the oldest one.');
              const click = disable ? retryableClick('google-disable-old-secret', disable, 'disabling-google-old-secret', values) : null;
              if (click) return click;
            }
            return { status: 'waiting-for-google-secret-room', values };
          }
          const retired = [...attempted].some((attempt) => attempt.startsWith('google-delete-old-secret:'));
          if (addPersonalSecret && !isDisabled(addPersonalSecret) && (retired || !attempted.has('google-add-personal-secret'))) {
            show('Preparing your Google connection', 'Cortex is adding a new secret for this device.');
            const click = retired
              ? retryableClick('google-add-secret-after-cleanup', addPersonalSecret, 'creating-google-client-secret', values, 1)
              : oneShotClick('google-add-personal-secret', addPersonalSecret, 'creating-google-client-secret', values);
            return click || { status: 'waiting-for-google-existing-client-secret', values };
          }
          return { status: 'waiting-for-google-existing-client-secret', values };
        }
        const addSecret = actionByText(/^add client secret$|^add secret$/i, /client secret/i);
        if (addSecret) {
          show('Creating the initial Google secret', 'Cortex is creating one initial secret for the CRM OAuth client. Existing secrets are never rotated.');
          return retryableClick('google-add-initial-secret', addSecret, 'creating-google-client-secret', values, 2)
            || { status: 'waiting-for-google-client-secret', values };
        }
        show('Waiting for the Google secret', 'Keep the newly created Client Secret visible. Cortex never regenerates an existing secret automatically.');
        return { status: 'waiting-for-google-client-secret', values };
      }

      if (authClientCreatePage) {
        const nameInput = inputByContext([/^name$/i, /oauth client name/i, /application name/i]);
        if (nameInput) setInputValue(nameInput, clientName);
        if (personalGoogle) {
          const picker = all('cfc-select, mat-select, select, [role="combobox"]').filter(visible)
            .find((control) => /application type/i.test(contextFor(control)));
          const selectedText = clean(picker?.selectedOptions?.[0]?.textContent
            || picker?.querySelector?.('mat-select-trigger, .mat-mdc-select-value, .cfc-select-trigger')?.textContent
            || picker?.innerText);
          if (!/^desktop app$/i.test(selectedText)) {
            const desktop = actionByText(/^desktop app$/i);
            if (desktop && desktop !== picker && !attempted.has('google-choose-desktop-client')) {
              return oneShotClick('google-choose-desktop-client', desktop, 'selecting-google-desktop-client', values)
                || { status: 'waiting-for-google-desktop-client', values };
            }
            return retryableClick('google-open-desktop-client-type', picker || actionByText(/^application type$/i), 'opening-google-desktop-client-type', values)
              || { status: 'waiting-for-google-desktop-client', values };
          }
          const create = actionByText(/^create$|^create oauth client$/i);
          if (nameInput && clean(nameInput.value) === clientName && create && !create.disabled) {
            return oneShotClick('google-create-oauth-client', create, 'creating-google-desktop-client', values)
              || { status: 'waiting-for-google-desktop-credentials', values };
          }
          return { status: 'waiting-for-google-desktop-client-form', values };
        }
        const webSelected = /web application/i.test(pageText()) && !/desktop app/i.test(pageText());
        if (!webSelected) {
          const webOption = actionByText(/^web application$/i);
          if (webOption) {
            show('Selecting Web application', 'Cortex is selecting the only client type compatible with the local callback.');
            return oneShotClick('google-choose-web-client', webOption, 'selecting-google-web-client', values)
              || { status: 'waiting-for-google-web-client', values };
          }
          const typePicker = actionElements().find((element) => {
            const tagName = String(element.tagName || '').toLowerCase();
            const role = clean(element.getAttribute?.('role')).toLowerCase();
            return (tagName === 'cfc-select' || role === 'combobox' || Boolean(element.closest?.('cfc-select, [role="combobox"]')))
              && /application type/i.test(contextFor(element));
          }) || actionByText(/application type/i);
          if (typePicker) {
            show('Selecting Web application', 'Cortex is opening the OAuth application type selector.');
            return oneShotClick('google-open-client-type', typePicker, 'opening-google-client-type', values)
              || { status: 'waiting-for-google-web-client', values };
          }
        }
        const redirectInput = inputByContext([/authorized redirect uri/i, /redirect uri/i, /callback url/i, /uris 1/i]);
        const callbackReady = clean(redirectInput?.value) === callbackUrl;
        if (!callbackReady) {
          if (redirectInput && setInputValue(redirectInput, callbackUrl)) {
            show('Callback filled', `Cortex entered exactly: ${callbackUrl}`);
            return { status: 'setting-google-callback', values };
          }
          const redirectHeading = all('h1, h2, h3, h4, h5, h6, legend, [role="heading"]')
            .filter(visible)
            .find((element) => textPartsFor(element)
              .some((part) => /^authorized redirect uris?$/i.test(part)));
          const addRedirect = actionElements().find((element) => {
            const section = element.closest?.('.cfc-outline-focus-indicator, cfc-form-section, section, fieldset, [role="group"]');
            return textPartsFor(element).some((part) => /add uri|add redirect|add another/i.test(part))
              && /authorized redirect uri/i.test(clean(section?.innerText || section?.textContent));
          }) || actionElements().find((element) => {
            const isAddUri = textPartsFor(element).some((part) => /add uri|add redirect|add another/i.test(part));
            const followsRedirectHeading = Boolean(redirectHeading?.compareDocumentPosition?.(element)
              & Node.DOCUMENT_POSITION_FOLLOWING);
            return isAddUri && followsRedirectHeading;
          }) || actionByText(/add uri|add redirect|add another/i, /redirect/i);
          if (addRedirect) {
            return retryableClick('google-add-callback-field', addRedirect, 'adding-google-callback-field', values)
              || { status: 'waiting-for-google-callback-field', values };
          }
        }
        const createClient = actionByText(/^create$|^create oauth client$/i);
        if (nameInput && clean(nameInput.value) === productName && callbackReady && createClient && !createClient.disabled) {
          show('Creating the CRM Web client', 'The fixed name and callback are ready. Cortex is submitting the OAuth client with a bounded retry if Google drops the first click.');
          return retryableClick('google-create-oauth-client', createClient, 'creating-google-oauth-client', values, 2)
            || { status: 'waiting-for-google-oauth-client', values };
        }
        show('Preparing the CRM Web client', `Name: ${productName}\nAuthorized redirect URI: ${callbackUrl}`);
        return { status: 'waiting-for-google-oauth-client-form', values };
      }

      if (!credentialsPage) {
        show('Opening Google OAuth clients', 'The project APIs are ready. Cortex is opening the OAuth credentials page.');
        return retryableNavigate('google-open-credentials', projectUrl('/auth/clients'), 'opening-google-credentials', values)
          || { status: 'waiting-for-google-credentials-page', values };
      }
      const clientLinks = all('a[href*="/auth/clients/"], a[href*="/apis/credentials/oauthclient/"]').filter(visible);
      const exactNamedClientRows = all('tr, [role="row"], mat-row, cfc-table-row, li, [role="listitem"]').filter(visible).filter((row) => {
        const fields = [
          row.getAttribute?.('data-client-name'),
          ...Array.from(row.querySelectorAll?.('th, td, [role="cell"], [role="gridcell"]') || [])
            .flatMap((cell) => [cell.innerText, cell.textContent, cell.getAttribute?.('aria-label')]),
          ...String(row.innerText || row.textContent || '').split(/\n+/),
        ].map(clean).filter(Boolean);
        return fields.some((field) => field.toLowerCase() === clientName.toLowerCase());
      });
      const exactNamedClientLinks = clientLinks.filter((link) => textPartsFor(link)
        .some((part) => part.toLowerCase() === clientName.toLowerCase()));
      // Personal setup: any same-named Desktop client in the user's own project
      // works, because Cortex reads a fresh secret via "Add secret". Nested
      // table rows also repeat one client, so reuse the first match below
      // instead of stopping (live .app run, 19/11/2026).
      if (!personalGoogle && (exactNamedClientRows.length > 1 || exactNamedClientLinks.length > 1)) {
        show('Choose the intended CRM OAuth client', 'More than one client has the exact CRM name. Select the intended existing client once; Cortex will not create another or guess between credentials.');
        return { status: 'waiting-for-google-oauth-client-choice', values };
      }
      const matchingClient = exactNamedClientLinks[0]
        || exactNamedClientRows.flatMap((row) => Array.from(row.querySelectorAll?.('a[href*="/auth/clients/"], a[href*="/apis/credentials/oauthclient/"]') || []))[0]
        || null;
      if (matchingClient) {
        const target = new URL(matchingClient.href, window.location.href);
        if (target.origin === window.location.origin) {
          if (personalGoogle) {
            target.searchParams.set('project', project);
            target.searchParams.set('hl', 'en');
          }
          show('Opening the CRM OAuth client', 'Cortex found the exact named client and will not create a duplicate.');
          return oneShotNavigate(`google-open-existing-client:${target.pathname}`, target.toString(), 'opening-google-oauth-client', values)
            || { status: 'waiting-for-google-oauth-client', values };
        }
      }
      if (authClientsListPage) {
        const settledScans = [...attempted].filter((key) => key.startsWith('google-client-list-settle:')).length;
        if (settledScans < 8) {
          show('Checking for an existing CRM OAuth client', 'The current Google Auth Platform client list is still settling. Cortex will not open Create until the exact-name rows have had time to render.');
          return {
            status: 'checking-google-oauth-client-list',
            values,
            actionAttempted: `google-client-list-settle:${settledScans + 1}`,
          };
        }
      }
      const createUrl = `https://console.cloud.google.com/auth/clients/create?previousPage=${encodeURIComponent(`/apis/credentials?project=${project}`)}&project=${encodeURIComponent(project)}${language}`;
      if (personalGoogle && attempted.has('google-create-oauth-client')) return { status: 'waiting-for-google-desktop-credentials', values };
      show('Creating the CRM OAuth client', 'No exact named client was found. Cortex is opening the Web client form.');
      return retryableNavigate(`google-open-oauth-create:${project}`, createUrl, 'opening-google-oauth-client-create', values)
        || { status: 'waiting-for-google-oauth-client-create', values };
    }
    show('Create or open a Google Web OAuth client', [
      `Name: ${productName}`,
      `Authorized redirect URI: ${callbackUrl}`,
      'Enable Gmail API and Google Calendar API for this project.',
      'Open the client details or creation result and keep the Client Secret visible. Cortex will capture the pair without saving it.',
    ].join('\n'));
    return { status: 'waiting-for-google-credentials', values };
  }

  const uuidMatch = (value) => clean(value).match(/\b[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\b/i)?.[0]?.toLowerCase() || '';
  const clientId = nearLabel(['application (client) id', 'application client id', 'client id'], uuidMatch) || uuidMatch(knownValues.MICROSOFT_CLIENT_ID);
  const tenantId = nearLabel(['directory (tenant) id', 'directory tenant id', 'tenant id'], uuidMatch) || uuidMatch(knownValues.MICROSOFT_TENANT_ID);
  const secretMatcher = (value) => {
    // `textFor` deliberately combines value/text/ARIA sources, and Entra can
    // expose the same one-time Value through more than one of them. Collapse
    // identical opaque tokens, but fail closed if this DOM region contains two
    // different plausible values (for example a description plus a secret).
    const candidates = new Set(String(value || '').split(/\s+/).map((token) => token.trim()).filter((token) => {
      if (!token || token.length < 16 || token.length > 4096) return false;
      if (/[*\u2022]{3,}/.test(token) || /^(?:client[-_]?secret[-_]?value|secret[-_]?value)$/i.test(token)) return false;
      if (uuidMatch(token) === token.toLowerCase()) return false;
      return true;
    }));
    return candidates.size === 1 ? [...candidates][0] : '';
  };
  const secretFromExactNamedRow = () => {
    const rows = all('tr, [role="row"]').filter(visible);
    let valueColumn = -1;
    for (const row of rows) {
      const cells = Array.from(row.querySelectorAll?.('th, td, [role="columnheader"], [role="cell"], [role="gridcell"]') || []);
      const labels = cells.map((cell) => clean(cell.innerText || cell.textContent || cell.getAttribute?.('aria-label')));
      const candidate = labels.findIndex((label) => /^value$|^secret value$|^client secret value$/i.test(label));
      if (candidate >= 0 && labels.some((label) => /^secret id$/i.test(label))) {
        valueColumn = candidate;
        break;
      }
    }
    if (valueColumn < 0) return '';
    const matchingRows = rows.filter((row) => {
      const cells = Array.from(row.querySelectorAll?.('th, td, [role="cell"], [role="gridcell"]') || []);
      return cells.some((cell) => clean(cell.innerText || cell.textContent) === productName);
    });
    if (matchingRows.length !== 1) return '';
    const cells = Array.from(matchingRows[0].querySelectorAll?.('th, td, [role="cell"], [role="gridcell"]') || []);
    return secretMatcher(textFor(cells[valueColumn]));
  };
  // Never treat a generic Entra "Value" cell as a credential: the same page
  // also renders identifiers and unrelated table values. Auto-capture only
  // when the visible DOM labels the candidate as a client-secret Value. If the
  // console omits that context, the owner can still paste the one-time Value in
  // Cortex instead of risking a mismatched ID/secret pair.
  const secret = nearLabel(['client secret value', 'secret value'], secretMatcher)
    || secretFromExactNamedRow()
    || secretMatcher(knownValues.MICROSOFT_CLIENT_SECRET);
  const values = {
    ...(email ? { ALLOWED_SIGN_IN: email } : {}),
    ...(clientId ? { MICROSOFT_CLIENT_ID: clientId } : {}),
    ...(secret ? { MICROSOFT_CLIENT_SECRET: secret } : {}),
    ...(tenantId ? { MICROSOFT_TENANT_ID: tenantId } : {}),
  };
  if (clientId && secret) {
    show('Microsoft credentials captured', 'Return to Cortex, review the captured Application ID, Client Secret Value, tenant, and sign-in allow-list, then save.');
    return { status: 'completed', values };
  }
  if (autoCreate) {
    const text = pageText();
    const registrationForm = /register an application|new registration/i.test(text)
      && Boolean(inputByContext([/^name$/i, /application name/i, /display name/i]));
    if (!clientId && !registrationForm) {
      const matchingApps = all('tr, [role="row"], [role="listitem"]').filter(visible).filter((row) => clean(row.innerText || row.textContent).includes(productName));
      if (matchingApps.length === 1) {
        const openExisting = Array.from(matchingApps[0].querySelectorAll?.('a, button, [role="link"], [role="button"]') || [])
          .find((element) => visible(element) && textFor(element).includes(productName));
        if (openExisting) {
          show('Existing CRM Microsoft app found', 'Cortex found exactly one matching app and will reuse it instead of registering a duplicate.');
          return oneShotClick('microsoft-open-existing-app', openExisting, 'opening-existing-microsoft-app', values)
            || { status: 'waiting-for-existing-microsoft-app', values };
        }
      }
      if (matchingApps.length > 1) {
        show('Choose the intended Microsoft app', 'More than one app has the exact CRM name. Select the correct app once; Cortex will not guess between existing registrations.');
        return { status: 'waiting-for-microsoft-app-choice', values };
      }
      const newRegistration = actionByText(/^new registration$|^register an application$/i);
      if (newRegistration) {
        show('Registering the CRM Microsoft app', 'Cortex is opening a fixed single-tenant app registration.');
        return oneShotClick('microsoft-open-registration', newRegistration, 'opening-microsoft-registration', values)
          || { status: 'waiting-for-microsoft-registration', values };
      }
    }
    if (registrationForm) {
      const nameInput = inputByContext([/^name$/i, /application name/i, /display name/i]);
      if (nameInput) setInputValue(nameInput, productName);
      const singleTenant = actionByText(/accounts in this organizational directory only|single tenant/i);
      if (singleTenant && !/checked|selected/i.test(clean(singleTenant.getAttribute?.('aria-checked') || singleTenant.className))) {
        show('Selecting single tenant', 'Cortex is applying Microsoft’s least-surprising default for a private local CRM.');
        return oneShotClick('microsoft-choose-single-tenant', singleTenant, 'selecting-microsoft-single-tenant', values)
          || { status: 'waiting-for-microsoft-tenant-choice', values };
      }
      const register = actionByText(/^register$|^create$/i);
      if (nameInput && clean(nameInput.value) === productName && register && !register.disabled) {
        show('Registering the CRM Microsoft app', 'Cortex is submitting the exact named app once.');
        return oneShotClick('microsoft-register-app', register, 'creating-microsoft-app', values)
          || { status: 'waiting-for-microsoft-app', values };
      }
      show('Review the Microsoft tenant', 'The app name is filled. If your organization blocks app registration or requires another tenant, choose the authorized tenant; Cortex will not bypass that policy.');
      return { status: 'waiting-for-microsoft-registration-form', values };
    }

    const microsoftCallbackInput = inputByContext([/redirect uri/i, /callback url/i, /web.*uri/i]);
    const microsoftCallbackReady = text.includes(callbackUrl) || clean(microsoftCallbackInput?.value) === callbackUrl;
    if (clientId && !microsoftCallbackReady) {
      const authAction = actionByText(/^authentication$|^add a redirect uri$/i);
      if (authAction) {
        show('Opening Microsoft authentication', 'Cortex is opening the callback configuration for the new app.');
        return oneShotClick('microsoft-open-authentication', authAction, 'opening-microsoft-authentication', values)
          || { status: 'waiting-for-microsoft-authentication', values };
      }
      const webPlatform = actionByText(/^web$|^add a platform$|^add platform$/i);
      if (webPlatform) {
        show('Adding a Web callback', 'Cortex is selecting the Web platform for the local CRM callback.');
        return oneShotClick('microsoft-add-web-platform', webPlatform, 'adding-microsoft-web-platform', values)
          || { status: 'waiting-for-microsoft-web-platform', values };
      }
      const callbackInput = microsoftCallbackInput;
      if (callbackInput) {
        setInputValue(callbackInput, callbackUrl);
        const saveCallback = actionByText(/^configure$|^save$|^add$/i);
        if (saveCallback && !saveCallback.disabled) {
          show('Saving the Microsoft callback', `Cortex entered exactly: ${callbackUrl}`);
          return oneShotClick('microsoft-save-callback', saveCallback, 'saving-microsoft-callback', values)
            || { status: 'waiting-for-microsoft-callback-save', values };
        }
        return { status: 'setting-microsoft-callback', values };
      }
      show('Waiting for Microsoft authentication', `Cortex needs the Web redirect URI field for: ${callbackUrl}`);
      return { status: 'waiting-for-microsoft-callback', values };
    }

    if (clientId && !secret) {
      const secretsAction = actionByText(/^certificates & secrets$|^client secrets$/i);
      if (secretsAction) {
        show('Opening Microsoft client secrets', 'Cortex is opening the secret page for this exact app.');
        return oneShotClick('microsoft-open-secrets', secretsAction, 'opening-microsoft-secrets', values)
          || { status: 'waiting-for-microsoft-secrets', values };
      }
      const newSecret = actionByText(/^new client secret$|^add client secret$/i);
      if (newSecret) {
        show('Creating one Microsoft secret', 'Cortex will create one new six-month secret. It never rotates or deletes existing credentials.');
        return oneShotClick('microsoft-new-secret', newSecret, 'opening-microsoft-secret-form', values)
          || { status: 'waiting-for-microsoft-secret-form', values };
      }
      const description = inputByContext([/description/i]);
      if (description) {
        setInputValue(description, productName);
        const sixMonths = actionByText(/^6 months$|^180 days$/i);
        if (sixMonths) {
          const selectExpiry = oneShotClick('microsoft-select-six-month-secret', sixMonths, 'selecting-microsoft-secret-expiry', values);
          if (selectExpiry) return selectExpiry;
        }
        const addSecret = actionByText(/^add$|^create$/i);
        if (clean(description.value) === productName && addSecret && !addSecret.disabled) {
          show('Creating the Microsoft secret', 'The description and short expiry are ready. Cortex is creating one new secret once for this confirmed run.');
          return oneShotClick('microsoft-create-secret', addSecret, 'creating-microsoft-secret', values)
            || { status: 'waiting-for-microsoft-secret', values };
        }
      }
      show('Waiting for the Microsoft secret Value', 'Keep the one-time Value visible. Cortex rejects the UUID-shaped Secret ID and never rotates an existing secret.');
      return { status: 'waiting-for-microsoft-secret', values };
    }
  }
  show('Create or open a Microsoft Entra app', [
    `Name: ${productName}`,
    `Web redirect URI: ${callbackUrl}`,
    'Add delegated Microsoft Graph permissions User.Read and Mail.Read.',
    'Under Certificates & secrets, create a Client Secret and keep its Value visible. Do not copy the Secret ID.',
    'Cortex watches this official console and captures only the allowlisted values; it does not save them automatically.',
  ].join('\n'));
  return { status: 'waiting-for-microsoft-credentials', values };
}

function captureExpression(provider, actionAttemptsOrSetup = [], setupArg = {}) {
  const normalized = String(provider || '').trim().toLowerCase();
  if (!PROVIDERS[normalized]) throw new Error('Unsupported CRM OAuth provider.');
  const actionAttempts = Array.isArray(actionAttemptsOrSetup) ? actionAttemptsOrSetup : [];
  const setup = Array.isArray(actionAttemptsOrSetup) ? setupArg : actionAttemptsOrSetup;
  return `(${scanCrmOauthConsole.toString()})(${JSON.stringify(normalized)},${JSON.stringify(Array.isArray(actionAttempts) ? actionAttempts : [])},${JSON.stringify({
    callbackUrl: String(setup?.callbackUrl || ''),
    autoCreate: setup?.autoCreate === true,
    credentialsReady: setup?.credentialsReady === true,
    personalGoogle: normalized === 'google' && setup?.personalGoogle === true,
    savedClient: normalized === 'google' && setup?.personalGoogle === true && setup?.savedClient
      ? { clientId: String(setup.savedClient.clientId || ''), projectId: String(setup.savedClient.projectId || '') } : null,
    knownProjectId: normalized === 'google' && setup?.personalGoogle === true ? String(setup?.knownProjectId || '') : '',
    dataPolicyAccepted: normalized === 'google' && setup?.personalGoogle === true && setup?.dataPolicyAccepted === true,
    knownValues: setup?.knownValues && typeof setup.knownValues === 'object' ? setup.knownValues : {},
  })})`;
}

module.exports = {
  _scanCrmOauthConsoleForTest: scanCrmOauthConsole,
  captureExpression,
  capturePlan,
  pageOriginAllowed,
  sanitizeCapturedValues,
};
