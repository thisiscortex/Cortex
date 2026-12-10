// Fixed, product-scoped credential capture for Postiz provider setup pages.
//
// This deliberately does not expose arbitrary JavaScript execution to the
// renderer. Each provider has an allowlisted console origin and a fixed set of
// environment keys/labels. Captured values are returned to the configuration
// form for review; the browser controller never persists them.

const PROVIDERS = Object.freeze({
  facebook: {
    openUrl: 'https://developers.facebook.com/apps/',
    origins: ['https://developers.facebook.com'],
    fields: {
      FACEBOOK_APP_ID: ['app id', 'application id'],
      FACEBOOK_APP_SECRET: ['app secret', 'application secret'],
    },
  },
  instagram: {
    openUrl: 'https://developers.facebook.com/apps/',
    origins: ['https://developers.facebook.com'],
    fields: {
      FACEBOOK_APP_ID: ['app id', 'application id'],
      FACEBOOK_APP_SECRET: ['app secret', 'application secret'],
    },
  },
  x: {
    openUrl: 'https://console.x.com/',
    origins: ['https://console.x.com', 'https://developer.twitter.com'],
    fields: {
      X_API_KEY: ['consumer key', 'api key'],
      X_API_SECRET: ['consumer secret', 'api key secret', 'api secret'],
    },
  },
  linkedin: {
    openUrl: 'https://www.linkedin.com/developers/apps',
    origins: ['https://www.linkedin.com'],
    fields: {
      LINKEDIN_CLIENT_ID: ['client id'],
      LINKEDIN_CLIENT_SECRET: ['primary client secret', 'client secret'],
    },
  },
  youtube: {
    openUrl: 'https://console.cloud.google.com/apis/credentials',
    origins: ['https://console.cloud.google.com'],
    fields: {
      YOUTUBE_CLIENT_ID: ['client id'],
      YOUTUBE_CLIENT_SECRET: ['client secret'],
    },
  },
  tiktok: {
    openUrl: 'https://developers.tiktok.com/apps/',
    origins: ['https://developers.tiktok.com'],
    fields: {
      TIKTOK_CLIENT_ID: ['client key', 'client id'],
      TIKTOK_CLIENT_SECRET: ['client secret'],
    },
  },
  whop: {
    openUrl: 'https://whop.com/dashboard/developer/',
    origins: ['https://whop.com', 'https://dash.whop.com'],
    fields: {
      WHOP_CLIENT_ID: ['client id', 'app id', 'application id'],
    },
  },
});

// Keep this synchronized with Postiz's FacebookProvider.scopes. These are
// product-owned constants rather than renderer input so the native helper can
// never be used to enable an arbitrary Meta permission.
const POSTIZ_FACEBOOK_PERMISSIONS = Object.freeze([
  'pages_show_list',
  'business_management',
  'pages_manage_posts',
  'pages_manage_engagement',
  'pages_read_engagement',
  'read_insights',
]);

const POSTIZ_INSTAGRAM_PERMISSIONS = Object.freeze([
  'instagram_basic',
  'pages_show_list',
  'pages_read_engagement',
  'business_management',
  'instagram_content_publish',
  'instagram_manage_comments',
  'instagram_manage_insights',
]);

function providerConfig(provider) {
  return PROVIDERS[String(provider || '').trim().toLowerCase()] || null;
}

function capturePlan(provider) {
  const config = providerConfig(provider);
  if (!config) return null;
  const origins = [...config.origins];
  return { openUrl: config.openUrl, origins, fields: config.fields };
}

function pageOriginAllowed(rawUrl, plan) {
  try {
    return plan.origins.includes(new URL(String(rawUrl || '')).origin);
  } catch {
    return false;
  }
}

// Serialized into the page's main world by captureExpression(). Keep this
// function self-contained: it cannot close over module state.
function scanCredentialFields(fields) {
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const folded = (value) => clean(value).toLowerCase().replace(/[:：]\s*$/, '');
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const usable = (value) => {
    const text = clean(value);
    if (!text || text.length < 6 || text.length > 4096) return '';
    if (/\s/.test(text)) return '';
    if (/[•*]{3,}/.test(text)) return '';
    if (/^(show|hide|copy|copied|reveal|reset|regenerate|secret|token|client id|client secret|app id|app secret)$/i.test(text)) return '';
    return text;
  };
  const valuesFor = (element) => [
    element?.value,
    element?.getAttribute?.('value'),
    element?.getAttribute?.('aria-valuetext'),
    element?.getAttribute?.('aria-value'),
    element?.textContent,
  ].map(usable).filter(Boolean);
  const controls = Array.from(document.querySelectorAll('input, textarea, [role="textbox"], code, pre'))
    .filter(visible);
  const allElements = Array.from(document.body?.querySelectorAll('*') || []);
  const result = {};

  for (const [key, aliases] of Object.entries(fields || {})) {
    const wanted = aliases.map(folded);
    let found = '';

    for (const control of controls) {
      const labelText = folded([
        control.getAttribute?.('aria-label'),
        control.getAttribute?.('placeholder'),
        control.closest?.('label')?.innerText,
        control.parentElement?.innerText,
        control.parentElement?.parentElement?.innerText,
      ].filter(Boolean).join(' '));
      if (!wanted.some((label) => labelText.includes(label))) continue;
      found = valuesFor(control)[0] || '';
      if (found) break;
    }

    if (!found) {
      for (let index = 0; index < allElements.length; index += 1) {
        const labelElement = allElements[index];
        if (!visible(labelElement)) continue;
        const labelText = folded(labelElement.innerText || labelElement.textContent);
        if (!wanted.some((label) => labelText === label || (labelText.includes(label) && labelText.length <= label.length + 48))) continue;
        for (let next = index + 1; next < Math.min(allElements.length, index + 70); next += 1) {
          const candidate = allElements[next];
          if (!visible(candidate)) continue;
          const isControl = candidate.matches?.('input, textarea, [role="textbox"], code, pre');
          const isSmallLeaf = candidate.children?.length === 0 && clean(candidate.textContent).length <= 4096;
          if (!isControl && !isSmallLeaf) continue;
          found = valuesFor(candidate)[0] || '';
          if (found) break;
        }
        if (found) break;
      }
    }

    if (found) result[key] = found;
  }
  return result;
}

function captureExpression(plan) {
  return `(${scanCredentialFields.toString()})(${JSON.stringify(plan.fields)})`;
}

