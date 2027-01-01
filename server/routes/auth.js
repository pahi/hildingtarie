'use strict';

const express = require('express');
const { HttpError } = require('../errors');
const {
  SESSION_COOKIE,
  LEGACY_SESSION_COOKIE,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  serializeCookie,
  publicUser
} = require('../auth');
const {
  normalizeUsername,
  validatePassword,
  normalizeDisplayName
} = require('../validation');

function isUniqueError(err) {
  return Boolean(err && /UNIQUE constraint failed/i.test(String(err.message || '')));
}

function createAuthRouter({ db, auth, allowSignups, isSecure, loginLimiter }) {
  const router = express.Router();
  const countUsers = db.prepare('SELECT COUNT(*) AS count FROM users');
  const findUserByUsername = db.prepare(
    'SELECT id, username, display_name, password_hash, role, created_at FROM users WHERE username = ? COLLATE NOCASE'
  );
  const insertUser = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)'
  );

  function setSessionCookie(req, res, token) {
    res.append(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, token, {
        maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000),
        secure: isSecure(req)
      })
    );
    res.append(
      'Set-Cookie',
      serializeCookie(LEGACY_SESSION_COOKIE, '', {
        maxAgeSeconds: 0,
        secure: isSecure(req)
      })
    );
  }

  function clearSessionCookie(req, res) {
    for (const cookieName of [SESSION_COOKIE, LEGACY_SESSION_COOKIE]) {
      res.append(
        'Set-Cookie',
        serializeCookie(cookieName, '', {
          maxAgeSeconds: 0,
          secure: isSecure(req)
        })
      );
    }
  }

  router.get('/me', (req, res) => {
    const session = auth.authenticate(req);
    const needsSetup = countUsers.get().count === 0;
    res.json({
      user: session ? session.user : null,
      needsSetup,
      allowSignups: needsSetup || allowSignups
    });
  });

  router.post('/register', (req, res) => {
    const body = req.body || {};
    const displayName = normalizeDisplayName(body.displayName);
    const username = normalizeUsername(body.username);
    const password = validatePassword(body.password);
    const passwordHash = hashPassword(password);
    const now = new Date().toISOString();

    let user;
    let session;
    db.exec('BEGIN IMMEDIATE');
    try {
      const count = countUsers.get().count;
      if (count > 0 && !allowSignups) {
        throw new HttpError(403, 'SIGNUPS_DISABLED', 'Accounts are created by an admin. Ask them to add you.');
      }
      const role = count === 0 ? 'admin' : 'member';
      let result;
      try {
        result = insertUser.run(username, displayName, passwordHash, role, now);
      } catch (err) {
        if (isUniqueError(err)) {
          throw new HttpError(409, 'USERNAME_TAKEN', 'That username is already taken.');
        }
        throw err;
      }
      const userId = Number(result.lastInsertRowid);
      session = auth.createSession(userId);
      user = publicUser({
        id: userId,
        username,
        display_name: displayName,
        role,
        created_at: now
      });
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    setSessionCookie(req, res, session.token);
    res.status(201).json({ user });
  });

  router.post('/login', (req, res) => {
    const body = req.body || {};
    const rawUsername = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    // One failure budget per client IP, regardless of whether the username
    // exists; otherwise trying a fresh nonexistent name would never hit 429.
    const limiterKey = req.ip || 'unknown';
    const limit = loginLimiter.check(limiterKey);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Too many sign-in attempts. Please wait a few minutes and try again.');
    }
    const row = rawUsername ? findUserByUsername.get(rawUsername) : undefined;
    const valid = Boolean(row) && verifyPassword(password, row.password_hash);
    if (!valid) {
      loginLimiter.fail(limiterKey);
      throw new HttpError(401, 'BAD_CREDENTIALS', 'Incorrect username or password.');
    }
    loginLimiter.succeed(limiterKey);
    auth.cleanupExpiredSessions();
    const session = auth.createSession(row.id);
    setSessionCookie(req, res, session.token);
    res.json({ user: publicUser(row) });
  });

  router.post('/logout', (req, res) => {
    const session = auth.authenticate(req);
    if (session) auth.deleteSessionByHash(session.tokenHash);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createAuthRouter };
