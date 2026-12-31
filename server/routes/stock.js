'use strict';

const express = require('express');
const { HttpError } = require('../errors');
const { withTransaction } = require('../db');
const { createCatalog } = require('../catalog');
const {
  cleanString,
  parseInteger,
  normalizeBarcode,
  CATEGORY_FALLBACK,
  UNIT_FALLBACK
} = require('../validation');

function isUniqueError(err) {
  return Boolean(err && /UNIQUE constraint failed/i.test(String(err.message || '')));
}

function createStockRouter({ db }) {
  const router = express.Router();
  const catalog = createCatalog(db);
  const { getById, withAliases, findRowByBarcode, insertAlias } = catalog;
  const insertProduct = db.prepare(`
    INSERT INTO products
      (barcode, name, brand, category, unit, quantity, reorder_level, notes, archived, created_at, updated_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `);
  const setQuantity = db.prepare('UPDATE products SET quantity = ?, updated_at = ? WHERE id = ?');
  const insertMovement = db.prepare(`
    INSERT INTO stock_movements (product_id, user_id, kind, quantity, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  router.post('/scan', (req, res) => {
    const body = req.body || {};
    const barcode = normalizeBarcode(body.barcode);
    const action = body.action;
    if (action !== 'in' && action !== 'out') {
      throw new HttpError(400, 'INVALID_INPUT', 'Action must be "in" or "out".');
    }
    const quantity = parseInteger(body.quantity, { label: 'Quantity', min: 1, max: 99999 });
    const note = cleanString(body.note, { label: 'Note', max: 300 });
    let linkProductId = null;
    if (body.linkProductId !== undefined && body.linkProductId !== null && body.linkProductId !== '') {
      linkProductId = parseInteger(body.linkProductId, {
        label: 'Existing product',
        min: 1,
        max: 2147483647
      });
    }
    // Only validated when a new product has to be created.
    const newName = body.name === undefined ? '' : cleanString(body.name, { label: 'Product name', max: 120 });
    const newBrand = body.brand === undefined ? '' : cleanString(body.brand, { label: 'Brand', max: 80 });
    const newCategory =
      body.category === undefined ? CATEGORY_FALLBACK : cleanString(body.category, { label: 'Category', max: 40, fallback: CATEGORY_FALLBACK });
    const newUnit = body.unit === undefined ? UNIT_FALLBACK : cleanString(body.unit, { label: 'Unit', max: 20, fallback: UNIT_FALLBACK });
    const newReorder = parseInteger(body.reorderLevel, {
      label: 'Low-stock level',
      min: 0,
      max: 99999,
      required: false,
      fallback: 1
    });
    const newNotes = body.notes === undefined ? '' : cleanString(body.notes, { label: 'Notes', max: 300 });

    const now = new Date().toISOString();
    let result;

    withTransaction(db, () => {
      const existing = findRowByBarcode(barcode);

      if (existing) {
        if (linkProductId !== null && linkProductId !== existing.id) {
          throw new HttpError(
            409,
            'CODE_ALREADY_LINKED',
            `That code is already linked to “${existing.name}”.`,
            { productId: existing.id, productName: existing.name }
          );
        }
        if (existing.archived) {
          throw new HttpError(409, 'ARCHIVED', 'This product is archived. Restore it in Inventory before changing stock.');
        }
        if (action === 'out' && quantity > existing.quantity) {
          throw new HttpError(409, 'INSUFFICIENT_STOCK', `Only ${existing.quantity} ${existing.unit} left in stock.`, {
            available: existing.quantity
          });
        }
        const nextQuantity = action === 'in' ? existing.quantity + quantity : existing.quantity - quantity;
        setQuantity.run(nextQuantity, now, existing.id);
        insertMovement.run(existing.id, req.user.id, action, quantity, note, now);
        result = { product: withAliases(getById.get(existing.id)), created: false, linked: false };
        return;
      }

      if (linkProductId !== null) {
        const target = getById.get(linkProductId);
        if (!target) {
          throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'The selected product no longer exists.');
        }
        if (target.archived) {
          throw new HttpError(409, 'ARCHIVED', 'This product is archived. Restore it before changing stock.');
        }
        if (action === 'out' && quantity > target.quantity) {
          throw new HttpError(409, 'INSUFFICIENT_STOCK', `Only ${target.quantity} ${target.unit} left in stock.`, {
            available: target.quantity
          });
        }
        try {
          insertAlias.run(barcode, target.id, now);
        } catch (err) {
          if (isUniqueError(err)) {
            throw new HttpError(409, 'DUPLICATE_BARCODE', 'This barcode is already linked to another product.');
          }
          throw err;
        }
        const nextQuantity = action === 'in' ? target.quantity + quantity : target.quantity - quantity;
        setQuantity.run(nextQuantity, now, target.id);
        insertMovement.run(target.id, req.user.id, action, quantity, note, now);
        result = { product: withAliases(getById.get(target.id)), created: false, linked: true };
        return;
      }

      if (action === 'out') {
        throw new HttpError(404, 'UNKNOWN_PRODUCT', "This code isn't in inventory yet. Check it in first.");
      }
      if (!newName) {
        throw new HttpError(400, 'NAME_REQUIRED', 'Give this product a name before checking it in.');
      }

      let insertResult;
      try {
        insertResult = insertProduct.run(
          barcode,
          newName,
          newBrand,
          newCategory,
          newUnit,
          quantity,
          newReorder,
          newNotes,
          now,
          now,
          req.user.id
        );
      } catch (err) {
        if (isUniqueError(err)) {
          throw new HttpError(409, 'DUPLICATE_BARCODE', 'This barcode is already linked to another product.');
        }
        throw err;
      }
      const productId = Number(insertResult.lastInsertRowid);
      insertMovement.run(productId, req.user.id, 'in', quantity, note, now);
      result = { product: withAliases(getById.get(productId)), created: true, linked: false };
    });

    res.json(result);
  });

  router.post('/products/:id/stock', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }
    const body = req.body || {};
    const action = body.action;
    if (action !== 'in' && action !== 'out') {
      throw new HttpError(400, 'INVALID_INPUT', 'Action must be "in" or "out".');
    }
    const quantity = parseInteger(body.quantity, { label: 'Quantity', min: 1, max: 99999 });
    const note = cleanString(body.note, { label: 'Note', max: 300 });
    const now = new Date().toISOString();
    let result;

    withTransaction(db, () => {
      const existing = getById.get(id);
      if (!existing) {
        throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      }
      if (existing.archived) {
        throw new HttpError(409, 'ARCHIVED', 'This product is archived. Restore it before changing stock.');
      }
      if (action === 'out' && quantity > existing.quantity) {
        throw new HttpError(409, 'INSUFFICIENT_STOCK', `Only ${existing.quantity} ${existing.unit} left in stock.`, {
          available: existing.quantity
        });
      }
      const nextQuantity = action === 'in' ? existing.quantity + quantity : existing.quantity - quantity;
      setQuantity.run(nextQuantity, now, existing.id);
      insertMovement.run(existing.id, req.user.id, action, quantity, note, now);
      result = { product: withAliases(getById.get(existing.id)) };
    });

    res.json(result);
  });

  router.get('/movements', (req, res) => {
    const limit = parseInteger(req.query.limit, {
      label: 'Limit',
      min: 1,
      max: 100,
      required: false,
      fallback: 30
    });
    const offset = parseInteger(req.query.offset, {
      label: 'Offset',
      min: 0,
      max: 1000000,
      required: false,
      fallback: 0
    });
    let productId;
    if (req.query.productId !== undefined && req.query.productId !== '') {
      productId = parseInteger(req.query.productId, { label: 'Product', min: 1 });
    }

    const where = productId ? 'WHERE m.product_id = ?' : '';
    const filterParams = productId ? [productId] : [];
    const total = db
      .prepare(`SELECT COUNT(*) AS count FROM stock_movements m ${where}`)
      .get(...filterParams).count;
    const rows = db
      .prepare(`
        SELECT
          m.id, m.product_id, m.user_id, m.kind, m.quantity, m.note, m.created_at,
          p.name AS product_name, p.barcode AS product_barcode, p.unit AS product_unit,
          u.display_name AS user_display_name, u.username AS user_username
        FROM stock_movements m
        JOIN products p ON p.id = m.product_id
        JOIN users u ON u.id = m.user_id
        ${where}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(...filterParams, limit, offset)
      .map((row) => ({
        id: row.id,
        productId: row.product_id,
        productName: row.product_name,
        productBarcode: row.product_barcode,
        productUnit: row.product_unit,
        userId: row.user_id,
        userDisplayName: row.user_display_name,
        username: row.user_username,
        kind: row.kind,
        quantity: row.quantity,
        note: row.note,
        createdAt: row.created_at
      }));

    res.json({
      movements: rows,
      total,
      hasMore: offset + rows.length < total
    });
  });

  router.get('/stats', (req, res) => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const productStats = db
      .prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN archived = 0 THEN 1 ELSE 0 END), 0) AS products,
          COALESCE(SUM(CASE WHEN archived = 0 THEN quantity ELSE 0 END), 0) AS units,
          COALESCE(SUM(CASE WHEN archived = 0 AND quantity = 0 THEN 1 ELSE 0 END), 0) AS out_of_stock,
          COALESCE(SUM(CASE WHEN archived = 0 AND quantity > 0 AND quantity <= reorder_level THEN 1 ELSE 0 END), 0) AS low_stock,
          COALESCE(SUM(CASE WHEN archived = 1 THEN 1 ELSE 0 END), 0) AS archived
        FROM products
      `)
      .get();
    const movementStats = db
      .prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN kind = 'in' THEN quantity ELSE 0 END), 0) AS checked_in,
          COALESCE(SUM(CASE WHEN kind = 'out' THEN quantity ELSE 0 END), 0) AS checked_out
        FROM stock_movements
        WHERE created_at >= ?
      `)
      .get(startOfToday);

    res.json({
      products: productStats.products,
      units: productStats.units,
      lowStock: productStats.low_stock,
      outOfStock: productStats.out_of_stock,
      archived: productStats.archived,
      checkedInToday: movementStats.checked_in,
      checkedOutToday: movementStats.checked_out
    });
  });

  return router;
}

module.exports = { createStockRouter };