// Facebook's developer console hides App Secret behind a Show/password step
// and moves through several SPA routes. This is the Postiz-relevant subset of
// the reference extension's facebook-app-helper flow: guide app selection,
// move a selected app to Basic Settings, click Show, and capture App ID/Secret.
// Graph Explorer token/Page selection are intentionally excluded because they
// are not Postiz environment fields.
function scanFacebookAppSettings(
  preferredAppId,
  allowShowClick,
  permissionsReady,
  permissionAttempts,
  requiredPermissions,
  providerLabel,
  appIdKey,
  appSecretKey,
  permissionSurface,
) {
  const path = window.location.pathname || '/';
  const cleanId = (value) => String(value || '').trim().match(/^\d{6,}$/)?.[0] || '';
  const pathAppId = path.match(/\/apps\/(\d{6,})(?:\/|$)/)?.[1] || '';
  const bodyText = String(document.body?.innerText || '');
  const bodyAppId = bodyText.match(/App ID\s*:?\s*(\d{6,})/i)?.[1] || '';
  const preferredId = cleanId(preferredAppId);
  const appId = preferredId || pathAppId || bodyAppId;
  const settingsUrl = (id) => `https://developers.facebook.com/apps/${encodeURIComponent(id)}/settings/basic?locale=en_US`;
  const permissionsUrl = (id) => permissionSurface === 'instagram-app-review'
    ? `https://developers.facebook.com/apps/${encodeURIComponent(id)}/use_cases/customize/permissions/?use_case_enum=INSTAGRAM_BUSINESS&selected_tab=permissions&product_route=use_cases`
    : `https://developers.facebook.com/apps/${encodeURIComponent(id)}/use_cases/customize/?use_case_enum=PAGES_API&selected_tab=permissions&product_route=use_cases`;
  const attemptedPermissions = new Set(Array.isArray(permissionAttempts) ? permissionAttempts : []);
  const permissions = Array.isArray(requiredPermissions) ? requiredPermissions : [];
  const permissionNavigationKey = '__meta_permission_navigation__';
  const instagramUseCaseKey = '__instagram_use_case__';
  const instagramPermissionsTabKey = '__instagram_permissions_tab__';
  const onInstagramUseCasesHome = permissionSurface === 'instagram-app-review'
    && /\/use_cases\/?$/.test(path);
  const onInstagramUseCaseCustomize = permissionSurface === 'instagram-app-review'
    && path.includes('/use_cases/customize');
  const onPermissionsPage = permissionSurface === 'instagram-app-review'
    ? path.includes('/use_cases/customize/permissions')
      || path.includes('/app-review/permissions')
      || (path.includes('/use_cases/customize') && window.location.search.includes('selected_tab=permissions'))
    : path.includes('/use_cases/customize');
  const label = String(providerLabel || 'Facebook');
  const idKey = String(appIdKey || 'FACEBOOK_APP_ID');
  const secretKey = String(appSecretKey || 'FACEBOOK_APP_SECRET');
  const appIdValue = (id) => ({ [idKey]: id });
  // Return the one-shot state to Electron before a navigation or SPA click can
  // destroy this execution context. Electron records the latch synchronously;
  // the scheduled action then runs without a poll racing it.
  const navigateAfterReturn = (url) => window.setTimeout(() => window.location.assign(url), 0);
  const clickAfterReturn = (element) => window.setTimeout(() => element?.click?.(), 0);

  const overlayId = 'cortex-postiz-meta-helper';
  let overlay = document.getElementById(overlayId);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText = [
      'position:fixed', 'right:14px', 'top:14px', 'z-index:2147483647',
      'width:min(350px,calc(100vw - 28px))', 'box-sizing:border-box',
      'padding:12px 14px', 'border-radius:9px', 'background:#f7f7f4',
      'color:#202431', 'font:13px/1.4 Inter,Arial,sans-serif',
      'box-shadow:0 16px 44px rgba(0,0,0,.28)',
      'border:1px solid rgba(15,23,42,.1)', 'pointer-events:none',
    ].join(';');
    (document.documentElement || document.body)?.appendChild(overlay);
  }
  const showStatus = (title, detail) => {
    if (!overlay) return;
    overlay.replaceChildren();
    const badge = document.createElement('div');
    badge.textContent = 'CORTEX · POSTIZ';
    badge.style.cssText = 'font-size:10px;font-weight:800;letter-spacing:1.6px;color:#18439a;margin-bottom:7px';
    const heading = document.createElement('div');
    heading.textContent = title;
    heading.style.cssText = 'font-size:15px;font-weight:800;margin-bottom:5px';
    const body = document.createElement('div');
    body.textContent = detail;
    body.style.cssText = 'font-size:12px;color:#4b5565;white-space:pre-line';
    overlay.append(badge, heading, body);
  };

  if (/^\/apps\/?$/.test(path)) {
    if (preferredId) {
      showStatus(`Checking ${label} permissions`, 'App found. Opening the permission setup…');
      navigateAfterReturn(permissionsUrl(preferredId));
      return {
        status: 'opening-permissions',
        values: appIdValue(preferredId),
        permissionClicked: permissionNavigationKey,
      };
    }
    const ids = [...new Set(Array.from(document.querySelectorAll('a[href*="/apps/"]'))
      .map((link) => link.href.match(/\/apps\/(\d{6,})(?:\/|$)/)?.[1] || '')
      .filter(Boolean))];
    if (ids.length === 1) {
      navigateAfterReturn(permissionsUrl(ids[0]));
      return {
        status: 'opening-permissions',
        values: appIdValue(ids[0]),
        permissionClicked: permissionNavigationKey,
      };
    }
    if (ids.length === 0) {
      showStatus(
        `Create a Meta app for ${label}`,
        'No apps were found. Click Create App and complete Meta’s app wizard; Cortex will keep watching and continue after the new app opens.',
      );
      return { status: 'waiting-for-app-creation', values: {} };
    }
    showStatus(
      `${label} credential helper`,
      `Choose the Meta app you want to connect to ${label}. Cortex will verify its Postiz permissions before opening Basic Settings.`,
    );
    return { status: 'waiting-for-app', values: {} };
  }

  if (appId && permissionsReady !== true && onInstagramUseCasesHome) {
    const visible = (element) => {
      if (!element || typeof element.getBoundingClientRect !== 'function') return false;
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const textOf = (element) => String(
      element?.innerText || element?.textContent || element?.getAttribute?.('aria-label') || '',
    ).replace(/\s+/g, ' ').trim();
    const title = Array.from(document.querySelectorAll('h1, h2, h3, h4, span, div'))
      .filter(visible)
      .find((element) => /^manage messaging (?:and|&) content on instagram$/i.test(textOf(element)));
    let customizeButton = null;
    for (let container = title, depth = 0; container && depth < 8; depth += 1, container = container.parentElement) {
      customizeButton = Array.from(container.querySelectorAll?.('button, [role="button"], a') || [])
        .filter(visible)
        .find((element) => /^customi[sz]e$/i.test(textOf(element))) || null;
      if (customizeButton) break;
    }
    if (customizeButton && !customizeButton.disabled && !attemptedPermissions.has(instagramUseCaseKey)) {
      clickAfterReturn(customizeButton);
      showStatus('Opening Instagram use case', 'Cortex clicked Customize once and is waiting for Meta to open its permission settings.');
      return {
        status: 'opening-instagram-use-case',
        values: appIdValue(appId),
        permissionClicked: instagramUseCaseKey,
      };
    }
    showStatus(
      'Instagram use case required',
      'Select or add “Manage messaging and content on Instagram”. Cortex is paused on this page and will not reload it.',
    );
    return { status: 'waiting-for-instagram-use-case', values: appIdValue(appId) };
  }

  if (appId && permissionsReady !== true && onInstagramUseCaseCustomize && !onPermissionsPage) {
    if (!attemptedPermissions.has(instagramPermissionsTabKey)) {
      const permissionTabUrl = new URL(window.location.href);
      permissionTabUrl.searchParams.set('selected_tab', 'permissions');
      if (!permissionTabUrl.searchParams.has('product_route')) {
        permissionTabUrl.searchParams.set('product_route', 'use_cases');
      }
      navigateAfterReturn(permissionTabUrl.toString());
      showStatus('Opening Instagram permissions', 'Cortex is opening the Permissions and features tab once and waiting for Meta to load it.');
      return {
        status: 'opening-instagram-permissions',
        values: appIdValue(appId),
        permissionClicked: instagramPermissionsTabKey,
      };
    }
    showStatus(
      'Open Instagram permissions',
      'Meta did not keep the Permissions tab URL. Cortex is paused and will not reload the page; open Permissions and features manually to continue.',
    );
    return { status: 'waiting-for-instagram-permissions-tab', values: appIdValue(appId) };
  }

  if (appId && permissionsReady !== true && !onPermissionsPage) {
    if (attemptedPermissions.has(permissionNavigationKey)) {
      showStatus(
        `Waiting for ${label} permission setup`,
        'Meta redirected to an unexpected setup page. Cortex is paused here to avoid a reload loop; open Permissions and features to continue.',
      );
      return { status: 'waiting-for-permission-page', values: appIdValue(appId) };
    }
    showStatus(`Checking ${label} permissions`, 'Opening the permission setup…');
    navigateAfterReturn(permissionsUrl(appId));
    return {
      status: 'opening-permissions',
      values: appIdValue(appId),
      permissionClicked: permissionNavigationKey,
    };
  }

  if (appId && permissionsReady !== true && onPermissionsPage) {
    if (permissions.length === 0) {
      showStatus(
        `${label} permissions unavailable`,
        'Cortex did not receive its fixed Postiz permission list, so it will not continue to credential capture.',
      );
      return { status: 'permission-check-error', values: appIdValue(appId) };
    }
    const visible = (element) => {
      if (!element || typeof element.getBoundingClientRect !== 'function') return false;
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const normalizedText = (element) => String(
      element?.innerText || element?.textContent || element?.getAttribute?.('aria-label') || '',
    ).replace(/\s+/g, ' ').trim();
    const controlsIn = (container) => Array.from(container?.querySelectorAll?.('button, [role="button"], [role="switch"], input[type="checkbox"]') || [])
      .filter(visible);
    const isPermissionControl = (control) => {
      const text = normalizedText(control);
      return /^(add|add permission|enable|remove|added|enabled|included|request advanced access)$/i.test(text)
        || control.getAttribute?.('role') === 'switch'
        || control.matches?.('input[type="checkbox"]');
    };
    const findPermissionRow = (permission) => {
      const labels = Array.from(document.querySelectorAll('span, div, p, code'))
        .filter(visible)
        .filter((element) => normalizedText(element) === permission);
      for (const label of labels) {
        let candidate = label;
        for (let depth = 0; candidate && depth < 7; depth += 1, candidate = candidate.parentElement) {
          if (controlsIn(candidate).some(isPermissionControl)) return candidate;
        }
      }
      return null;
    };
    const missing = [];
    const pending = [];
    for (const permission of permissions) {
      const row = findPermissionRow(permission);
      if (!row) {
        missing.push(permission);
        continue;
      }
      const controls = controlsIn(row);
      const enabled = controls.some((control) => {
        const text = normalizedText(control);
        return control.checked === true
          || control.getAttribute?.('aria-checked') === 'true'
          || /^(remove|added|enabled|included)$/i.test(text);
      }) || /\b(added|enabled|included|ready for testing|ready to use|standard access)\b/i.test(normalizedText(row));
      if (enabled) continue;
      const addControl = controls.find((control) => {
        const text = normalizedText(control);
        return /^(add|add permission|enable)$/i.test(text)
          || (control.getAttribute?.('role') === 'switch' && control.getAttribute?.('aria-checked') === 'false')
          || (control.matches?.('input[type="checkbox"]') && control.checked === false);
      });
      if (addControl && !addControl.disabled && !attemptedPermissions.has(permission)) {
        clickAfterReturn(addControl);
        showStatus(
          `Enabling ${label} permissions`,
          `Cortex clicked ${permission} once. Waiting for Meta to confirm it before continuing.`,
        );
        return {
          status: 'enabling-permission',
          values: appIdValue(appId),
          permissionClicked: permission,
        };
      }
      pending.push(permission);
    }
    if (missing.length === 0 && pending.length === 0) {
      showStatus(`${label} permissions ready`, 'All Postiz permissions are enabled. Opening Basic Settings…');
      return { status: 'permissions-ready', permissionsReady: true, values: appIdValue(appId) };
    }
    const unresolved = [...missing, ...pending];
    showStatus(
      `Waiting for ${label} permissions`,
      `Cortex is waiting for Meta to confirm: ${unresolved.join(', ')}. Any permission control is clicked at most once.`,
    );
    return { status: 'waiting-for-permissions', values: appIdValue(appId) };
  }

  if (appId && !path.includes('/settings/basic')) {
    showStatus(`${label} credential helper`, 'Opening Basic Settings…');
    navigateAfterReturn(settingsUrl(appId));
    return { status: 'opening-settings', values: appIdValue(appId) };
  }

  const values = {};
  if (appId) values[idKey] = appId;
  if (path.includes('/settings/basic')) {
    const passwordInput = Array.from(document.querySelectorAll('input[type="password"]')).find((element) => {
      const rect = element.getBoundingClientRect?.();
      const style = window.getComputedStyle(element);
      return rect && rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    });
    if (passwordInput) {
      showStatus(
        'Password confirmation required',
        'Enter your Facebook password in the dialog and click Confirm. Cortex will pause here and continue automatically after the dialog closes.',
      );
      return { status: 'waiting-for-password', values };
    }
  }

  const secret = Array.from(document.querySelectorAll('input, textarea, span, div, code'))
    .flatMap((element) => [element.value, element.textContent, element.getAttribute?.('value')])
    .map((value) => String(value || '').match(/\b[a-f0-9]{32}\b/i)?.[0] || '')
    .find(Boolean) || '';
  if (secret) values[secretKey] = secret;

  if (appId && secret) {
    showStatus(`${label} credentials captured`, 'Returning to the Postiz configuration with the captured values…');
    return { status: 'completed', values };
  }

  if (path.includes('/settings/basic')) {
    const showButton = Array.from(document.querySelectorAll('button, [role="button"]')).find((element) => {
      const text = String(element.innerText || element.textContent || element.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim();
      return /^show$/i.test(text) || /^show app secret$/i.test(text);
    });
    if (showButton && !showButton.disabled && allowShowClick === true) {
      clickAfterReturn(showButton);
      showStatus(
        'Password confirmation required',
        'Cortex clicked Show once. Enter your Facebook password and click Confirm; Cortex will not click Show again while it waits.',
      );
      return { status: 'waiting-for-password', values, showClicked: true };
    }
    showStatus(
      'Waiting for App Secret',
      allowShowClick === true
        ? 'Cortex is waiting for Facebook’s Show control. It will click only once, then pause for your password confirmation.'
        : 'Cortex already clicked Show once and is waiting. Enter and submit your password; the helper will continue only after Facebook reveals the secret.',
    );
    return { status: 'waiting-for-secret', values };
  }

  showStatus(`${label} credential helper`, 'Open an app from the Apps list to continue.');
  return { status: 'waiting-for-app', values };
}

function facebookCaptureExpression(preferredAppId, allowShowClick = true, permissionsReady = false, permissionAttempts = []) {
  return `(${scanFacebookAppSettings.toString()})(${JSON.stringify(String(preferredAppId || ''))},${allowShowClick === true ? 'true' : 'false'},${permissionsReady === true ? 'true' : 'false'},${JSON.stringify(Array.isArray(permissionAttempts) ? permissionAttempts : [])},${JSON.stringify(POSTIZ_FACEBOOK_PERMISSIONS)},"Facebook","FACEBOOK_APP_ID","FACEBOOK_APP_SECRET","pages-use-case")`;
}

function instagramCaptureExpression(preferredAppId, allowShowClick = true, permissionsReady = false, permissionAttempts = []) {
  return `(${scanFacebookAppSettings.toString()})(${JSON.stringify(String(preferredAppId || ''))},${allowShowClick === true ? 'true' : 'false'},${permissionsReady === true ? 'true' : 'false'},${JSON.stringify(Array.isArray(permissionAttempts) ? permissionAttempts : [])},${JSON.stringify(POSTIZ_INSTAGRAM_PERMISSIONS)},"Instagram","FACEBOOK_APP_ID","FACEBOOK_APP_SECRET","instagram-app-review")`;
}

// X's console is a SPA with account/app navigation and several unrelated key
// families on the same screen. A generic label scan can mistake OAuth 2.0 or
// access-token values for Postiz's OAuth 1.0 API Key/Secret, so this fixed
// helper scopes navigation and capture to the selected app's Keys and Tokens
// page. It never regenerates credentials: regeneration invalidates the old pair
// and remains an explicit user action.
function scanXAppSettings(actionAttempts) {
  const attempted = new Set(Array.isArray(actionAttempts) ? actionAttempts : []);
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const folded = (value) => clean(value).toLowerCase().replace(/[&]/g, 'and');
  const path = window.location.pathname || '/';
  const origin = window.location.origin;
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none'
      && style.visibility !== 'hidden' && Number(style.opacity || '1') > 0;
  };
  const validCredential = (value) => {
    const text = clean(value);
    if (!text || text.length < 10 || text.length > 4096 || /[•*]{3,}/.test(text)) return '';
    if (/\s/.test(text) || !/^[A-Za-z0-9._~:-]+$/.test(text)) return '';
    if (/^(show|hide|copy|copied|regenerate|generated|revoke|api key|api secret|api key secret|consumer key|consumer secret)$/i.test(text)) return '';
    return text;
  };
  const overlayId = 'cortex-postiz-x-helper';
  let overlay = document.getElementById(overlayId);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText = [
      'position:fixed', 'right:14px', 'top:14px', 'z-index:2147483647',
      'width:min(360px,calc(100vw - 28px))', 'box-sizing:border-box',
      'padding:12px 14px', 'border-radius:9px', 'background:#f7f7f4',
      'color:#202431', 'font:13px/1.4 Inter,Arial,sans-serif',
      'box-shadow:0 16px 44px rgba(0,0,0,.28)',
      'border:1px solid rgba(15,23,42,.1)', 'pointer-events:none',
    ].join(';');
    (document.documentElement || document.body)?.appendChild(overlay);
  }
  const showStatus = (title, detail) => {
    if (!overlay) return;
    overlay.replaceChildren();
    const badge = document.createElement('div');
    badge.textContent = 'CORTEX · POSTIZ';
    badge.style.cssText = 'font-size:10px;font-weight:800;letter-spacing:1.6px;color:#18439a;margin-bottom:7px';
    const heading = document.createElement('div');
    heading.textContent = title;
    heading.style.cssText = 'font-size:15px;font-weight:800;margin-bottom:5px';
    const body = document.createElement('div');
    body.textContent = detail;
    body.style.cssText = 'font-size:12px;color:#4b5565;white-space:pre-line';
    overlay.append(badge, heading, body);
  };
  const navigateAfterReturn = (url) => window.setTimeout(() => window.location.assign(url), 0);
  const clickAfterReturn = (element) => window.setTimeout(() => {
    if (!element || !visible(element)) return;
    element.scrollIntoView?.({ block: 'center', inline: 'center' });
    element.focus?.();
    const rect = element.getBoundingClientRect();
    const eventInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    if (typeof PointerEvent !== 'undefined') {
      element.dispatchEvent(new PointerEvent('pointerdown', eventInit));
      element.dispatchEvent(new PointerEvent('pointerup', eventInit));
    }
    element.dispatchEvent(new MouseEvent('mousedown', eventInit));
    element.dispatchEvent(new MouseEvent('mouseup', eventInit));
    element.click?.();
  }, 0);
  const elementText = (element) => clean([...new Set([
    element?.innerText,
    element?.textContent,
    element?.getAttribute?.('aria-label'),
    element?.getAttribute?.('title'),
  ].filter(Boolean))].join(' '));
  const actionElements = () => Array.from(document.querySelectorAll('button, [role="button"], a[href]')).filter(visible);
  const appIdFromUrl = (href) => {
    try {
      return new URL(href, window.location.href).pathname.match(/^\/accounts\/\d+\/apps\/(\d+)/)?.[1] || '';
    } catch {
      return '';
    }
  };
  const appLinksById = new Map(Array.from(document.querySelectorAll('a[href]'))
    .filter(visible)
    .map((link) => [appIdFromUrl(link.href), link])
    .filter(([appId]) => Boolean(appId)));
  const appLinks = [...appLinksById.values()];
  const accountId = path.match(/^\/accounts\/(\d+)/)?.[1] || '';
  const isAppsPage = /^\/accounts\/\d+\/apps\/?$/.test(path);
  const isAppPage = /^\/accounts\/\d+\/apps\/\d+/.test(path);

  const valuesFromControl = (element) => [
    element?.value,
    element?.getAttribute?.('value'),
    element?.getAttribute?.('aria-valuetext'),
    element?.innerText,
    element?.textContent,
  ].map(validCredential).filter(Boolean);
  const credentialNearLabels = (labels, excludedLabels = []) => {
    const wanted = labels.map(folded);
    const excluded = excludedLabels.map(folded);
    const controls = Array.from(document.querySelectorAll('input, textarea, code, pre, [role="textbox"]')).filter(visible);
    for (const control of controls) {
      const context = folded([
        control.getAttribute?.('aria-label'),
        control.getAttribute?.('placeholder'),
        control.closest?.('label')?.innerText,
        control.parentElement?.innerText,
      ].filter(Boolean).join(' '));
      if (excluded.some((label) => context === label || context.startsWith(`${label} `))) continue;
      if (!wanted.some((label) => context === label || context.startsWith(`${label} `))) continue;
      const found = valuesFromControl(control)[0] || '';
      if (found) return found;
    }

    const labelsOnPage = Array.from(document.querySelectorAll('label, h1, h2, h3, h4, p, span, div'))
      .filter(visible)
      .filter((element) => wanted.includes(folded(elementText(element))));
    for (const labelElement of labelsOnPage) {
      let row = labelElement;
      for (let depth = 0; row && depth < 6; depth += 1, row = row.parentElement) {
        const rect = row.getBoundingClientRect?.();
        if (!rect || rect.height > 220) continue;
        const candidates = Array.from(row.querySelectorAll?.('input, textarea, code, pre, [role="textbox"], span, div') || [])
          .filter(visible)
          .filter((element) => element !== labelElement)
          .flatMap(valuesFromControl);
        if (candidates.length) return candidates[0];
      }
    }

    const lines = String(document.body?.innerText || '').split(/\n+/).map(clean).filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) {
      if (!wanted.includes(folded(lines[index]))) continue;
      for (let next = index + 1; next < Math.min(lines.length, index + 5); next += 1) {
        const found = validCredential(lines[next]);
        if (found) return found;
      }
    }
    return '';
  };
  const credentials = () => ({
    apiKey: credentialNearLabels(
      ['Consumer Key', 'API Key'],
      ['Consumer Secret', 'API Key Secret', 'API Secret', 'Consumer Key Secret'],
    ),
    apiSecret: credentialNearLabels(['Consumer Secret', 'API Key Secret', 'API Secret', 'Consumer Key Secret']),
  });
  const valuesFor = ({ apiKey, apiSecret }) => ({
    ...(apiKey ? { X_API_KEY: apiKey } : {}),
    ...(apiSecret ? { X_API_SECRET: apiSecret } : {}),
  });

  if (origin === 'https://developer.twitter.com') {
    if (!attempted.has('open-console')) {
      showStatus('Opening the X Developer Console', 'Cortex is switching from the legacy developer site to console.x.com…');
      navigateAfterReturn('https://console.x.com/');
      return { status: 'opening-console', values: {}, actionAttempted: 'open-console' };
    }
    showStatus('Open the X Developer Console', 'Open console.x.com to continue. Cortex will not redirect repeatedly.');
    return { status: 'waiting-for-console', values: {} };
  }

  if (/\b(sign in|log in)\b/i.test(String(document.body?.innerText || '')) && !accountId) {
    showStatus('Sign in to X Developer Console', 'Complete sign-in. Cortex will continue automatically when your developer account opens.');
    return { status: 'waiting-for-login', values: {} };
  }

  if (accountId && !isAppsPage && !isAppPage) {
    const actionKey = `open-apps:${accountId}`;
    if (!attempted.has(actionKey)) {
      const destination = `https://console.x.com/accounts/${encodeURIComponent(accountId)}/apps`;
      showStatus('Opening X apps', 'Cortex is opening the app list for this developer account…');
      navigateAfterReturn(destination);
      return { status: 'opening-apps', values: {}, actionAttempted: actionKey };
    }
    showStatus('Open Apps', 'Cortex already tried this navigation once. Open Apps from the X console sidebar to continue.');
    return { status: 'waiting-for-apps', values: {} };
  }

  if (isAppsPage) {
    if (appLinks.length === 1) {
      const appId = appIdFromUrl(appLinks[0].href);
      const actionKey = `open-app:${appId}`;
      if (!attempted.has(actionKey)) {
        showStatus('Opening your X app', 'One app was found. Cortex is opening its credentials…');
        navigateAfterReturn(appLinks[0].href);
        return { status: 'opening-app', values: {}, actionAttempted: actionKey };
      }
      showStatus('Open your X app', 'Cortex already tried to open the only app once. Open it manually if X kept you on this page.');
      return { status: 'waiting-for-app-selection', values: {} };
    }
    if (appLinks.length > 1) {
      showStatus('Choose an X app', 'You have multiple apps. Open the app you want to connect to Postiz; Cortex will capture only that app’s OAuth 1.0 credentials.');
      return { status: 'waiting-for-app-selection', values: {} };
    }
    showStatus('Create an X app', 'No apps were found. Create an app in X Developer Console, then leave it open; Cortex will continue automatically.');
    return { status: 'waiting-for-app-creation', values: {} };
  }

  if (!isAppPage) {
    showStatus('Open an X app', 'Open Apps in X Developer Console and choose the app you want to connect to Postiz.');
    return { status: 'waiting-for-app', values: {} };
  }

  let captured = credentials();
  let values = valuesFor(captured);
  if (captured.apiKey && captured.apiSecret) {
    showStatus('X credentials captured', 'Returning to the Postiz configuration with the API Key and API Secret…');
    return { status: 'completed', values };
  }

  const bodyText = folded(document.body?.innerText || '');
  const onKeysSurface = /\b(keys and tokens|oauth 1(?:\.0)? keys|consumer key|api key secret)\b/.test(bodyText);
  if (!onKeysSurface) {
    const keysControl = actionElements().find((element) => /^(keys (?:and|&) tokens|keys and tokens)$/i.test(elementText(element)));
    if (keysControl && !attempted.has('open-keys-and-tokens')) {
      showStatus('Opening Keys and Tokens', 'Cortex is opening the OAuth 1.0 credential page once…');
      clickAfterReturn(keysControl);
      return { status: 'opening-keys-and-tokens', values, actionAttempted: 'open-keys-and-tokens' };
    }
    showStatus('Open Keys and Tokens', 'Open the app’s Keys and Tokens tab. Cortex is paused and will not click the navigation repeatedly.');
    return { status: 'waiting-for-keys-page', values };
  }

  const showButtons = actionElements().filter((element) => /^show$/i.test(elementText(element)));
  const oauth1Show = showButtons.map((element) => {
    let score = 0;
    let ancestor = element;
    for (let depth = 0; ancestor && depth < 7; depth += 1, ancestor = ancestor.parentElement) {
      const text = folded(ancestor.innerText || ancestor.textContent || '');
      score = Math.max(score,
        (text.includes('consumer key') || text.includes('api key') ? 80 : 0)
        + (text.includes('oauth 1') ? 50 : 0)
        - (text.includes('oauth 2') ? 90 : 0)
        - (text.includes('access token') ? 70 : 0)
        - (text.includes('bearer token') ? 90 : 0));
    }
    return { element, score };
  }).sort((left, right) => right.score - left.score)[0];
  if (oauth1Show?.score > 0 && !attempted.has('show-oauth1-credentials')) {
    showStatus('Revealing X credentials', 'Cortex clicked the OAuth 1.0 Show control once and is waiting for X to reveal the values.');
    clickAfterReturn(oauth1Show.element);
    return { status: 'revealing-credentials', values, actionAttempted: 'show-oauth1-credentials' };
  }

  captured = credentials();
  values = valuesFor(captured);
  if (captured.apiKey && captured.apiSecret) {
    showStatus('X credentials captured', 'Returning to the Postiz configuration with the API Key and API Secret…');
    return { status: 'completed', values };
  }

  const hasRegenerate = actionElements().some((element) => /regenerate/i.test(elementText(element)));
  if (hasRegenerate && !captured.apiSecret) {
    showStatus(
      'API Secret is not available',
      'X displays an existing API Secret only once. To create a new pair, click Regenerate in the OAuth 1.0 API Key section and confirm it yourself. This invalidates the old key pair. Cortex will not regenerate automatically, but it will capture the new values after you confirm.',
    );
    return { status: 'waiting-for-user-regeneration', values };
  }

  showStatus('Waiting for X credentials', 'Cortex is watching the OAuth 1.0 API Key section. Reveal the key pair or complete the credential dialog to continue.');
  return { status: 'waiting-for-credentials', values };
}

