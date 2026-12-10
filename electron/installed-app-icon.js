'use strict';

// The icon of a mini app, drawn the same way for every place that ships one: the
// native app Cortex builds on this machine, its launchers and the DMG Builder
// releases. macOS draws it with AppKit, so letters keep their accents and their
// chosen colour and edges are smooth. No dependency beyond what macOS ships.

const fs = require('node:fs');
const { execFile } = require('node:child_process');

function iconGlyph(icon) {
  return [...String(icon?.glyph || 'A').normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 2).join('').toUpperCase() || 'A';
}

function xml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function iconSymbolSvg(icon) {
  const symbol = icon?.symbol || 'letters';
  const common = 'fill="none" stroke="currentColor" stroke-width="32" stroke-linecap="round" stroke-linejoin="round"';
  if (symbol === 'spark') return '<path d="M256 72 296 208 440 256 296 304 256 440 216 304 72 256 216 208Z" fill="currentColor"/>';
  if (symbol === 'wallet') return `<rect x="80" y="136" width="352" height="256" rx="64" ${common}/><path d="M312 216h120v104H312a52 52 0 0 1 0-104Z" ${common}/><circle cx="344" cy="268" r="16" fill="currentColor"/>`;
  if (symbol === 'chart') return `<path d="M96 408V288h72v120M220 408V200h72v208M344 408V104h72v304" ${common}/><path d="m96 232 112-80 96 40 112-104" ${common}/>`;
  if (symbol === 'orbit') return `<ellipse cx="256" cy="256" rx="184" ry="88" transform="rotate(-28 256 256)" ${common}/><circle cx="256" cy="256" r="56" fill="currentColor"/><circle cx="408" cy="160" r="32" fill="currentColor"/>`;
  if (symbol === 'grid') return '<rect x="88" y="88" width="136" height="136" rx="40" fill="currentColor"/><rect x="288" y="88" width="136" height="136" rx="40" fill="currentColor"/><rect x="88" y="288" width="136" height="136" rx="40" fill="currentColor"/><rect x="288" y="288" width="136" height="136" rx="40" fill="currentColor"/>';
  if (symbol === 'pulse') return `<path d="M56 272h104l48-128 80 248 56-120h112" ${common}/>`;
  if (symbol === 'shield') return `<path d="M256 64 408 128v112c0 96-56 160-152 208-96-48-152-112-152-208V128Z" ${common}/>`;
  if (symbol === 'code') return `<path d="m200 144-104 112 104 112M312 144l104 112-104 112M288 96l-64 320" ${common}/>`;
  const glyph = iconGlyph(icon);
  return `<text x="256" y="300" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="190" font-weight="700" fill="currentColor">${xml(glyph)}</text>`;
}

function iconSvg(icon) {
  const background = /^#[a-f0-9]{6}$/i.test(icon?.background || '') ? icon.background : '#6d5dfc';
  const accent = /^#[a-f0-9]{6}$/i.test(icon?.accent || '') ? icon.accent : '#ffffff';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" color="${accent}"><rect width="512" height="512" rx="112" fill="${background}"/>${iconSymbolSvg(icon)}</svg>`;
}

/** Apple's icon grid: an 824pt tile centred on a 1024pt canvas, so the app sits
 *  at the same size as its neighbours in the Dock. */
function macIconSvg(icon) {
  const background = /^#[a-f0-9]{6}$/i.test(icon?.background || '') ? icon.background : '#6d5dfc';
  const accent = /^#[a-f0-9]{6}$/i.test(icon?.accent || '') ? icon.accent : '#ffffff';
  let content = iconSymbolSvg(icon);
  if ((icon?.symbol || 'letters') === 'letters') {
    const glyph = iconGlyph(icon);
    const size = [...glyph].length === 1 ? 260 : 210;
    // The system SVG renderer ignores font-weight, so an outline gives the weight.
    content = `<text x="${[...glyph].length === 1 ? 256 : 249}" y="${256 + Math.round(size * 0.36)}" text-anchor="middle" font-family="Helvetica" font-size="${size}" letter-spacing="14" fill="${accent}" stroke="${accent}" stroke-width="10" stroke-linejoin="round">${xml(glyph)}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" color="${accent}"><rect x="100" y="100" width="824" height="824" rx="185" fill="${background}"/><g transform="translate(100 100) scale(1.609375)">${content}</g></svg>`;
}

const DRAW_SCRIPT = `
ObjC.import('AppKit');
function run(argv) {
  const input = JSON.parse(argv[0]);
  const data = $.NSString.alloc.initWithUTF8String(input.svg).dataUsingEncoding($.NSUTF8StringEncoding);
  const image = $.NSImage.alloc.initWithData(data);
  if (!image || image.isNil()) throw new Error('The icon could not be read.');
  for (const output of input.outputs) {
    const size = output.size;
    const bitmap = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, size, size, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(bitmap));
    image.drawInRect($.NSMakeRect(0, 0, size, size));
    $.NSGraphicsContext.restoreGraphicsState;
    const png = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
    if (!png.writeToFileAtomically(output.file, true)) throw new Error('The icon could not be written.');
  }
}`;

function defaultExec(command, args) {
  return new Promise((resolve, reject) => execFile(command, args, { timeout: 60_000 }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stdout, stderr }));
    else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
  }));
}

/** Draws the icon into each `{ file, size }` as a PNG. macOS only. */
async function renderMacIconPngs(icon, outputs, exec = defaultExec) {
  await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', DRAW_SCRIPT, JSON.stringify({ svg: macIconSvg(icon), outputs })], { label: 'draw app icon' });
  for (const output of outputs) {
    if (!fs.statSync(output.file, { throwIfNoEntry: false })?.size) throw new Error('macOS did not draw the app icon.');
  }
}

module.exports = { iconGlyph, iconSvg, macIconSvg, renderMacIconPngs };
