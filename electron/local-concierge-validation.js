'use strict';

// Shared validation primitives for the macOS and Windows native Concierge
// adapters. The platform adapters still own their error types and messages;
// this module keeps their input-shape and clock rules identical.

const MAX_OPAQUE_ID_BYTES = 128;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value, keys) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function isRawPhoneLike(value) {
  return typeof value === 'string' && /^(?:\+|00)?\d(?:[\s().-]*\d){7,14}$/.test(value);
}

function isValidOpaqueId(value, maxBytes = MAX_OPAQUE_ID_BYTES) {
  return typeof value === 'string'
    && !!value
    && !isRawPhoneLike(value)
    && Buffer.byteLength(value, 'utf8') <= maxBytes
    && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value);
}

function readSafeNow(now) {
  let value;
  try { value = Number(now()); } catch { value = NaN; }
  if (!Number.isFinite(value) || value < 0 || value > 8.64e15) return null;
  return Math.floor(value);
}

module.exports = {
  MAX_OPAQUE_ID_BYTES,
  isPlainObject,
  hasExactKeys,
  isRawPhoneLike,
  isValidOpaqueId,
  readSafeNow,
};