function xCaptureExpression(actionAttempts = []) {
  return `(${scanXAppSettings.toString()})(${JSON.stringify(Array.isArray(actionAttempts) ? actionAttempts : [])})`;
}

// LinkedIn renders its Client ID and Primary Client Secret in custom inputs on
// each app's Auth tab. This helper handles the developer portal's SPA routes,
// explicit multi-app selection, and a one-shot non-destructive secret reveal.
// App creation, product requests, redirect changes, and regeneration remain
// manual because they mutate the user's LinkedIn application.
function scanLinkedInAppSettings(actionAttempts) {
  const attempted = new Set(Array.isArray(actionAttempts) ? actionAttempts : []);
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const folded = (value) => clean(value).toLowerCase().replace(/[:：]\s*$/, '');
  const path = window.location.pathname || '/';
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none'
      && style.visibility !== 'hidden' && Number(style.opacity || '1') > 0;
  };
  const validCredential = (value) => {
    const text = clean(value);
    if (!text || text.length < 8 || text.length > 4096 || /[•*]{3,}/.test(text)) return '';
    if (/\s/.test(text) || !/^[A-Za-z0-9._=+\-]+$/.test(text)) return '';
    if (/^(show|reveal|view|copy|copied|regenerate|client id|client secret|primary client secret)$/i.test(text)) return '';
    return text;
  };
  const overlayId = 'cortex-postiz-linkedin-helper';
  let overlay = document.getElementById(overlayId);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText = [
      'position:fixed', 'right:14px', 'top:14px', 'z-index:2147483647',
      'width:min(360px,calc(100vw - 28px))', 'box-sizing:border-box',
      'padding:12px 14px', 'border-radius:9px', 'background:#f7f7f4',
      'color:#202431', 'font:13px/1.4 Inter,Arial,sans-serif',
      'box-shadow:0 16px 44px rgba(0,0,0,.28)',
      'border:1px solid rgba(15,23,42,.1)', 'pointer-events:none',
    ].join(';');
    (document.documentElement || document.body)?.appendChild(overlay);
  }
  const showStatus = (title, detail) => {
    if (!overlay) return;
    overlay.replaceChildren();
    const badge = document.createElement('div');
    badge.textContent = 'CORTEX · POSTIZ';
    badge.style.cssText = 'font-size:10px;font-weight:800;letter-spacing:1.6px;color:#0a66c2;margin-bottom:7px';
    const heading = document.createElement('div');
    heading.textContent = title;
    heading.style.cssText = 'font-size:15px;font-weight:800;margin-bottom:5px';
    const body = document.createElement('div');
    body.textContent = detail;
    body.style.cssText = 'font-size:12px;color:#4b5565;white-space:pre-line';
    overlay.append(badge, heading, body);
  };
  const navigateAfterReturn = (url) => window.setTimeout(() => window.location.assign(url), 0);
  const clickAfterReturn = (element) => window.setTimeout(() => {
    if (!element || !visible(element)) return;
    element.scrollIntoView?.({ block: 'center', inline: 'center' });
    element.focus?.();
    const rect = element.getBoundingClientRect();
    const eventInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    if (typeof PointerEvent !== 'undefined') {
      element.dispatchEvent(new PointerEvent('pointerdown', eventInit));
      element.dispatchEvent(new PointerEvent('pointerup', eventInit));
    }
    element.dispatchEvent(new MouseEvent('mousedown', eventInit));
    element.dispatchEvent(new MouseEvent('mouseup', eventInit));
    element.click?.();
  }, 0);
  const elementText = (element) => clean([...new Set([
    element?.innerText,
    element?.textContent,
    element?.getAttribute?.('aria-label'),
    element?.getAttribute?.('title'),
  ].filter(Boolean))].join(' '));
  const appBase = (href) => {
    try {
      const url = new URL(href, window.location.href);
      const match = url.pathname.match(/^(\/developers\/apps\/[^/?#]+)/i);
      if (!match || /\/developers\/apps\/(?:new|create)(?:\/|$)/i.test(url.pathname)) return '';
      return `https://www.linkedin.com${match[1]}`;
    } catch {
      return '';
    }
  };
  const appLinksByBase = new Map(Array.from(document.querySelectorAll('a[href*="/developers/apps/"]'))
    .filter(visible)
    .map((link) => [appBase(link.href), link])
    .filter(([base]) => Boolean(base)));
  const appLinks = [...appLinksByBase.entries()].map(([base, link]) => ({ base, link }));
  const isAppList = /^\/developers\/apps\/?$/i.test(path);
  const appPathMatch = path.match(/^(\/developers\/apps\/[^/]+)/i);
  const isAppPage = Boolean(appPathMatch) && !/^\/developers\/apps\/(?:new|create)(?:\/|$)/i.test(path);
  const isAuthTab = /^\/developers\/apps\/[^/]+\/auth(?:\/|$)/i.test(path);

  const credentialNearLabels = (labels, excludedLabels = []) => {
    const wanted = labels.map(folded);
    const excluded = excludedLabels.map(folded);
    const controls = Array.from(document.querySelectorAll('input, textarea, code, pre, [role="textbox"]')).filter(visible);
    for (const control of controls) {
      const context = folded([
        control.getAttribute?.('aria-label'),
        control.getAttribute?.('placeholder'),
        control.closest?.('label')?.innerText,
        control.parentElement?.innerText,
      ].filter(Boolean).join(' '));
      if (excluded.some((label) => context === label || context.startsWith(`${label} `))) continue;
      if (!wanted.some((label) => context === label || context.startsWith(`${label} `))) continue;
      const candidate = validCredential(control.value || control.getAttribute?.('value') || control.textContent);
      if (candidate) return candidate;
    }

    const labelsOnPage = Array.from(document.querySelectorAll('label, h1, h2, h3, h4, p, span, div'))
      .filter(visible)
      .filter((element) => wanted.includes(folded(elementText(element))));
    for (const labelElement of labelsOnPage) {
      let row = labelElement;
      for (let depth = 0; row && depth < 7; depth += 1, row = row.parentElement) {
        const rect = row.getBoundingClientRect?.();
        if (!rect || rect.height > 200) continue;
        const candidates = Array.from(row.querySelectorAll?.('input, textarea, code, pre, [role="textbox"], span, div') || [])
          .filter(visible)
          .filter((element) => element !== labelElement)
          .flatMap((element) => [element.value, element.getAttribute?.('value'), element.innerText, element.textContent])
          .map(validCredential)
          .filter(Boolean);
        if (candidates.length) return candidates[0];
      }
    }
    return '';
  };
  const captureCredentials = () => {
    const clientIdInput = document.getElementById('clientIdInput')
      || document.querySelector("input.client-secret__input[id*='lient']");
    const secretInput = document.getElementById('primaryClientSecret')
      || document.querySelector("input.client-secret__input[id*='ecret']");
    const clientId = validCredential(clientIdInput?.value)
      || credentialNearLabels(['Client ID', 'Client Id'], ['Primary Client Secret', 'Client Secret']);
    const rawSecret = validCredential(secretInput?.value)
      || credentialNearLabels(['Primary Client Secret', 'Client Secret'], ['Client ID', 'Client Id']);
    return {
      clientId,
      clientSecret: rawSecret && rawSecret !== clientId ? rawSecret : '',
    };
  };
  const valuesFor = ({ clientId, clientSecret }) => ({
    ...(clientId ? { LINKEDIN_CLIENT_ID: clientId } : {}),
    ...(clientSecret ? { LINKEDIN_CLIENT_SECRET: clientSecret } : {}),
  });

  if (/^\/(?:uas\/login|login|checkpoint)(?:\/|$)/i.test(path)) {
    showStatus('Sign in to LinkedIn', 'Complete LinkedIn sign-in. Cortex will continue automatically when the developer app page opens.');
    return { status: 'waiting-for-login', values: {} };
  }

  if (!/^\/developers(?:\/|$)/i.test(path)) {
    if (!attempted.has('open-developer-apps')) {
      showStatus('Opening LinkedIn Developer Apps', 'Cortex is opening the LinkedIn app dashboard…');
      navigateAfterReturn('https://www.linkedin.com/developers/apps');
      return { status: 'opening-developer-apps', values: {}, actionAttempted: 'open-developer-apps' };
    }
    showStatus('Open LinkedIn Developer Apps', 'Open the LinkedIn Developer Apps page to continue. Cortex will not redirect repeatedly.');
    return { status: 'waiting-for-developer-apps', values: {} };
  }

  if (/^\/developers\/login(?:\/|$)/i.test(path)) {
    if (!attempted.has('open-linkedin-login')) {
      // /developers/login is a LinkedIn Developer error page, not a usable
      // sign-in form. Always move the user to the main LinkedIn login surface
      // and preserve the Developer Apps destination for after authentication.
      const loginUrl = 'https://www.linkedin.com/login?fromSignIn=true&session_redirect=%2Fdevelopers%2Fapps';
      showStatus('Opening LinkedIn sign-in', 'Sign in to continue to Developer Apps…');
      navigateAfterReturn(loginUrl);
      return { status: 'opening-login', values: {}, actionAttempted: 'open-linkedin-login' };
    }
    showStatus('Sign in to LinkedIn', 'Complete LinkedIn sign-in; Cortex will continue automatically afterward.');
    return { status: 'waiting-for-login', values: {} };
  }

  if (isAppList) {
    if (appLinks.length === 1) {
      const actionKey = `open-app:${appLinks[0].base}`;
      if (!attempted.has(actionKey)) {
        showStatus('Opening your LinkedIn app', 'One app was found. Cortex is opening its Auth tab…');
        navigateAfterReturn(`${appLinks[0].base}/auth`);
        return { status: 'opening-app', values: {}, actionAttempted: actionKey };
      }
      showStatus('Open your LinkedIn app', 'Cortex already tried to open the only app once. Open it manually if LinkedIn kept you on this page.');
      return { status: 'waiting-for-app-selection', values: {} };
    }
    if (appLinks.length > 1) {
      showStatus('Choose a LinkedIn app', 'You have multiple apps. Open the app you want to connect to Postiz; Cortex will capture only that app’s credentials.');
      return { status: 'waiting-for-app-selection', values: {} };
    }
    showStatus('Create a LinkedIn app', 'No apps were found. Create an app manually, then leave it open; Cortex will continue automatically.');
    return { status: 'waiting-for-app-creation', values: {} };
  }

  if (isAppPage && !isAuthTab) {
    const authUrl = `https://www.linkedin.com${appPathMatch[1]}/auth`;
    const actionKey = `open-auth:${appPathMatch[1]}`;
    if (!attempted.has(actionKey)) {
      showStatus('Opening LinkedIn Auth', 'Cortex is opening this app’s credential tab once…');
      navigateAfterReturn(authUrl);
      return { status: 'opening-auth', values: {}, actionAttempted: actionKey };
    }
    showStatus('Open the Auth tab', 'Cortex already tried to open Auth once. Select Auth manually if LinkedIn kept you on this page.');
    return { status: 'waiting-for-auth', values: {} };
  }

  if (!isAuthTab) {
    showStatus('Open a LinkedIn app', 'Return to Developer Apps and choose the app you want to connect to Postiz.');
    return { status: 'waiting-for-app', values: {} };
  }

  let captured = captureCredentials();
  let values = valuesFor(captured);
  if (captured.clientId && captured.clientSecret) {
    showStatus('LinkedIn credentials captured', 'Returning to the Postiz configuration with the Client ID and Client Secret…');
    return { status: 'completed', values };
  }

  const actions = Array.from(document.querySelectorAll('button, [role="button"]')).filter(visible);
  const reveal = actions.map((element) => {
    const text = elementText(element);
    if (!/^(show|reveal|view secret)$/i.test(text)) return null;
    let score = 0;
    let ancestor = element;
    for (let depth = 0; ancestor && depth < 7; depth += 1, ancestor = ancestor.parentElement) {
      const context = folded(ancestor.innerText || ancestor.textContent || '');
      score = Math.max(score,
        (context.includes('primary client secret') ? 100 : 0)
        + (context.includes('client secret') ? 60 : 0)
        - (context.includes('client id') && !context.includes('client secret') ? 60 : 0));
    }
    return { element, score };
  }).filter(Boolean).sort((left, right) => right.score - left.score)[0];
  if (reveal?.score > 0 && !attempted.has('reveal-primary-client-secret')) {
    showStatus('Revealing LinkedIn Client Secret', 'Cortex clicked the matching reveal control once and is waiting for LinkedIn to show the value.');
    clickAfterReturn(reveal.element);
    return { status: 'revealing-secret', values, actionAttempted: 'reveal-primary-client-secret' };
  }

  captured = captureCredentials();
  values = valuesFor(captured);
  if (captured.clientId && captured.clientSecret) {
    showStatus('LinkedIn credentials captured', 'Returning to the Postiz configuration with the Client ID and Client Secret…');
    return { status: 'completed', values };
  }

  const hasRegenerate = actions.some((element) => /regenerate/i.test(elementText(element)));
  showStatus(
    'Waiting for LinkedIn credentials',
    hasRegenerate && !captured.clientSecret
      ? 'LinkedIn is not exposing the current secret. Cortex will not regenerate credentials automatically. If you choose to regenerate manually, complete LinkedIn’s confirmation and Cortex will capture the new value.'
      : 'Cortex is watching the Auth tab. Reveal the Primary Client Secret or complete any LinkedIn confirmation to continue.',
  );
  return { status: hasRegenerate ? 'waiting-for-user-regeneration' : 'waiting-for-credentials', values };
}

function linkedinCaptureExpression(actionAttempts = []) {
  return `(${scanLinkedInAppSettings.toString()})(${JSON.stringify(Array.isArray(actionAttempts) ? actionAttempts : [])})`;
}

// Google Cloud Console keeps YouTube's OAuth Web Application credentials behind
// a project-aware SPA. This follows the dedicated provider setup flow: it can
// create a Web OAuth client and its initial secret after the user selects a
// project, while consent configuration and API enablement stay user-owned.
function scanYouTubeGoogleConsole(actionAttempts, setup) {
  const attempted = new Set(Array.isArray(actionAttempts) ? actionAttempts : []);
  const options = setup && typeof setup === 'object' ? setup : {};
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const path = window.location.pathname || '/';
  const url = new URL(window.location.href);
  const redirectUrl = clean(options.redirectUrl);
  const appName = clean(options.appName) || 'Cortex Postiz YouTube';
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = element.ownerDocument?.defaultView?.getComputedStyle?.(element) || window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none'
      && style.visibility !== 'hidden' && Number(style.opacity || '1') > 0;
  };
  // Google Auth Platform sometimes mounts the current setup view in a
  // same-origin iframe. Restrict traversal to documents that the browser
  // already grants us access to; cross-origin frames are never inspected.
  const sameOriginDocuments = () => {
    const documents = [document];
    for (const frame of Array.from(document.querySelectorAll('iframe'))) {
      try {
        const child = frame.contentDocument;
        if (child?.body) documents.push(child);
      } catch {
        // Cross-origin iframe: intentionally outside this helper's boundary.
      }
    }
    return documents;
  };
  const queryAll = (selector) => sameOriginDocuments().flatMap((owner) => Array.from(owner.querySelectorAll(selector)));
  const clickAfterReturn = (element) => window.setTimeout(() => {
    if (!element || !visible(element)) return;
    element.scrollIntoView?.({ block: 'center', inline: 'center' });
    element.focus?.();
    const rect = element.getBoundingClientRect();
    const eventInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    if (typeof PointerEvent !== 'undefined') {
      element.dispatchEvent(new PointerEvent('pointerdown', eventInit));
      element.dispatchEvent(new PointerEvent('pointerup', eventInit));
    }
    element.dispatchEvent(new MouseEvent('mousedown', eventInit));
    element.dispatchEvent(new MouseEvent('mouseup', eventInit));
    element.click?.();
  }, 0);
  const overlayId = 'cortex-postiz-youtube-helper';
  let overlay = document.getElementById(overlayId);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText = [
      'position:fixed', 'right:14px', 'top:14px', 'z-index:2147483647',
      'width:min(370px,calc(100vw - 28px))', 'box-sizing:border-box',
      'padding:12px 14px', 'border-radius:9px', 'background:#f7f7f4',
      'color:#202431', 'font:13px/1.4 Inter,Arial,sans-serif',
      'box-shadow:0 16px 44px rgba(0,0,0,.28)',
      'border:1px solid rgba(15,23,42,.1)', 'pointer-events:none',
    ].join(';');
    (document.documentElement || document.body)?.appendChild(overlay);
  }
  const showStatus = (title, detail) => {
    if (!overlay) return;
    overlay.replaceChildren();
    const badge = document.createElement('div');
    badge.textContent = 'CORTEX · POSTIZ';
    badge.style.cssText = 'font-size:10px;font-weight:800;letter-spacing:1.6px;color:#1a73e8;margin-bottom:7px';
    const heading = document.createElement('div');
    heading.textContent = title;
    heading.style.cssText = 'font-size:15px;font-weight:800;margin-bottom:5px';
    const body = document.createElement('div');
    body.textContent = detail;
    body.style.cssText = 'font-size:12px;color:#4b5565;white-space:pre-line';
    overlay.append(badge, heading, body);
  };
  const navigateAfterReturn = (target) => window.setTimeout(() => window.location.assign(target), 0);
  const projectId = () => {
    const direct = clean(url.searchParams.get('project'));
    if (direct && direct !== '0') return direct;
    try {
      const previousPage = url.searchParams.get('previousPage');
      if (previousPage) {
        const prior = new URL(decodeURIComponent(previousPage), window.location.origin);
        const project = clean(prior.searchParams.get('project'));
        if (project && project !== '0') return project;
      }
    } catch {
      // A malformed prior URL should never make the helper navigate blindly.
    }
    return '';
  };
  const project = projectId();
  const credentialsUrl = () => project
    ? `https://console.cloud.google.com/apis/credentials?project=${encodeURIComponent(project)}`
    : 'https://console.cloud.google.com/apis/credentials';
  const createUrl = () => `https://console.cloud.google.com/auth/clients/create?previousPage=${encodeURIComponent(`/apis/credentials?project=${project}`)}&project=${encodeURIComponent(project)}`;
  const validClientId = (value) => clean(value).match(/\b\d{6,}-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com\b/)?.[0] || '';
  const validSecret = (value) => clean(value).match(/\bGOCSPX-[A-Za-z0-9_-]+\b/)?.[0] || '';
  const pageText = () => sameOriginDocuments().map((owner) => String(owner.body?.innerText || '')).join('\n');
  const elementText = (element) => clean([
    element?.innerText,
    element?.textContent,
    element?.getAttribute?.('aria-label'),
    element?.getAttribute?.('title'),
    element?.getAttribute?.('mattooltip'),
    element?.getAttribute?.('cfctooltip'),
    element?.value,
  ].filter(Boolean).join(' '));
  const credentialNearLabel = (labels, match) => {
    const foldedLabels = labels.map((label) => label.toLowerCase());
    const controls = queryAll('input, textarea, code, pre, [role="textbox"]').filter(visible);
    for (const control of controls) {
      const context = clean([
        control.getAttribute?.('aria-label'),
        control.getAttribute?.('placeholder'),
        control.closest?.('label')?.innerText,
        control.parentElement?.innerText,
        control.parentElement?.parentElement?.innerText,
      ].filter(Boolean).join(' ')).toLowerCase();
      if (!foldedLabels.some((label) => context.includes(label))) continue;
      const found = match(elementText(control));
      if (found) return found;
    }
    const lines = pageText().split(/\n+/).map(clean).filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) {
      if (!foldedLabels.some((label) => lines[index].toLowerCase().includes(label))) continue;
      for (let next = index + 1; next < Math.min(lines.length, index + 10); next += 1) {
        const found = match(lines[next]);
        if (found) return found;
      }
    }
    return '';
  };
  const captureCredentials = () => {
    const text = pageText();
    const clientId = credentialNearLabel(['Client ID', 'OAuth client ID'], validClientId) || validClientId(text);
    const secret = credentialNearLabel(['Client secret', 'OAuth client secret'], validSecret) || validSecret(text);
    return { clientId, secret };
  };
  const valuesFor = ({ clientId, secret }) => ({
    ...(clientId ? { YOUTUBE_CLIENT_ID: clientId } : {}),
    ...(secret ? { YOUTUBE_CLIENT_SECRET: secret } : {}),
  });
  const isCredentialsList = /^\/apis\/credentials\/?$/i.test(path);
  const isOAuthCreate = /\/auth\/clients\/create(?:\/|$)/i.test(path);
  const isOAuthDetails = /\/apis\/credentials\/oauthclient\/[^/?#]+|\/auth\/clients\/(?!create(?:\/|$))[^/?#]+/i.test(path);
  const oauthClientLinks = () => {
    const links = new Map();
    for (const link of queryAll('a[href*="/apis/credentials/oauthclient/"], a[href*="/auth/clients/"]').filter(visible)) {
      try {
        const target = new URL(link.href, window.location.href);
        if (target.origin !== 'https://console.cloud.google.com' || /\/auth\/clients\/create(?:\/|$)/i.test(target.pathname)) continue;
        const currentProject = project || clean(target.searchParams.get('project'));
        if (!currentProject || currentProject === '0') continue;
        target.searchParams.set('project', currentProject);
        links.set(target.toString(), { href: target.toString(), text: elementText(link) });
      } catch {
        // Ignore links that are no longer valid after a console SPA rerender.
      }
    }
    return [...links.values()];
  };
  // Google Auth Platform renders its consent-screen control as a link in some
  // console versions, not as a button. Treat links as actions too so the
  // consent blocker is handled before the application-type flow.
  const actionElements = () => queryAll('button, a, cfc-button, mat-button, [role="button"], [role="link"], [role="combobox"], [role="option"], [role="menuitem"], cfc-option, mat-option').filter(visible);
  const actionByText = (pattern, context = null) => actionElements().find((element) => {
    const text = elementText(element);
    return pattern.test(text) && (!context || context.test(clean(element.parentElement?.innerText || elementText(element))));
  }) || null;
  const inputByContext = (patterns) => queryAll('input, textarea').filter(visible).find((input) => {
    const context = clean([
      input.getAttribute?.('aria-label'),
      input.getAttribute?.('placeholder'),
      input.closest?.('label')?.innerText,
      input.parentElement?.innerText,
      input.parentElement?.parentElement?.innerText,
      input.parentElement?.parentElement?.parentElement?.innerText,
    ].filter(Boolean).join(' '));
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
  const clientTypeReady = () => /web application/i.test(pageText()) && !/desktop app/i.test(pageText());
  const redirectPresent = () => Boolean(redirectUrl) && pageText().includes(redirectUrl);

  if (!project) {
    showStatus('Choose a Google Cloud project', 'Select the project that owns the YouTube OAuth client. Cortex will not choose a project or create one for you.');
    return { status: 'waiting-for-project-selection', values: {} };
  }

  if (!isCredentialsList && !isOAuthDetails && !isOAuthCreate) {
    const actionKey = `open-google-credentials:${project}`;
    if (!attempted.has(actionKey)) {
      showStatus('Opening Google OAuth credentials', 'Cortex is opening this project’s Credentials page once…');
      navigateAfterReturn(credentialsUrl());
      return { status: 'opening-credentials', values: {}, actionAttempted: actionKey };
    }
    showStatus('Open Google OAuth credentials', 'Cortex already tried the Credentials page once. Open APIs & Services → Credentials manually if Google kept you on another page.');
    return { status: 'waiting-for-credentials-page', values: {} };
  }

  let captured = captureCredentials();
  let values = valuesFor(captured);
  if (captured.clientId && captured.secret) {
    showStatus('YouTube credentials captured', 'Returning to the Postiz configuration with the OAuth Client ID and Client Secret…');
    return { status: 'completed', values };
  }

  if (isOAuthDetails) {
    const addSecret = actionByText(/^add client secret$|^add secret$/i, /client secret/i);
    if (addSecret && !attempted.has('add-google-client-secret')) {
      showStatus('Creating Google client secret', 'Cortex is adding the initial OAuth client secret once…');
      clickAfterReturn(addSecret);
      return { status: 'creating-client-secret', values, actionAttempted: 'add-google-client-secret' };
    }
    showStatus(
      'Waiting for the Google OAuth secret',
      captured.clientId
        ? 'Cortex found the Client ID and is watching this OAuth client for a visible Client Secret. It creates only the initial secret once; later regeneration remains manual.'
        : 'Cortex is watching this OAuth client’s details. Ensure it is a Web application and reveal/copy the existing Client Secret if Google asks.',
    );
    return { status: 'waiting-for-client-secret', values };
  }

  if (isOAuthCreate) {
    const nameInput = inputByContext([/^name$/i, /oauth client name/i, /application name/i]);
    setInputValue(nameInput, appName);
    if (!clientTypeReady()) {
      const webOption = actionByText(/^web application$/i);
      if (webOption && !attempted.has('choose-google-web-application')) {
        showStatus('Selecting Web application', 'Cortex is selecting the OAuth Web application type once…');
        clickAfterReturn(webOption);
        return { status: 'selecting-web-application', values, actionAttempted: 'choose-google-web-application' };
      }
      const typePicker = actionByText(/application type/i);
      if (typePicker && !attempted.has('open-google-application-type')) {
        showStatus('Choosing OAuth application type', 'Cortex is opening the application type selector once…');
        clickAfterReturn(typePicker);
        return { status: 'opening-application-type', values, actionAttempted: 'open-google-application-type' };
      }
      showStatus('Choose Web application', 'Select Web application for this OAuth client. Cortex will continue after the type is selected.');
      return { status: 'waiting-for-web-application', values };
    }
    if (!redirectPresent()) {
      const redirectInput = inputByContext([/authorized redirect uri/i, /redirect uri/i, /callback url/i, /uris 1/i]);
      if (redirectInput && redirectUrl) {
        setInputValue(redirectInput, redirectUrl);
        showStatus('Setting Postiz redirect URI', 'Cortex entered the Postiz YouTube redirect URI. Waiting for Google to apply it…');
        return { status: 'setting-redirect-uri', values };
      }
      const addRedirect = actionByText(/add uri|add redirect|add another/i, /redirect/i);
      if (addRedirect && !attempted.has('add-google-redirect-uri')) {
        showStatus('Adding Postiz redirect URI', 'Cortex is adding one authorized redirect URI field…');
        clickAfterReturn(addRedirect);
        return { status: 'adding-redirect-uri', values, actionAttempted: 'add-google-redirect-uri' };
      }
      showStatus('Add the Postiz redirect URI', redirectUrl
        ? `Add this exact URI under Authorized redirect URIs: ${redirectUrl}`
        : 'Return to the Postiz configuration and start Grab values again so Cortex can provide the redirect URI.');
      return { status: 'waiting-for-redirect-uri', values };
    }
    const createButton = actionByText(/^create$|^create oauth client$/i);
    if (createButton && !attempted.has('create-google-oauth-client')) {
      showStatus('Creating Google OAuth client', 'Cortex is submitting this configured Web application once…');
      clickAfterReturn(createButton);
      return { status: 'creating-oauth-client', values, actionAttempted: 'create-google-oauth-client' };
    }
    showStatus('Create the OAuth client', 'The Web application and redirect URI are ready. Click Create if Google requires a final confirmation; Cortex will capture the resulting credentials.');
    return { status: 'waiting-for-oauth-client-creation', values };
  }

  // Match the reference extension: use the OAuth client named for this
  // generated setup flow. Other existing Google clients are left untouched;
  // when this named client does not exist, create it.
  const clients = oauthClientLinks();
  const matchingClient = clients.find((client) => {
    const candidate = clean(client.text).toLowerCase();
    return candidate === appName.toLowerCase() || candidate.includes(appName.toLowerCase());
  });
  if (matchingClient) {
    const actionKey = `open-oauth-client:${matchingClient.href}`;
    if (!attempted.has(actionKey)) {
      showStatus('Opening OAuth client', 'The OAuth client for this Postiz setup was found. Cortex is opening its details once…');
      navigateAfterReturn(matchingClient.href);
      return { status: 'opening-oauth-client', values, actionAttempted: actionKey };
    }
    showStatus('Opening OAuth client', 'Cortex is waiting for Google to open the OAuth client details page.');
    return { status: 'opening-oauth-client', values };
  }
  const actionKey = `open-google-oauth-client-create:${project}`;
  if (!attempted.has(actionKey)) {
    showStatus('Creating Google OAuth client', 'No OAuth client was found. Cortex is opening Google’s OAuth Web client setup once…');
    navigateAfterReturn(createUrl());
    return { status: 'opening-oauth-client-create', values, actionAttempted: actionKey };
  }
  showStatus('Create or open a Google OAuth client', 'No OAuth client was found. Complete Google’s OAuth Web client setup; Cortex will configure the Postiz redirect URI and capture the resulting credentials.');
  return { status: 'waiting-for-client-creation', values };
}

function youtubeCaptureExpression(actionAttempts = [], setup = {}) {
  return `(${scanYouTubeGoogleConsole.toString()})(${JSON.stringify(Array.isArray(actionAttempts) ? actionAttempts : [])},${JSON.stringify(setup && typeof setup === 'object' ? setup : {})})`;
}

// Mirrors the Discord provider setup state machine: select/create the named
// application, collect its OAuth client secret, then collect its bot token.
// It never resets either credential; Discord confirmations remain user-owned.
function scanDiscordDeveloperPortal(actionAttempts, setup) {
  const attempted = new Set(Array.isArray(actionAttempts) ? actionAttempts : []);
  const options = setup && typeof setup === 'object' ? setup : {};
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const url = new URL(window.location.href);
  const path = url.pathname || '/';
  const appName = clean(options.appName) || 'Cortex Postiz Discord';
  const redirectUrl = clean(options.redirectUrl);
  const visible = (element) => {
    const rect = element?.getBoundingClientRect?.();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || '1') > 0;
  };
  const text = (element) => clean([element?.innerText, element?.textContent, element?.getAttribute?.('aria-label'), element?.value].filter(Boolean).join(' '));
  const all = (selector) => Array.from(document.querySelectorAll(selector)).filter(visible);
  const actions = () => all("button, [role='button'], [role='menuitem'], [role='option'], [role='combobox'], a");
  const byText = (pattern) => actions().find((element) => pattern.test(text(element))) || null;
  const click = (element) => window.setTimeout(() => {
    if (!element || !visible(element) || element.disabled || element.getAttribute('aria-disabled') === 'true') return;
    element.scrollIntoView?.({ block: 'center', inline: 'center' });
    element.focus?.();
    const rect = element.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, view: window, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    element.dispatchEvent(new MouseEvent('mousedown', init));
    element.dispatchEvent(new MouseEvent('mouseup', init));
    element.click?.();
  }, 0);
  const show = (title, detail) => {
    const id = 'cortex-postiz-discord-helper';
    let node = document.getElementById(id);
    if (!node) { node = document.createElement('div'); node.id = id; node.style.cssText = 'position:fixed;right:14px;top:14px;z-index:2147483647;width:min(370px,calc(100vw - 28px));padding:12px 14px;border-radius:9px;background:#f7f7f4;color:#202431;font:13px/1.4 Inter,Arial,sans-serif;box-shadow:0 16px 44px rgba(0,0,0,.28);pointer-events:none'; (document.documentElement || document.body)?.appendChild(node); }
    node.innerHTML = `<div style="font-size:10px;font-weight:800;letter-spacing:1.6px;color:#5865f2;margin-bottom:7px">CORTEX · POSTIZ</div><div style="font-size:15px;font-weight:800;margin-bottom:5px"></div><div style="font-size:12px;color:#4b5565"></div>`;
    node.children[1].textContent = title; node.children[2].textContent = detail;
  };
  const appId = path.match(/\/developers\/applications\/(\d+)/)?.[1] || '';
  const validSecret = (value, minimum) => { const candidate = clean(value); return candidate.length >= minimum && !/^\d+$/.test(candidate) && !/[•*]{3,}|hidden for security/i.test(candidate) && /^[A-Za-z0-9._~:+=/-]+$/.test(candidate) ? candidate : ''; };
  const controls = () => all("input, textarea, [role='textbox'], code, pre");
  const valueNear = (labels, minimum) => {
    const wanted = labels.map((label) => label.toLowerCase());
    for (const control of controls()) {
      const context = clean([control.getAttribute?.('aria-label'), control.closest?.('label')?.innerText, control.parentElement?.innerText, control.parentElement?.parentElement?.innerText].filter(Boolean).join(' ')).toLowerCase();
      if (!wanted.some((label) => context.includes(label))) continue;
      const found = validSecret(control.value || control.textContent || control.getAttribute?.('aria-valuetext'), minimum);
      if (found) return found;
    }
    const lines = String(document.body?.innerText || '').split(/\n+/).map(clean).filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) if (wanted.some((label) => lines[index].toLowerCase().includes(label))) for (let next = index + 1; next < Math.min(lines.length, index + 9); next += 1) { const found = validSecret(lines[next], minimum); if (found) return found; }
    return '';
  };
  const clientSecret = valueNear(['client secret', 'oauth2 client secret'], 16);
  const botToken = valueNear(['bot token', 'token'], 40);
  const values = { ...(appId ? { DISCORD_CLIENT_ID: appId } : {}), ...(clientSecret ? { DISCORD_CLIENT_SECRET: clientSecret } : {}), ...(botToken ? { DISCORD_BOT_TOKEN_ID: botToken } : {}) };
  if (url.origin !== 'https://discord.com') return { status: 'waiting-for-discord', values: {} };
  if (/^\/login/.test(path)) { show('Discord login required', 'Sign in to Discord, then return to this tab.'); return { status: 'waiting-for-login', values: {} }; }
  if (!path.startsWith('/developers/applications')) { window.location.assign('https://discord.com/developers/applications'); return { status: 'opening-developer-portal', values: {}, actionAttempted: 'open-discord-developer-portal' }; }
  if (appId && clientSecret && botToken) { show('Discord credentials captured', 'Returning Client ID, Client Secret, and Bot Token to Postiz…'); return { status: 'completed', values }; }
  if (!appId) {
    const appLinks = all('a[href*="/developers/applications/"]').map((link) => ({ href: link.href, name: text(link), context: clean(link.closest('li,div,article')?.innerText) }));
    const matching = appLinks.find((app) => app.name.toLowerCase() === appName.toLowerCase() || app.context.toLowerCase().includes(appName.toLowerCase()));
    if (matching) { show('Opening Discord application', 'Cortex found this setup application and is opening it…'); window.setTimeout(() => window.location.assign(matching.href), 0); return { status: 'opening-app', values, actionAttempted: `open-discord-app:${matching.href}` }; }
    const dialog = all('[role="dialog"], dialog').find((node) => /new application|create application|application name/i.test(text(node)));
    if (dialog) {
      const input = Array.from(dialog.querySelectorAll('input:not([type="checkbox"]), textarea')).find(visible);
      if (input && clean(input.value) !== appName) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, appName); input.dispatchEvent(new Event('input', { bubbles: true })); }
      const terms = Array.from(dialog.querySelectorAll("input[type='checkbox'], [role='checkbox']")).find(visible);
      if (terms && !(terms.checked || terms.getAttribute('aria-checked') === 'true')) click(terms);
      const create = Array.from(dialog.querySelectorAll("button, [role='button']")).find((node) => /^create$/i.test(text(node)) && !node.disabled);
      if (create && input && clean(input.value) === appName && (!terms || terms.checked || terms.getAttribute('aria-checked') === 'true') && !attempted.has('create-discord-application')) { show('Creating Discord application', 'Cortex is creating the named Discord application once…'); click(create); return { status: 'creating-app', values, actionAttempted: 'create-discord-application' }; }
      show('Creating Discord application', 'Cortex is completing the application name and required terms…'); return { status: 'creating-app', values };
    }
    const create = byText(/new application|new app|create application|create app|^new$/i);
    if (create && !attempted.has('open-discord-application-create')) { show('Creating Discord application', 'Cortex is opening Discord’s application form once…'); click(create); return { status: 'opening-create-app', values, actionAttempted: 'open-discord-application-create' }; }
    show('Create a Discord application', 'Open New Application in the Discord Developer Portal; Cortex will continue automatically.'); return { status: 'waiting-for-app', values };
  }
  const base = `/developers/applications/${appId}`;
  if (!clientSecret) {
    if (!path.startsWith(`${base}/oauth2`)) { window.setTimeout(() => window.location.assign(`${base}/oauth2`), 0); return { status: 'opening-oauth2', values, actionAttempted: 'open-discord-oauth2' }; }
    if (redirectUrl && !String(document.body?.innerText || '').includes(redirectUrl)) { const input = controls().find((node) => /redirect/i.test(clean([node.getAttribute?.('aria-label'), node.parentElement?.innerText].join(' ')))); if (input) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, redirectUrl); input.dispatchEvent(new Event('input', { bubbles: true })); } else { const add = byText(/add redirect|add another/i); if (add) click(add); } }
    const reveal = byText(/reveal|view|show/i);
    if (reveal && !attempted.has('reveal-discord-client-secret')) { show('Revealing Discord Client Secret', 'Cortex clicked Discord’s reveal control once…'); click(reveal); return { status: 'revealing-client-secret', values, actionAttempted: 'reveal-discord-client-secret' }; }
    show('Waiting for Discord Client Secret', 'Discord is hiding the secret. Reveal it or reset it manually if required; Cortex will capture it.'); return { status: 'waiting-for-client-secret', values };
  }
  if (!botToken) {
    if (!path.startsWith(`${base}/bot`)) { window.setTimeout(() => window.location.assign(`${base}/bot`), 0); return { status: 'opening-bot', values, actionAttempted: 'open-discord-bot' }; }
    const reveal = byText(/add bot|reveal token|view token|show token/i);
    if (reveal && !attempted.has('reveal-discord-bot-token')) { show('Revealing Discord Bot Token', 'Cortex clicked Discord’s token control once…'); click(reveal); return { status: 'revealing-bot-token', values, actionAttempted: 'reveal-discord-bot-token' }; }
    show('Waiting for Discord Bot Token', 'Discord is hiding the token. Reveal it or reset it manually if required; Cortex will capture it.'); return { status: 'waiting-for-bot-token', values };
  }
  return { status: 'waiting-for-discord-credentials', values };
}

