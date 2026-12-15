'use strict';

// Main-process locale for native Electron surfaces (application menu, tray,
// dialogs, notifications). The renderer reads the same `settings.json` locale
// through next-intl (`i18n/request.ts`); this module gives Electron main
// access to the identical message bundles without a Chromium dependency.
//
// Message files are shared with the renderer: `messages/<locale>.json` in
// development, copied into `standalone/messages/` for packaged builds by
// `electron/copy-assets.mjs`. Native strings live under the `native`
// namespace. English is the fallback for missing keys.

const fs = require('node:fs');
const path = require('node:path');

const SUPPORTED_LOCALES = Object.freeze(['en', 'vi', 'fr']);
const DEFAULT_LOCALE = 'en';

/** @type {string} */
let currentLocale = DEFAULT_LOCALE;
/** @type {Record<string, Record<string, string>>} */
const namespaceCache = Object.create(null);

function normalizeLocale(value) {
  return typeof value === 'string' && SUPPORTED_LOCALES.includes(value) ? value : DEFAULT_LOCALE;
}

function resolveMessagesDir() {
  // Packaged builds run from app.asar; the raw bundles live next to the
  // standalone Next server (see copy-assets.mjs).
  try {
    if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
      const packaged = path.join(process.resourcesPath, 'standalone', 'messages');
      if (fs.existsSync(path.join(packaged, `${DEFAULT_LOCALE}.json`))) return packaged;
    }
  } catch {
    // Fall through to the development layout.
  }
  return path.join(__dirname, '..', 'messages');
}

/**
 * Read one locale's `native` namespace from disk. Returns an empty object
 * when the file is missing or unparsable so a broken bundle degrades to
 * English instead of crashing the main process.
 */
function loadNamespace(locale) {
  if (namespaceCache[locale]) return namespaceCache[locale];
  /** @type {Record<string, string>} */
  let namespace = Object.create(null);
  try {
    const raw = fs.readFileSync(path.join(resolveMessagesDir(), `${locale}.json`), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.native === 'object' && parsed.native !== null) {
      namespace = parsed.native;
    }
  } catch {
    // Leave the namespace empty; t() falls back to English, then the key.
  }
  namespaceCache[locale] = namespace;
  return namespace;
}

/**
 * Translate a `native` key. `vars` fills `{placeholder}` slots.
 * Falls back to English, then to the key itself (never undefined).
 */
function t(key, vars) {
  const fallback = loadNamespace(DEFAULT_LOCALE);
  const active = currentLocale === DEFAULT_LOCALE ? fallback : loadNamespace(currentLocale);
  let template = active[key] ?? fallback[key] ?? key;
  if (typeof template !== 'string') template = key;
  if (vars && typeof vars === 'object') {
    for (const [name, value] of Object.entries(vars)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
}

function getLocale() {
  return currentLocale;
}

/** Switch the active locale (validated). Returns the applied locale. */
function setLocale(locale) {
  currentLocale = normalizeLocale(locale);
  return currentLocale;
}

/**
 * Read the persisted locale from the same settings.json the Next server
 * reads (`STATE_DIR/settings.json`, where STATE_DIR is the project dir
 * Electron main passes down as CORTEX_PROJECT_DIR).
 */
function readSettingsLocale(projectDir) {
  try {
    const raw = fs.readFileSync(path.join(projectDir, 'settings.json'), 'utf8');
    return normalizeLocale(JSON.parse(raw)?.locale);
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** Initialize from settings.json. Call once at startup. Returns the locale. */
function initLocale(projectDir) {
  currentLocale = readSettingsLocale(projectDir);
  return currentLocale;
}

/** Test hook: drop cached bundles so a test can re-read from disk. */
function __clearCacheForTests() {
  for (const key of Object.keys(namespaceCache)) delete namespaceCache[key];
}

module.exports = {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  normalizeLocale,
  resolveMessagesDir,
  t,
  getLocale,
  setLocale,
  readSettingsLocale,
  initLocale,
  __clearCacheForTests,
};
