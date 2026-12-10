'use strict';

// Fixed, GitHub-scoped personal-access-token setup for Cortex Builder.
//
// This is intentionally not a general browser automation API. The caller can
// only start or stop this one flow; it cannot supply a URL, selector,
// JavaScript expression, token name or scopes. The user supplies only their own
// normal interactive GitHub sign-in (and any 2FA / sudo prompt) in Cortex
// Browser, and presses GitHub's own "Generate token" button themselves.
//
// What Cortex does on its own:
//   1. open the classic-token page with the scopes Builder needs pre-filled,
//   2. after sign-in, bring the user back to that page if GitHub did not,
//   3. make sure the page's description and scope boxes match the prefill and
//      press Generate token,
//   4. when GitHub shows the new token once, copy it and hand it to Builder.
// It never reads passwords, cookies, storage or network traffic. Once the form
// is aligned and has stayed error-free for a moment it presses GitHub's own
// "Generate token" button for the user (GitHub's sudo / 2FA prompts stay theirs).

const ORIGIN = 'https://github.com';
// `user` lets Builder read GitHub Actions minutes (billing) for the Windows build.
const SCOPES = Object.freeze(['repo', 'workflow', 'user']);
const DESCRIPTION = 'Cortex Builder';
const POLL_MS = 1200;
const TTL_MS = 15 * 60 * 1000;
const MAX_NAVIGATIONS = 5;
const NAVIGATION_GAP_MS = 4000;
// GitHub validates the note asynchronously; wait this long after the form is
// aligned (and error-free) before pressing Generate token.
const SUBMIT_DELAY_MS = 1500;
// A sudo / 2FA detour can bounce the user back to a fresh form.
const MAX_SUBMITS = 3;

// Classic tokens are `ghp_` + 36 characters, fine-grained ones `github_pat_...`.
// Lengths are lenient on purpose; the prefix is what keeps unrelated page text
// from ever being saved as a credential.
const TOKEN_PATTERN = '^(?:ghp_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{40,255})$';
const TOKEN_RE = new RegExp(TOKEN_PATTERN);

// GitHub rejects a token whose note already exists ("Note has already been
// taken"), so every attempt gets its own: the date, the minute and a short
// random suffix survive retries inside the same minute.
function uniqueDescription(date = new Date(), random = Math.random) {
  const pad = (value) => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const suffix = Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0');
  return `${DESCRIPTION} ${stamp} ${suffix}`;
}

function tokenCreationUrl(description = DESCRIPTION) {
  const params = `scopes=${SCOPES.join(',')}&description=${encodeURIComponent(description)}`;
  return `${ORIGIN}/settings/tokens/new?${params}`;
}

function normalizeToken(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return TOKEN_RE.test(trimmed) ? trimmed : '';
}

/**
 * 'auth'        GitHub sign-in, 2FA, device verification or sudo prompts
 * 'token-form'  the classic token creation form
 * 'token-list'  the token list GitHub shows after a token is generated
 * 'github'      any other github.com page
 * 'foreign'     anything that is not exactly https://github.com
 */
function classifyUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ''));
  } catch {
    return 'foreign';
  }
  if (url.protocol !== 'https:' || url.origin !== ORIGIN) return 'foreign';
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  if (pathname === '/login' || pathname.startsWith('/login/')
    || pathname === '/session' || pathname === '/sessions' || pathname.startsWith('/sessions/')
    || pathname.startsWith('/two-factor')) return 'auth';
  if (pathname === '/settings/tokens/new') return 'token-form';
  if (pathname === '/settings/tokens' || /^\/settings\/tokens\/\d+$/.test(pathname)) return 'token-list';
  return 'github';
}

