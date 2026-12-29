'use strict';

const { HttpError } = require('./errors');

function cleanString(value, { label = 'Field', max = 120, required = false, fallback = '' } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', `${label} must be text.`);
  }
  const text = value.trim();
  if (required && !text) {
    throw new HttpError(400, 'INVALID_INPUT', `${label} is required.`);
  }
  if (text.length > max) {
    throw new HttpError(400, 'INVALID_INPUT', `${label} must be at most ${max} characters.`);
  }
  return text || fallback;
}

function parseInteger(value, { label = 'Quantity', min = 1, max = 99999, required = true, fallback = 0 } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw new HttpError(400, 'INVALID_INPUT', `${label} is required.`);
    }
    return fallback;
  }
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, 'INVALID_INPUT', `${label} must be a whole number between ${min} and ${max}.`);
  }
  return n;
}

function normalizeUsername(value) {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', 'Username is required.');
  }
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)) {
    throw new HttpError(
      400,
      'INVALID_USERNAME',
      'Username must be 3–32 characters: lowercase letters, numbers, dots, dashes or underscores, starting with a letter or number.'
    );
  }
  return username;
}

function validatePassword(value, label = 'Password') {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', `${label} is required.`);
  }
  if (value.length < 8) {
    throw new HttpError(400, 'WEAK_PASSWORD', `${label} must be at least 8 characters.`);
  }
  if (value.length > 128) {
    throw new HttpError(400, 'INVALID_INPUT', `${label} must be at most 128 characters.`);
  }
  return value;
}

function normalizeDisplayName(value) {
  return cleanString(value, { label: 'Display name', max: 60, required: true });
}

function normalizeRole(value, { allowEmpty = false } = {}) {
  if ((value === undefined || value === null || value === '') && allowEmpty) return undefined;
  if (value !== 'admin' && value !== 'member') {
    throw new HttpError(400, 'INVALID_INPUT', 'Role must be either admin or member.');
  }
  return value;
}

/**
 * Retail scanners sometimes return a UPC-A code as 13 digits with a leading
 * zero (its EAN-13 representation), and sometimes as 12 digits. Canonicalise
 * those to the 12-digit UPC-A so the same product is always a single record.
 * QR payloads and other codes are kept exactly as scanned (trimmed).
 */
function normalizeBarcode(value) {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'INVALID_INPUT', 'Barcode must be text.');
  }
  let code = value.trim();
  if (!code) {
    throw new HttpError(400, 'INVALID_INPUT', 'Barcode is required.');
  }
  if (code.length > 512) {
    throw new HttpError(400, 'INVALID_INPUT', 'Barcode must be at most 512 characters.');
  }
  if (/[\u0000-\u001f\u007f]/.test(code)) {
    throw new HttpError(400, 'INVALID_INPUT', 'Barcode contains invalid control characters.');
  }
  if (/^\d{13}$/.test(code) && code[0] === '0') {
    code = code.slice(1);
  }
  return code;
}

function normalizeOptionalBarcode(value) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return null;
  }
  return normalizeBarcode(value);
}

const CATEGORY_FALLBACK = 'Other';
const UNIT_FALLBACK = 'pcs';

function productStatus(quantity, reorderLevel) {
  if (quantity === 0) return 'out';
  if (quantity <= reorderLevel) return 'low';
  return 'ok';
}

function serializeProduct(row) {
  return {
    id: row.id,
    barcode: row.barcode,
    name: row.name,
    brand: row.brand,
    category: row.category,
    unit: row.unit,
    quantity: row.quantity,
    reorderLevel: row.reorder_level,
    notes: row.notes,
    archived: Boolean(row.archived),
    status: productStatus(row.quantity, row.reorder_level),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

module.exports = {
  cleanString,
  parseInteger,
  normalizeUsername,
  validatePassword,
  normalizeDisplayName,
  normalizeRole,
  normalizeBarcode,
  normalizeOptionalBarcode,
  productStatus,
  serializeProduct,
  CATEGORY_FALLBACK,
  UNIT_FALLBACK
};
