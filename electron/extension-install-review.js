'use strict';

const { t } = require('./app-locale');
const fs = require('fs');
const path = require('path');

const MAX_INSTALL_DESCRIPTION_LENGTH = 240;
const MAX_EXTENSION_ICON_BYTES = 4 * 1024 * 1024;
const SUPPORTED_EXTENSION_ICON_TYPES = new Set(['.jpg', '.jpeg', '.png']);

function singleLine(value, fallback = '') {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return text || fallback;
}

function boundedDescription(value) {
  const text = singleLine(value, t('extMissingDescription'));
  if (text.length <= MAX_INSTALL_DESCRIPTION_LENGTH) return text;
  const candidate = text.slice(0, MAX_INSTALL_DESCRIPTION_LENGTH - 1);
  const wordBoundary = candidate.lastIndexOf(' ');
  const shortened = wordBoundary >= 160 ? candidate.slice(0, wordBoundary) : candidate;
  return `${shortened.trimEnd()}…`;
}

function publisherFromValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return singleLine(value.name) || singleLine(value.email);
  }
  const text = singleLine(value);
  if (!text || /^__MSG_.+__$/i.test(text)) return '';
  try {
    const url = new URL(text);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.hostname.replace(/^www\./i, '');
    }
  } catch {
    // A normal publisher name is already suitable for display.
  }
  return text;
}

function extensionPublisher(manifest, meta = {}) {
  const author = publisherFromValue(manifest?.author);
  if (author) return author;
  const homepage = publisherFromValue(manifest?.homepage_url);
  if (homepage) return homepage;
  if (meta?.productSurface === 'native-app-plugin') return 'W3I';
  if (meta?.source === 'chrome-web-store') return t('extPublisherStore');
  return t('extUnknown');
}

function buildExtensionInstallReview({ inspection, meta = {} }) {
  const normalized = inspection?.normalized || {};
  const manifest = inspection?.manifest || {};
  const name = singleLine(normalized.name, t('extGeneric'));
  const version = singleLine(normalized.version, t('extUnknown'));
  const description = boundedDescription(
    meta?.productSurface === 'native-app-plugin' && singleLine(meta.installNotice)
      ? meta.installNotice
      : normalized.description,
  );
  const blocked = inspection?.compatibility?.status === 'blocked';

  return {
    type: 'none',
    title: meta?.productSurface === 'native-app-plugin' ? t('extAppTitle') : t('extInstallTitle'),
    buttons: [t('btnCancel'), t('btnInstall')],
    cancelId: 0,
    defaultId: blocked ? 0 : 1,
    noLink: true,
    message: t('extInstallPrompt', { name }),
    detail: [
      `${t('extPublisher')} ${extensionPublisher(manifest, meta)}`,
      `${t('extVersion')} ${version}`,
      '',
      description,
    ].join('\n'),
  };
}

function iconEntries(icons) {
  if (typeof icons === 'string') return [icons];
  if (!icons || typeof icons !== 'object' || Array.isArray(icons)) return [];
  return Object.entries(icons)
    .sort(([left], [right]) => (Number(right) || 0) - (Number(left) || 0))
    .map(([, iconPath]) => iconPath)
    .filter((iconPath) => typeof iconPath === 'string' && iconPath.trim());
}

function pathIsContained(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function extensionInstallIconPath(sourcePath, manifest) {
  if (typeof sourcePath !== 'string' || !sourcePath.trim()) return null;
  let root;
  try {
    root = fs.realpathSync(path.resolve(sourcePath));
  } catch {
    return null;
  }

  const candidates = [
    ...iconEntries(manifest?.icons),
    ...iconEntries(manifest?.action?.default_icon),
    ...iconEntries(manifest?.browser_action?.default_icon),
  ];
  for (const rawCandidate of candidates) {
    const lexicalPath = path.resolve(root, rawCandidate.replace(/^[/\\]+/, ''));
    if (!pathIsContained(root, lexicalPath)) continue;
    let realPath;
    let stat;
    try {
      realPath = fs.realpathSync(lexicalPath);
      stat = fs.statSync(realPath);
    } catch {
      continue;
    }
    if (!pathIsContained(root, realPath) || !stat.isFile()) continue;
    if (stat.size <= 0 || stat.size > MAX_EXTENSION_ICON_BYTES) continue;
    if (!SUPPORTED_EXTENSION_ICON_TYPES.has(path.extname(realPath).toLowerCase())) continue;
    return realPath;
  }
  return null;
}

function createExtensionInstallIcon({ sourcePath, manifest, nativeImage }) {
  if (typeof nativeImage?.createFromPath !== 'function') return undefined;
  const iconPath = extensionInstallIconPath(sourcePath, manifest);
  if (!iconPath) return undefined;
  try {
    const icon = nativeImage.createFromPath(iconPath);
    return icon && typeof icon.isEmpty === 'function' && !icon.isEmpty() ? icon : undefined;
  } catch {
    return undefined;
  }
}

module.exports = {
  buildExtensionInstallReview,
  createExtensionInstallIcon,
  extensionInstallIconPath,
  extensionPublisher,
};
