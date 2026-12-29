'use strict';

const express = require('express');
const { HttpError } = require('../errors');
const { withTransaction } = require('../db');
const {
  cleanString,
  parseInteger,
  normalizeBarcode,
  normalizeOptionalBarcode,
  serializeProduct,
  CATEGORY_FALLBACK,
  UNIT_FALLBACK
} = require('../validation');

function isUniqueError(err) {
  return Boolean(err && /UNIQUE constraint failed/i.test(String(err.message || '')));
}

function createProductsRouter({ db }) {
  const router = express.Router();
  const getById = db.prepare('SELECT * FROM products WHERE id = ?');
  const getByBarcode = db.prepare('SELECT * FROM products WHERE barcode = ?');
  const insertProduct = db.prepare(`
    INSERT INTO products
      (barcode, name, brand, category, unit, quantity, reorder_level, notes, archived, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `);
  const insertMovement = db.prepare(`
    INSERT INTO stock_movements (product_id, user_id, kind, quantity, note, created_at)
    VALUES (?, ?, 'in', ?, ?, ?)
  `);
  const listCategories = db.prepare(
    "SELECT DISTINCT category FROM products WHERE archived = 0 AND TRIM(category) <> '' ORDER BY category COLLATE NOCASE"
  );

  router.get('/lookup', (req, res) => {
    const barcode = normalizeBarcode(req.query.barcode);
    const row = getByBarcode.get(barcode);
    if (!row) {
      throw new HttpError(404, 'NOT_FOUND', 'No product is linked to that code yet.');
    }
    res.json({ product: serializeProduct(row) });
  });

  router.get('/', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 40) : '';
    const status = ['all', 'low', 'out', 'in_stock'].includes(req.query.status) ? req.query.status : 'all';
    const archived = req.query.archived === '1' || req.query.archived === 'true';

    const where = ['archived = ?'];
    const params = [archived ? 1 : 0];

    if (q) {
      const needle = q.toLowerCase();
      where.push(`(
        instr(lower(name), ?) > 0 OR
        instr(lower(brand), ?) > 0 OR
        instr(lower(COALESCE(barcode, '')), ?) > 0 OR
        instr(lower(category), ?) > 0
      )`);
      params.push(needle, needle, needle, needle);
    }
    if (category) {
      where.push('category = ?');
      params.push(category);
    }
    if (status === 'low') {
      where.push('quantity > 0 AND quantity <= reorder_level');
    } else if (status === 'out') {
      where.push('quantity = 0');
    } else if (status === 'in_stock') {
      where.push('quantity > 0');
    }

    const rows = db
      .prepare(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE, id`)
      .all(...params);

    res.json({
      products: rows.map(serializeProduct),
      categories: listCategories.all().map((row) => row.category)
    });
  });

  router.post('/', (req, res) => {
    const body = req.body || {};
    const barcode = normalizeOptionalBarcode(body.barcode);
    const name = cleanString(body.name, { label: 'Product name', max: 120, required: true });
    const brand = cleanString(body.brand, { label: 'Brand', max: 80 });
    const category = cleanString(body.category, { label: 'Category', max: 40, fallback: CATEGORY_FALLBACK });
    const unit = cleanString(body.unit, { label: 'Unit', max: 20, fallback: UNIT_FALLBACK });
    const reorderLevel = parseInteger(body.reorderLevel, {
      label: 'Low-stock level',
      min: 0,
      max: 99999,
      required: false,
      fallback: 2
    });
    const notes = cleanString(body.notes, { label: 'Notes', max: 300 });
    const initialQuantity = parseInteger(body.initialQuantity, {
      label: 'Initial quantity',
      min: 0,
      max: 99999,
      required: false,
      fallback: 0
    });
    const initialNote = cleanString(body.note, { label: 'Note', max: 300 });
    const now = new Date().toISOString();

    let productId;
    withTransaction(db, () => {
      let result;
      try {
        result = insertProduct.run(
          barcode,
          name,
          brand,
          category,
          unit,
          initialQuantity,
          reorderLevel,
          notes,
          now,
          now
        );
      } catch (err) {
        if (isUniqueError(err)) {
          throw new HttpError(409, 'DUPLICATE_BARCODE', 'A product with this barcode already exists (it may be archived).');
        }
        throw err;
      }
      productId = Number(result.lastInsertRowid);
      if (initialQuantity > 0) {
        insertMovement.run(productId, req.user.id, initialQuantity, initialNote, now);
      }
    });

    res.status(201).json({ product: serializeProduct(getById.get(productId)) });
  });

  router.patch('/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }
    const existing = getById.get(id);
    if (!existing) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }
    const body = req.body || {};
    const sets = [];
    const params = [];

    if (body.barcode !== undefined) {
      sets.push('barcode = ?');
      params.push(normalizeOptionalBarcode(body.barcode));
    }
    if (body.name !== undefined) {
      sets.push('name = ?');
      params.push(cleanString(body.name, { label: 'Product name', max: 120, required: true }));
    }
    if (body.brand !== undefined) {
      sets.push('brand = ?');
      params.push(cleanString(body.brand, { label: 'Brand', max: 80 }));
    }
    if (body.category !== undefined) {
      sets.push('category = ?');
      params.push(cleanString(body.category, { label: 'Category', max: 40, fallback: CATEGORY_FALLBACK }));
    }
    if (body.unit !== undefined) {
      sets.push('unit = ?');
      params.push(cleanString(body.unit, { label: 'Unit', max: 20, fallback: UNIT_FALLBACK }));
    }
    if (body.reorderLevel !== undefined) {
      sets.push('reorder_level = ?');
      params.push(
        parseInteger(body.reorderLevel, {
          label: 'Low-stock level',
          min: 0,
          max: 99999,
          required: false,
          fallback: 2
        })
      );
    }
    if (body.notes !== undefined) {
      sets.push('notes = ?');
      params.push(cleanString(body.notes, { label: 'Notes', max: 300 }));
    }
    if (body.archived !== undefined) {
      if (typeof body.archived !== 'boolean') {
        throw new HttpError(400, 'INVALID_INPUT', 'Archived must be true or false.');
      }
      if (body.archived && existing.quantity > 0) {
        throw new HttpError(409, 'IN_STOCK', 'Check out all remaining stock before archiving this product.');
      }
      sets.push('archived = ?');
      params.push(body.archived ? 1 : 0);
    }

    if (sets.length === 0) {
      throw new HttpError(400, 'INVALID_INPUT', 'Nothing to update.');
    }

    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), id);

    try {
      db.prepare(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    } catch (err) {
      if (isUniqueError(err)) {
        throw new HttpError(409, 'DUPLICATE_BARCODE', 'Another product already uses that barcode.');
      }
      throw err;
    }

    res.json({ product: serializeProduct(getById.get(id)) });
  });

  return router;
}

module.exports = { createProductsRouter };