function discordCaptureExpression(actionAttempts = [], setup = {}) {
  return `(${scanDiscordDeveloperPortal.toString()})(${JSON.stringify(Array.isArray(actionAttempts) ? actionAttempts : [])},${JSON.stringify(setup && typeof setup === 'object' ? setup : {})})`;
}

// TikTok's app console is a SPA whose credential values are rendered in
// custom rows rather than conventional labelled inputs. The generic scanner
// therefore misses the Client Key/Secret on many versions of the page. Keep
// this helper self-contained because it is serialized into the page's main
// world by tiktokCaptureExpression().
function scanTikTokAppSettings(revealAttempts, allowAppNavigation) {
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const attemptedReveals = new Set(Array.isArray(revealAttempts) ? revealAttempts : []);
  const path = window.location.pathname || '/';
  const isAppsPage = /^\/apps\/?$/i.test(path);
  const isAppPage = !/^\/apps?\/(create|new)(?:\/|$)/i.test(path)
    && (/^\/app\//i.test(path) || /^\/apps\/[^/]+/i.test(path) || /^\/manage\/apps\/[^/]+/i.test(path));
  const visible = (element) => {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none'
      && style.visibility !== 'hidden' && Number(style.opacity || '1') > 0;
  };
  const validCredential = (value) => {
    const text = clean(value);
    if (!text || text.length < 10 || text.length > 4096 || /[•*]{3,}/.test(text)) return '';
    if (/[\s:]/.test(text) || !/^[A-Za-z0-9_-]+$/.test(text)) return '';
    if (/^(requirements|examples|credentials|client key|client secret|copy|show|hide)$/i.test(text)) return '';
    return text;
  };
  const overlayId = 'cortex-postiz-tiktok-helper';
  let overlay = document.getElementById(overlayId);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText = [
      'position:fixed', 'right:14px', 'top:14px', 'z-index:2147483647',
      'width:min(350px,calc(100vw - 28px))', 'box-sizing:border-box',
      'padding:12px 14px', 'border-radius:9px', 'background:#f7f7f4',
      'color:#202431', 'font:13px/1.4 Inter,Arial,sans-serif',
      'box-shadow:0 16px 44px rgba(0,0,0,.28)',
      'border:1px solid rgba(15,23,42,.1)', 'pointer-events:none',
    ].join(';');
    (document.documentElement || document.body)?.appendChild(overlay);
  }
  const showStatus = (title, detail) => {
    if (!overlay) return;
    overlay.replaceChildren();
    const badge = document.createElement('div');
    badge.textContent = 'CORTEX · POSTIZ';
    badge.style.cssText = 'font-size:10px;font-weight:800;letter-spacing:1.6px;color:#18439a;margin-bottom:7px';
    const heading = document.createElement('div');
    heading.textContent = title;
    heading.style.cssText = 'font-size:15px;font-weight:800;margin-bottom:5px';
    const body = document.createElement('div');
    body.textContent = detail;
    body.style.cssText = 'font-size:12px;color:#4b5565;white-space:pre-line';
    overlay.append(badge, heading, body);
  };
  const navigateAfterReturn = (url) => window.setTimeout(() => window.location.assign(url), 0);
  const clickAfterReturn = (elements) => window.setTimeout(() => {
    for (const element of elements) {
      if (!element || !visible(element)) continue;
      element.scrollIntoView?.({ block: 'center', inline: 'center' });
      element.focus?.();
      const rect = element.getBoundingClientRect();
      const eventInit = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      };
      if (typeof PointerEvent !== 'undefined') {
        element.dispatchEvent(new PointerEvent('pointerdown', eventInit));
        element.dispatchEvent(new PointerEvent('pointerup', eventInit));
      }
      element.dispatchEvent(new MouseEvent('mousedown', eventInit));
      element.dispatchEvent(new MouseEvent('mouseup', eventInit));
      element.click?.();
    }
  }, 0);
  const textOf = (element) => clean(
    element?.innerText || element?.textContent || element?.getAttribute?.('aria-label') || '',
  );
  const appDestination = (href) => {
    try {
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return '';
      if (!(/^\/app\/[^/]+/i.test(url.pathname) || /^\/apps\/[^/]+/i.test(url.pathname) || /^\/manage\/apps\/[^/]+/i.test(url.pathname))) return '';
      if (/^\/apps?\/(create|new)(?:\/|$)/i.test(url.pathname)) return '';
      return url.toString();
    } catch {
      return '';
    }
  };
  const appIdentity = (href) => {
    try {
      const pathName = new URL(href, window.location.href).pathname;
      return pathName.match(/^\/app\/([^/]+)/i)?.[1]
        || pathName.match(/^\/apps\/([^/]+)/i)?.[1]
        || pathName.match(/^\/manage\/apps\/([^/]+)/i)?.[1]
        || '';
    } catch {
      return '';
    }
  };
  const appLinksById = new Map(Array.from(document.querySelectorAll('a[href]'))
    .filter(visible)
    .map((link) => [appIdentity(link.href), link])
    .filter(([identity, link]) => Boolean(identity && appDestination(link.href))));
  for (const row of Array.from(document.querySelectorAll('tr, [role="row"]')).filter(visible)) {
    const text = textOf(row);
    const appId = text.match(/\b\d{10,}\b/)?.[0] || '';
    if (!appId || appLinksById.has(appId)) continue;
    appLinksById.set(appId, {
      href: `https://developers.tiktok.com/app/${encodeURIComponent(appId)}/overview`,
    });
  }
  const appLinks = [...appLinksById.values()];

  if (/^\/(login|signup)(?:\/|$)/i.test(path)) {
    showStatus('Sign in to TikTok for Developers', 'Complete TikTok sign-in. Cortex will continue automatically when the app dashboard opens.');
    return { status: 'waiting-for-login', values: {} };
  }

  if (isAppsPage) {
    if (appLinks.length === 1 && allowAppNavigation === true) {
      const destination = appDestination(appLinks[0].href);
      showStatus('Opening your TikTok app', 'One app was found. Cortex is opening its credential page…');
      navigateAfterReturn(destination);
      return { status: 'opening-app', values: {}, navigationStarted: true };
    }
    if (appLinks.length === 1) {
      showStatus('Open your TikTok app', 'Cortex already tried to open the only app once. Open it manually if TikTok kept you on this page.');
      return { status: 'waiting-for-app-selection', values: {} };
    }
    if (appLinks.length > 1) {
      showStatus('Choose a TikTok app', 'You have multiple apps. Open the app you want to connect to Postiz; Cortex will capture only that app’s credentials.');
      return { status: 'waiting-for-app-selection', values: {} };
    }
    showStatus('Create a TikTok app', 'No apps were found. Create an app in TikTok for Developers; Cortex will keep watching and continue when it opens.');
    return { status: 'waiting-for-app-creation', values: {} };
  }

  if (!isAppPage) {
    showStatus('Open a TikTok app', 'Return to My apps and open the app you want to connect to Postiz.');
    return { status: 'waiting-for-app', values: {} };
  }

  const findTextNode = (needle) => {
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (clean(node.textContent).toLowerCase() === needle) return node;
      node = walker.nextNode();
    }
    return null;
  };
  const credentialRow = (label) => {
    const normalizedLabel = clean(label).toLowerCase();
    const otherLabel = normalizedLabel === 'client key' ? 'client secret' : 'client key';
    const structuredRows = Array.from(document.querySelectorAll([
      "#credentials [data-e2e='CredentialRow'] > div",
      "[data-e2e='CredentialRow'] > div",
      "[data-e2e='CredentialRow'] > *",
      "[data-e2e='CredentialRow']",
    ].join(','))).filter(visible);
    const structured = structuredRows.find((element) => {
      const text = textOf(element).toLowerCase();
      return text.includes(normalizedLabel) && !text.includes(otherLabel);
    });
    if (structured) return structured;

    const labelElement = findTextNode(normalizedLabel)?.parentElement || null;
    const labelRect = labelElement?.getBoundingClientRect?.();
    let candidate = labelElement;
    for (let depth = 0; candidate && depth < 8; depth += 1, candidate = candidate.parentElement) {
      const text = textOf(candidate).toLowerCase();
      const rect = candidate.getBoundingClientRect?.();
      const compact = rect && labelRect && rect.width <= Math.max(680, labelRect.width + 560) && rect.height <= 160;
      if (compact && text.includes(normalizedLabel) && !text.includes(otherLabel)) return candidate;
    }
    return null;
  };
  const credentialFromRow = (label) => {
    const row = credentialRow(label);
    if (!row) return '';
    const direct = row.querySelector?.("[data-e2e*='ValueContainer' i], .css-1t4qeoe, input, textarea, code, pre");
    const directValues = [direct?.value, direct?.getAttribute?.('value'), direct?.innerText, direct?.textContent]
      .map(validCredential).filter(Boolean);
    if (directValues.length) return directValues[0];
    const labelText = clean(label).toLowerCase();
    return Array.from(row.querySelectorAll?.('[data-e2e], input, textarea, code, pre, span, div') || [])
      .flatMap((element) => [element.value, element.getAttribute?.('value'), element.innerText, element.textContent])
      .map(clean)
      .filter((value) => value.toLowerCase() !== labelText)
      .map(validCredential)
      .find(Boolean) || '';
  };
  const revealTarget = (label) => {
    const row = credentialRow(label);
    if (!row) return null;
    const icon = row.querySelector?.("[data-e2e='IconEyeClose'], [data-e2e='IconEyeOpen'], [data-e2e*='ShowHide' i], [class*='eye' i], svg");
    if (!icon) return null;
    return icon.closest?.("button, [role='button'], [tabindex], [data-e2e='Container']")
      || icon.parentElement
      || icon;
  };

  const clientKey = credentialFromRow('client key');
  const clientSecret = credentialFromRow('client secret');
  const values = {};
  if (clientKey) values.TIKTOK_CLIENT_ID = clientKey;
  if (clientSecret) values.TIKTOK_CLIENT_SECRET = clientSecret;
  if (clientKey && clientSecret) {
    showStatus('TikTok credentials captured', 'Returning to the Postiz configuration with the captured values…');
    return { status: 'completed', values };
  }

  const revealCandidate = [
    ['client key', clientKey],
    ['client secret', clientSecret],
  ].find(([label, value]) => !value && !attemptedReveals.has(label) && revealTarget(label));
  if (revealCandidate) {
    const label = revealCandidate[0];
    const target = revealTarget(label);
    clickAfterReturn([target]);
    showStatus('Revealing TikTok credentials', `Cortex clicked ${label} once and is waiting for TikTok to reveal it.`);
    return { status: 'revealing-credentials', values, revealClicked: label };
  }

  showStatus(
    'Waiting for TikTok credentials',
    attemptedReveals.size === 0
      ? 'Open the app’s credentials or Basic information section. Cortex will reveal masked values once when the controls appear.'
      : 'Cortex already clicked each available reveal control once. Complete any TikTok confirmation shown; capture will continue automatically.',
  );
  return { status: 'waiting-for-credentials', values };
}