// Serialized into GitHub's page by inspectExpression(). It must stay
// self-contained (it runs in the page's main world) and takes `doc` so tests can
// run it against a stub document. It only reads the signed-in marker and the
// token GitHub displays, and on the creation form only aligns the description
// and scope checkboxes with the prefilled URL.
function inspectGithubTokenPage(doc, options) {
  const read = (element) => String(element?.value || element?.textContent || '').trim();
  const pattern = new RegExp(options.tokenPattern);
  const login = doc.querySelector('meta[name="user-login"]');
  const result = {
    signedIn: Boolean(login && String(login.getAttribute('content') || '').trim()),
    token: '',
  };

  const candidates = [doc.querySelector('#new-oauth-token')];
  for (const element of Array.from(doc.querySelectorAll('code, input[readonly]'))) candidates.push(element);
  for (const element of candidates) {
    const value = read(element);
    if (value && pattern.test(value)) {
      result.token = value;
      break;
    }
  }
  if (result.token || !options.alignForm) return result;

  const description = doc.querySelector('input[name="oauth_access[description]"], #oauth_access_description');
  if (description && !read(description)) {
    description.value = options.description;
    if (typeof description.dispatchEvent === 'function' && typeof Event === 'function') {
      description.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  const present = [];
  for (const scope of options.scopes) {
    const box = doc.querySelector(`input[type="checkbox"][name="oauth_access[scopes][]"][value="${scope}"]`);
    if (!box) continue;
    if (!box.checked) box.click();
    present.push(scope);
  }
  // GitHub keeps hidden error templates in the page (a `.flash-error` AJAX banner,
  // an expiration-date error); only an error the user can see blocks submission.
  const visible = (element) => Boolean(element.offsetWidth || element.offsetHeight
    || (typeof element.getClientRects === 'function' && element.getClientRects().length));
  const errored = Array.from(doc.querySelectorAll('.errored, .has-error, .flash-error')).some(visible);
  result.form = { scopes: present, ready: present.length === options.scopes.length && Boolean(read(description)) && !errored };

  if (options.submit && result.form.ready) {
    const generate = Array.from(doc.querySelectorAll('button[type="submit"], input[type="submit"]'))
      .find((button) => /generate token/i.test(read(button)) && !button.disabled);
    if (generate) {
      generate.click();
      result.submitted = true;
    }
  }

  if (typeof doc.createElement === 'function' && doc.body && !doc.getElementById('cortex-builder-pat-banner')) {
    const banner = doc.createElement('div');
    banner.id = 'cortex-builder-pat-banner';
    banner.textContent = 'Cortex Builder is creating your GitHub token. Cortex copies and saves it for you.';
    banner.setAttribute('style', 'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:8px 12px;'
      + 'background:#0969da;color:#fff;font:600 13px system-ui,sans-serif;text-align:center;pointer-events:none');
    doc.body.appendChild(banner);
  }
  return result;
}

function inspectExpression(alignForm, description = DESCRIPTION, submit = false) {
  const options = {
    tokenPattern: TOKEN_PATTERN,
    scopes: [...SCOPES],
    description,
    alignForm: alignForm === true,
    submit: alignForm === true && submit === true,
  };
  return `(${inspectGithubTokenPage.toString()})(document, ${JSON.stringify(options)})`;
}

const MESSAGES = Object.freeze({
  'waiting-for-login': 'Sign in to GitHub in Cortex Browser. Cortex opens the token page for you afterwards.',
  'opening-token-page': 'Opening the GitHub token page…',
  'review-token': 'Preparing the GitHub token form…',
  'generating-token': 'Generating your GitHub token…',
  'waiting-for-token': 'Waiting for GitHub to show the new token…',
  captured: 'Token captured, copied and saved to Cortex Builder.',
  'timed-out': 'GitHub sign-in or token creation took too long. Start again to retry.',
  cancelled: 'GitHub token setup was closed before a token was created.',
  idle: 'GitHub token setup is not running.',
});

/**
 * One flow at a time. Dependencies are injected so the state machine is
 * testable without Electron:
 *   createPage(url) -> { id }          opens the page in Cortex Browser
 *   pageById(id)    -> page | null     page.webContents: getURL, loadURL,
 *                                      executeJavaScript, isDestroyed
 *   closePage(id)                      removes the page once the token is taken
 *   writeClipboard(text)               copies the token for the user
 *   onCaptured(token)                  hands the token to Builder
 */
function createGithubPatWatcher(deps) {
  const now = deps.now || Date.now;
  const setTimer = deps.setInterval || setInterval;
  const clearTimer = deps.clearInterval || clearInterval;
  let flow = null;
  let timer = null;

  function stopTimer() {
    if (timer) clearTimer(timer);
    timer = null;
  }

  function finish(status) {
    if (flow) flow.status = status;
    stopTimer();
  }

  function stop() {
    const pageId = flow?.pageId;
    stopTimer();
    flow = null;
    if (pageId !== undefined && deps.closePage) {
      Promise.resolve(deps.closePage(pageId)).catch(() => { /* already closed */ });
    }
  }

  async function scan() {
    const current = flow;
    if (!current || current.scanning || current.finished) return;
    if (now() > current.expiresAt) {
      current.finished = true;
      finish('timed-out');
      return;
    }
    const page = deps.pageById(current.pageId);
    if (!page || page.webContents.isDestroyed()) {
      current.finished = true;
      finish('cancelled');
      return;
    }

    const kind = classifyUrl(page.webContents.getURL());
    if (kind === 'foreign') {
      current.status = 'waiting-for-login';
      return;
    }
    if (kind === 'auth') {
      // A sudo / 2FA prompt after pressing Generate returns to a fresh form:
      // let the next form be aligned and submitted again.
      current.formReadyAt = 0;
      current.status = 'waiting-for-login';
      return;
    }

    current.scanning = true;
    try {
      const onForm = kind === 'token-form';
      const submit = onForm && current.formReadyAt > 0
        && now() - current.formReadyAt >= SUBMIT_DELAY_MS
        && current.submits < MAX_SUBMITS;
      const result = await page.webContents.executeJavaScript(inspectExpression(onForm, current.description, submit), true);
      if (!result || typeof result !== 'object') return;
      const token = normalizeToken(result.token);
      if (token) {
        current.finished = true;
        deps.writeClipboard(token);
        deps.onCaptured(token);
        finish('captured');
        const pageId = current.pageId;
        if (deps.closePage) Promise.resolve(deps.closePage(pageId)).catch(() => { /* already closed */ });
        return;
      }
      if (kind === 'token-form') {
        current.reachedForm = true;
        if (result.submitted === true) {
          current.submits += 1;
          current.formReadyAt = 0;
          current.status = 'generating-token';
        } else {
          if (result.form?.ready === true && !current.formReadyAt) current.formReadyAt = now();
          if (result.form?.ready !== true) current.formReadyAt = 0;
          current.status = 'review-token';
        }
      } else if (current.reachedForm) {
        current.status = 'waiting-for-token';
      } else if (result.signedIn === true
        && current.navigations < MAX_NAVIGATIONS
        && now() - current.lastNavigationAt >= NAVIGATION_GAP_MS) {
        // Signed in but GitHub dropped the return_to (SSO, device check, a
        // dashboard landing): take the user to the prefilled token page once
        // per few seconds, and never again after they reached the form.
        current.navigations += 1;
        current.lastNavigationAt = now();
        current.status = 'opening-token-page';
        await page.webContents.loadURL(tokenCreationUrl(current.description));
      } else {
        current.status = result.signedIn === true ? 'opening-token-page' : 'waiting-for-login';
      }
    } catch {
      // Redirects and GitHub's Turbo navigations interrupt scripts while the
      // user signs in. Keep polling until the next stable page.
    } finally {
      current.scanning = false;
    }
  }

  function start() {
    stop();
    const description = uniqueDescription(new Date(now()), deps.random);
    const page = deps.createPage(tokenCreationUrl(description));
    flow = {
      pageId: page.id,
      description,
      status: 'waiting-for-login',
      expiresAt: now() + TTL_MS,
      scanning: false,
      finished: false,
      reachedForm: false,
      formReadyAt: 0,
      submits: 0,
      navigations: 0,
      lastNavigationAt: 0,
    };
    timer = setTimer(() => { void scan(); }, POLL_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function running() {
    return Boolean(flow && !flow.finished);
  }

  function response() {
    const status = flow?.status || 'idle';
    return { ok: true, status, message: MESSAGES[status] || MESSAGES.idle };
  }

  return { start, stop, scan, running, response };
}

module.exports = {
  DESCRIPTION,
  ORIGIN,
  POLL_MS,
  SCOPES,
  TOKEN_PATTERN,
  classifyUrl,
  createGithubPatWatcher,
  inspectExpression,
  inspectGithubTokenPage,
  normalizeToken,
  tokenCreationUrl,
  uniqueDescription,
};
