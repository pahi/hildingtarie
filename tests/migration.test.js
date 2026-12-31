'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDatabase } = require('../server/db');

test('legacy databases gain created_by and backfill creators from first stock-in', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hildingtarie-migration-'));
  const dbPath = path.join(dir, 'hildingtarie.sqlite');
  try {
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        created_at TEXT NOT NULL
      );
      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        barcode TEXT UNIQUE,
        name TEXT NOT NULL,
        brand TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'Other',
        unit TEXT NOT NULL DEFAULT 'pcs',
        quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
        reorder_level INTEGER NOT NULL DEFAULT 1 CHECK (reorder_level >= 0),
        notes TEXT NOT NULL DEFAULT '',
        archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES
        (1, 'alice', 'Alice', 'unused', 'admin', '2026-01-01T00:00:00.000Z'),
        (2, 'bob', 'Bob', 'unused', 'member', '2026-01-01T00:00:00.000Z');
      INSERT INTO products (id, barcode, name, quantity, created_at, updated_at) VALUES
        (1, 'LEGACY-1', 'Legacy Product', 2, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO stock_movements (product_id, user_id, kind, quantity, note, created_at) VALUES
        (1, 2, 'in', 2, 'Added by Bob', '2026-01-02T00:00:00.000Z'),
        (1, 1, 'out', 1, 'Used by Alice', '2026-01-03T00:00:00.000Z');
    `);
    raw.close();

    const db = openDatabase(dbPath);
    const columns = db.prepare('PRAGMA table_info(products)').all().map((column) => column.name);
    assert.ok(columns.includes('created_by'));
    const legacy = db.prepare('SELECT created_by FROM products WHERE id = 1').get();
    assert.equal(legacy.created_by, 2, 'earliest stock-in user is backfilled as creator');

    db.prepare('INSERT INTO products (name, created_at, updated_at, created_by) VALUES (?, ?, ?, ?)').run(
      'New Product',
      '2026-01-04T00:00:00.000Z',
      '2026-01-04T00:00:00.000Z',
      1
    );
    assert.equal(db.prepare("SELECT created_by FROM products WHERE name = 'New Product'").get().created_by, 1);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
