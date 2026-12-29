'use strict';

const express = require('express');
const { HttpError } = require('../errors');
const {
  normalizeUsername,
  validatePassword,
  normalizeDisplayName,
  normalizeRole
} = require('../validation');

function isUniqueError(err) {
  return Boolean(err && /UNIQUE constraint failed/i.test(String(err.message || '')));
}

function toPublicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at
  };
}

function createUsersRouter({ db, hashPassword }) {
  const router = express.Router();
  const listUsers = db.prepare('SELECT id, username, display_name, role, created_at FROM users ORDER BY display_name COLLATE NOCASE, id');
  const getUser = db.prepare('SELECT id, username, display_name, role, created_at FROM users WHERE id = ?');
  const insertUser = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const updateDisplayName = db.prepare('UPDATE users SET display_name = ? WHERE id = ?');
  const updateRole = db.prepare('UPDATE users SET role = ? WHERE id = ?');
  const updatePassword = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  const countAdmins = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
  const deleteOtherSessions = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?');
  const deleteAllSessions = db.prepare('DELETE FROM sessions WHERE user_id = ?');

  function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only an admin can manage team members.', code: 'ADMIN_ONLY' });
    }
    next();
  }

  router.get('/', (req, res) => {
    res.json({ users: listUsers.all().map(toPublicUser) });
  });

  router.post('/', requireAdmin, (req, res) => {
    const body = req.body || {};
    const displayName = normalizeDisplayName(body.displayName);
    const username = normalizeUsername(body.username);
    const password = validatePassword(body.password);
    const role = normalizeRole(body.role, { allowEmpty: true }) || 'member';
    const passwordHash = hashPassword(password);
    const now = new Date().toISOString();
    let result;
    try {
      result = insertUser.run(username, displayName, passwordHash, role, now);
    } catch (err) {
      if (isUniqueError(err)) {
        throw new HttpError(409, 'USERNAME_TAKEN', 'That username is already taken.');
      }
      throw err;
    }
    const row = getUser.get(Number(result.lastInsertRowid));
    res.status(201).json({ user: toPublicUser(row) });
  });

  router.patch('/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new HttpError(404, 'USER_NOT_FOUND', 'User not found.');
    }
    const target = getUser.get(id);
    if (!target) {
      throw new HttpError(404, 'USER_NOT_FOUND', 'User not found.');
    }
    const body = req.body || {};
    const hasDisplayName = body.displayName !== undefined;
    const hasPassword = body.password !== undefined;
    const hasRole = body.role !== undefined;
    if (!hasDisplayName && !hasPassword && !hasRole) {
      throw new HttpError(400, 'INVALID_INPUT', 'Nothing to update.');
    }

    let displayName;
    let passwordHash;
    let role;
    if (hasDisplayName) displayName = normalizeDisplayName(body.displayName);
    if (hasPassword) passwordHash = hashPassword(validatePassword(body.password, 'New password'));
    if (hasRole) role = normalizeRole(body.role);
    if (hasRole && target.role === 'admin' && role === 'member' && countAdmins.get().count <= 1) {
      throw new HttpError(409, 'LAST_ADMIN', 'At least one admin must remain.');
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      if (hasDisplayName) updateDisplayName.run(displayName, id);
      if (hasRole) updateRole.run(role, id);
      if (hasPassword) {
        updatePassword.run(passwordHash, id);
        if (id === req.user.id) {
          deleteOtherSessions.run(id, req.sessionTokenHash);
        } else {
          deleteAllSessions.run(id);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    res.json({ user: toPublicUser(getUser.get(id)) });
  });

  return router;
}

module.exports = { createUsersRouter };