function tiktokCaptureExpression(revealAttempts = [], allowAppNavigation = true) {
  return `(${scanTikTokAppSettings.toString()})(${JSON.stringify(Array.isArray(revealAttempts) ? revealAttempts : [])},${allowAppNavigation === true ? 'true' : 'false'})`;
}

// Whop’s developer console uses the app id embedded in its app route as the
// OAuth client id. This helper follows the same setup sequence as Cortex’s
// bundled extension: open/create the named app, set the Postiz redirect URL,
// and enable the three Postiz forum/company scopes before returning that id.
function scanWhopDeveloperApp(actionAttempts = [], setup = {}) {
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const attempts = new Set(Array.isArray(actionAttempts) ? actionAttempts.map(clean) : []);
  const redirectUrl = clean(setup?.redirectUrl);
  // Whop rejects app names containing its brand name, so keep this neutral.
  const appName = clean(setup?.appName) || 'Cortex Social Scheduler';
  const requiredScopes = ['forum:read', 'forum:post:create', 'company:basic:read'];
  const url = new URL(window.location.href);
  const path = url.pathname || '/';
  const visible = (element) => {
    const rect = element?.getBoundingClientRect?.();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  };
  const text = (element) => clean(element?.innerText || element?.textContent || element?.getAttribute?.('aria-label') || '');
  const click = (element) => {
    if (!element || !visible(element)) return false;
    element.scrollIntoView({ block: 'center', inline: 'center' });
    element.focus?.();
    const rect = element.getBoundingClientRect();
    const eventInit = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    if (typeof PointerEvent !== 'undefined') {
      element.dispatchEvent(new PointerEvent('pointerover', eventInit));
      element.dispatchEvent(new PointerEvent('pointerdown', eventInit));
      element.dispatchEvent(new PointerEvent('pointerup', eventInit));
    }
    element.dispatchEvent(new MouseEvent('mouseover', eventInit));
    element.dispatchEvent(new MouseEvent('mousedown', eventInit));
    element.dispatchEvent(new MouseEvent('mouseup', eventInit));
    element.click?.();
    element.dispatchEvent(new MouseEvent('click', eventInit));
    return true;
  };
  const button = (patterns, root = document) => Array.from(root.querySelectorAll('button, [role="button"], a, [role="menuitem"], [role="option"]'))
    .filter(visible)
    .find((element) => patterns.some((pattern) => pattern.test(text(element))) && !element.disabled) || null;
  const oneShotClick = (key, element) => {
    if (attempts.has(key) || !click(element)) return null;
    return { status: 'configuring-app', values: {}, actionAttempted: key };
  };
  const typeInto = (input, value) => {
    if (!input || input.disabled || input.type === 'hidden') return false;
    input.focus?.();
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (!setter) return false;
    setter.call(input, value);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Tab' }));
    return clean(input.value) === value;
  };
  const go = (key, destination, status = 'opening-provider-console') => {
    if (attempts.has(key)) return { status, values: {} };
    window.location.assign(destination);
    return { status, values: {}, actionAttempted: key, navigationStarted: true };
  };
  const appMatch = path.match(/\/developer\/apps\/(app_[A-Za-z0-9]+)/i);
  const appId = appMatch?.[1] || '';
  const appBase = appMatch ? path.slice(0, path.indexOf('/oauth/', path.indexOf(appMatch[0]))) || path.replace(/\/(oauth|permissions)\/?$/i, '') : '';
  const isDeveloperHome = /^\/dashboard\/(?:[^/]+\/)?developer\/?$/i.test(path);
  const isOAuthPage = /\/developer\/apps\/app_[A-Za-z0-9]+\/oauth\/?$/i.test(path);
  const isPermissionsPage = /\/developer\/apps\/app_[A-Za-z0-9]+\/permissions\/?$/i.test(path);

  if (!['https://whop.com', 'https://dash.whop.com'].includes(url.origin)) return null;
  const identityDialog = Array.from(document.querySelectorAll('[role="dialog"], dialog, [data-radix-dialog-content], [class*="dialog" i], [class*="modal" i]'))
    .filter(visible)
    .find((element) => /verify your identity|\b6[- ]?digit code\b|code we sent to your email/i.test(text(element)));
  // Whop's email challenge owns focus across six separate input cells. Do not
  // focus, type, click, or navigate while it is open: the user must enter the
  // code without the watcher interrupting them.
  if (identityDialog) return { status: 'waiting-for-identity-verification', values: {}, manualInputRequired: true };
  // The OAuth screen may be available immediately after email verification
  // while unrelated onboarding panels remain open. The app-route id is the
  // Whop Client ID Postiz needs, so return it as soon as the visible Client ID
  // section confirms it instead of making credential capture depend on later
  // redirect/scope UI states.
  const pageText = text(document.body);
  const visibleClientId = /\b(app_[A-Za-z0-9_-]+)\b/i.exec(pageText)?.[1] || '';
  if (/\bclient id\b/i.test(pageText) && (appId || visibleClientId)) {
    return { status: 'completed', values: { WHOP_CLIENT_ID: appId || visibleClientId } };
  }
  if (url.origin === 'https://dash.whop.com' || !/\/dashboard\/(?:[^/]+\/)?developer(?:\/|$)/i.test(path)) {
    return go('open-whop-developer-console', 'https://whop.com/dashboard/developer/');
  }

  if (isDeveloperHome) {
    const appLinks = Array.from(document.querySelectorAll('a[href*="/developer/apps/app_"]')).filter(visible);
    const appLink = appLinks.find((link) => text(link).toLowerCase().includes(appName.toLowerCase()));
    if (appLink) return go('open-whop-app', appLink.href, 'opening-app');
    const dialog = Array.from(document.querySelectorAll('[role="dialog"], dialog, [data-radix-dialog-content]'))
      .filter(visible)
      .find((element) => /create app/i.test(text(element)));
    if (dialog) {
      const input = Array.from(dialog.querySelectorAll('input, textarea')).find((field) => !field.disabled && field.type !== 'hidden');
      if (input && !attempts.has('create-whop-app')) {
        const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(input, appName);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return oneShotClick('create-whop-app', button([/^create$/i, /create app/i], dialog));
      }
      return { status: 'waiting-for-app-creation', values: {} };
    }
    return oneShotClick('open-whop-create-app', button([/^create app$/i, /create app/i, /^new app$/i]))
      || { status: 'waiting-for-app-creation', values: {} };
  }

  if (!appId) return { status: 'waiting-for-app-selection', values: {} };
  const base = path.match(/^(\/dashboard\/[^/]+\/developer\/apps\/app_[A-Za-z0-9]+)/i)?.[1] || '';
  if (!isOAuthPage && !isPermissionsPage) return go('open-whop-oauth', `${base}/oauth/`, 'opening-app');

  if (isOAuthPage) {
    const bodyText = text(document.body);
    const publicMode = button([/^public$/i]);
    const combo = document.querySelector('[role="combobox"]');
    if (combo && !/^public$/i.test(text(combo))) {
      return publicMode
        ? oneShotClick('select-whop-public-mode', publicMode) || { status: 'configuring-app', values: {} }
        : oneShotClick('open-whop-public-mode', combo) || { status: 'configuring-app', values: {} };
    }
    if (redirectUrl && !bodyText.includes(redirectUrl)) {
      const redirectDialog = Array.from(document.querySelectorAll('[role="dialog"], dialog, [data-radix-dialog-content], [class*="dialog" i], [class*="modal" i]')).filter(visible).find((element) => /redirect/i.test(text(element)));
      const fields = Array.from((redirectDialog || document).querySelectorAll('input, textarea'))
        .filter((field) => visible(field) && !field.disabled && field.type !== 'hidden');
      const input = fields.find((field) => /redirect|callback/i.test(clean([
        field.getAttribute('aria-label'),
        field.getAttribute('placeholder'),
        field.closest('label')?.innerText,
        field.parentElement?.innerText,
      ].filter(Boolean).join(' ')))) || fields[0];
      if (input && !attempts.has('save-whop-redirect')) {
        // Whop's dialog is a controlled React input. Let its input handler
        // commit the value before clicking Create on the following watcher pass.
        if (clean(input.value) !== redirectUrl) {
          typeInto(input, redirectUrl);
          return { status: 'filling-redirect-url', values: {} };
        }
        return oneShotClick('save-whop-redirect', button([/^create$/i, /^save$/i, /create redirect url/i], redirectDialog || document));
      }
      return oneShotClick('open-whop-redirect-dialog', button([/create redirect url/i, /add redirect/i])) || { status: 'waiting-for-redirect-url', values: {} };
    }
    return go('open-whop-permissions', `${base}/permissions/`, 'configuring-scopes');
  }

  const bodyText = text(document.body).toLowerCase();
  const missingScopes = requiredScopes.filter((scope) => !bodyText.includes(scope));
  if (missingScopes.length) {
    return oneShotClick('open-whop-scope-picker', button([/add permissions/i, /available scopes/i, /manage scopes/i, /edit scopes/i]))
      || { status: 'waiting-for-scopes', values: {} };
  }
  const uncheckedScope = requiredScopes.find((scope) => {
    const row = Array.from(document.querySelectorAll('label, tr, li, [role="option"], [role="checkbox"]')).filter(visible).find((element) => text(element).toLowerCase().includes(scope));
    if (!row) return false;
    const control = row.matches?.('[role="checkbox"], [aria-checked], input[type="checkbox"]') ? row : row.querySelector?.('[role="checkbox"], [aria-checked], input[type="checkbox"]');
    return control && !(control.checked || control.getAttribute?.('aria-checked') === 'true');
  });
  if (uncheckedScope) {
    const row = Array.from(document.querySelectorAll('label, tr, li, [role="option"], [role="checkbox"]')).filter(visible).find((element) => text(element).toLowerCase().includes(uncheckedScope));
    return oneShotClick(`enable-whop-scope:${uncheckedScope}`, row) || { status: 'configuring-scopes', values: {} };
  }
  const saveScopes = button([/save changes/i, /^save$/i, /^apply$/i, /^done$/i]);
  if (saveScopes && !attempts.has('save-whop-scopes')) return oneShotClick('save-whop-scopes', saveScopes) || { status: 'configuring-scopes', values: {} };
  return { status: 'completed', values: { WHOP_CLIENT_ID: appId } };
}

function whopCaptureExpression(actionAttempts = [], setup = {}) {
  return `(${scanWhopDeveloperApp.toString()})(${JSON.stringify(Array.isArray(actionAttempts) ? actionAttempts : [])},${JSON.stringify({
    redirectUrl: String(setup?.redirectUrl || ''),
    appName: String(setup?.appName || 'Cortex Social Scheduler'),
  })})`;
}

function sanitizeCapturedValues(value, plan) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const output = {};
  for (const key of Object.keys(plan.fields)) {
    const candidate = typeof input[key] === 'string' ? input[key].trim() : '';
    if (candidate && candidate.length <= 4096) output[key] = candidate;
  }
  return output;
}

module.exports = {
  captureExpression,
  capturePlan,
  facebookCaptureExpression,
  instagramCaptureExpression,
  xCaptureExpression,
  linkedinCaptureExpression,
  youtubeCaptureExpression,
  tiktokCaptureExpression,
  whopCaptureExpression,
  pageOriginAllowed,
  POSTIZ_FACEBOOK_PERMISSIONS,
  POSTIZ_INSTAGRAM_PERMISSIONS,
  sanitizeCapturedValues,
};
