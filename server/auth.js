'use strict';

const crypto = require('node:crypto');

const SESSION_COOKIE = 'hildingtarie_session';
// Accepted for existing browsers after the rename; cleared on next login/logout.
const LEGACY_SESSION_COOKIE = 'larder_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SCRYPT_KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return [
    'scrypt',
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString('base64url'),
    derived.toString('base64url')
  ].join('$');
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return false;
  try {
    const salt = Buffer.from(parts[4], 'base64url');
    const expected = Buffer.from(parts[5], 'base64url');
    if (expected.length !== SCRYPT_KEYLEN) return false;
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
      N,
      r,
      p,
      maxmem: 64 * 1024 * 1024
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    let value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep the raw value if it isn't percent-encoded correctly.
    }
    cookies[name] = value;
  }
  return cookies;
}

function serializeCookie(name, value, { maxAgeSeconds, secure = false }) {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
    `Expires=${new Date(Date.now() + maxAgeSeconds * 1000).toUTCString()}`
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at
  };
}

function createAuth(db) {
  const insertSession = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  );
  const findSession = db.prepare(`
    SELECT s.token_hash, s.expires_at, u.id, u.username, u.display_name, u.role, u.created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `);
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const deleteSessionsForUser = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const deleteExpired = db.prepare("DELETE FROM sessions WHERE expires_at <= ?");

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    insertSession.run(hashToken(token), userId, now.toISOString(), expiresAt.toISOString());
    return { token, expiresAt };
  }

  function cleanupExpiredSessions() {
    deleteExpired.run(new Date().toISOString());
  }

  function authenticate(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE] || cookies[LEGACY_SESSION_COOKIE];
    if (!token) return null;
    const tokenHash = hashToken(token);
    const row = findSession.get(tokenHash);
    if (!row) return null;
    if (row.expires_at <= new Date().toISOString()) {
      deleteSession.run(tokenHash);
      return null;
    }
    return {
      tokenHash,
      user: publicUser(row),
      expiresAt: row.expires_at
    };
  }

  return {
    createSession,
    cleanupExpiredSessions,
    authenticate,
    deleteSessionByHash: (tokenHash) => deleteSession.run(tokenHash),
    deleteSessionsForUser: (userId) => deleteSessionsForUser.run(userId),
    findSessionByToken: (token) => findSession.get(hashToken(token))
  };
}

function requireAuth(auth) {
  return (req, res, next) => {
    const session = auth.authenticate(req);
    if (!session) {
      return res.status(401).json({ error: 'Please sign in to continue.', code: 'UNAUTHENTICATED' });
    }
    req.user = session.user;
    req.sessionTokenHash = session.tokenHash;
    next();
  };
}

module.exports = {
  SESSION_COOKIE,
  LEGACY_SESSION_COOKIE,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  hashToken,
  parseCookies,
  serializeCookie,
  publicUser,
  createAuth,
  requireAuth
};
