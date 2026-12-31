'use strict';

const express = require('express');
const { HttpError } = require('../errors');
const { withTransaction } = require('../db');
const { createCatalog } = require('../catalog');
const {
  cleanString,
  parseInteger,
  normalizeBarcode,
  normalizeOptionalBarcode,
  CATEGORY_FALLBACK,
  UNIT_FALLBACK
} = require('../validation');

function isUniqueError(err) {
  return Boolean(err && /UNIQUE constraint failed/i.test(String(err.message || '')));
}

function parseProductId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  }
  return id;
}

function createProductsRouter({ db }) {
  const router = express.Router();
  const catalog = createCatalog(db);
  const {
    getById,
    getByPrimaryBarcode,
    getAliasOwner,
    insertAlias,
    deleteAlias,
    withAliases,
    findRowByBarcode
  } = catalog;

  const insertProduct = db.prepare(`
    INSERT INTO products
      (barcode, name, brand, category, unit, quantity, reorder_level, notes, archived, created_at, updated_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `);
  const insertMovement = db.prepare(`
    INSERT INTO stock_movements (product_id, user_id, kind, quantity, note, created_at)
    VALUES (?, ?, 'in', ?, ?, ?)
  `);
  const listCategories = db.prepare(
    "SELECT DISTINCT category FROM products WHERE archived = 0 AND TRIM(category) <> '' ORDER BY category COLLATE NOCASE"
  );
  const moveMovements = db.prepare('UPDATE stock_movements SET product_id = ? WHERE product_id = ?');
  const moveAliases = db.prepare('UPDATE product_aliases SET product_id = ? WHERE product_id = ?');
  const updateBarcode = db.prepare('UPDATE products SET barcode = ? WHERE id = ?');
  const clearSourceBarcode = db.prepare('UPDATE products SET barcode = NULL WHERE id = ?');
  const updateQuantity = db.prepare('UPDATE products SET quantity = ?, updated_at = ? WHERE id = ?');
  const deleteProduct = db.prepare('DELETE FROM products WHERE id = ?');

  function barcodeInUseError(owner) {
    return new HttpError(
      409,
      'BARCODE_IN_USE',
      `That code already belongs to “${owner.name}”. Merge that product into this one instead.`,
      { productId: owner.id, productName: owner.name }
    );
  }

  router.get('/lookup', (req, res) => {
    const barcode = normalizeBarcode(req.query.barcode);
    const row = findRowByBarcode(barcode);
    if (!row) {
      throw new HttpError(404, 'NOT_FOUND', 'No product is linked to that code yet.');
    }
    res.json({ product: withAliases(row) });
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
        instr(lower(category), ?) > 0 OR
        EXISTS (
          SELECT 1 FROM product_aliases a
          WHERE a.product_id = products.id AND instr(lower(a.barcode), ?) > 0
        )
      )`);
      params.push(needle, needle, needle, needle, needle);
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
      products: rows.map(withAliases),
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
      fallback: 1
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
      if (barcode !== null) {
        const owner = findRowByBarcode(barcode);
        if (owner) {
          throw new HttpError(409, 'DUPLICATE_BARCODE', 'A product with this barcode already exists (it may be archived).');
        }
      }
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
          now,
          req.user.id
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

    res.status(201).json({ product: withAliases(getById.get(productId)) });
  });

  router.patch('/:id', (req, res) => {
    const id = parseProductId(req.params.id);
    const existing = getById.get(id);
    if (!existing) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }
    const body = req.body || {};
    const sets = [];
    const params = [];
    let clearOwnAlias = null;
    let preserveOldPrimary = null;

    if (body.barcode !== undefined) {
      const newBarcode = normalizeOptionalBarcode(body.barcode);
      if (newBarcode !== null && newBarcode !== existing.barcode) {
        const primaryOwner = getByPrimaryBarcode.get(newBarcode);
        if (primaryOwner && primaryOwner.id !== id) {
          throw new HttpError(409, 'DUPLICATE_BARCODE', 'Another product already uses that barcode.');
        }
        const aliasOwner = getAliasOwner.get(newBarcode);
        if (aliasOwner) {
          if (aliasOwner.product_id !== id) {
            const owner = getById.get(aliasOwner.product_id);
            throw new HttpError(
              409,
              'DUPLICATE_BARCODE',
              owner ? `That barcode is already linked to “${owner.name}”.` : 'Another product already uses that barcode.'
            );
          }
          clearOwnAlias = newBarcode;
        }
        // Keep the old primary code working as a linked alias when replacing
        // the primary barcode with a different non-empty code.
        if (existing.barcode) preserveOldPrimary = existing.barcode;
      }
      sets.push('barcode = ?');
      params.push(newBarcode);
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
          fallback: 1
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

    withTransaction(db, () => {
      try {
        if (clearOwnAlias) deleteAlias.run(id, clearOwnAlias);
        db.prepare(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`).run(...params);
        if (preserveOldPrimary) {
          insertAlias.run(preserveOldPrimary, id, new Date().toISOString());
        }
      } catch (err) {
        if (isUniqueError(err)) {
          throw new HttpError(409, 'DUPLICATE_BARCODE', 'Another product already uses that barcode.');
        }
        throw err;
      }
    });

    res.json({ product: withAliases(getById.get(id)) });
  });

  router.post('/:id/aliases', (req, res) => {
    const id = parseProductId(req.params.id);
    const product = getById.get(id);
    if (!product) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }
    const barcode = normalizeBarcode((req.body || {}).barcode);

    if (product.barcode === barcode) {
      throw new HttpError(409, 'ALIAS_EXISTS', 'That code is already this product’s primary barcode.');
    }
    const primaryOwner = getByPrimaryBarcode.get(barcode);
    if (primaryOwner && primaryOwner.id !== id) {
      throw barcodeInUseError(primaryOwner);
    }
    const aliasOwner = getAliasOwner.get(barcode);
    if (aliasOwner) {
      if (aliasOwner.product_id === id) {
        throw new HttpError(409, 'ALIAS_EXISTS', 'That code is already linked to this product.');
      }
      const owner = getById.get(aliasOwner.product_id);
      if (owner) throw barcodeInUseError(owner);
      throw new HttpError(409, 'BARCODE_IN_USE', 'That code is already linked to another product.');
    }

    try {
      insertAlias.run(barcode, id, new Date().toISOString());
    } catch (err) {
      if (isUniqueError(err)) {
        throw new HttpError(409, 'BARCODE_IN_USE', 'That code is already linked to another product.');
      }
      throw err;
    }

    res.status(201).json({ product: withAliases(getById.get(id)) });
  });

  router.delete('/:id/aliases', (req, res) => {
    const id = parseProductId(req.params.id);
    if (!getById.get(id)) {
      throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }
    const barcode = normalizeBarcode((req.body || {}).barcode);
    const result = deleteAlias.run(id, barcode);
    if (Number(result.changes) === 0) {
      throw new HttpError(404, 'ALIAS_NOT_FOUND', 'That code is not linked to this product.');
    }
    res.json({ product: withAliases(getById.get(id)) });
  });

  router.post('/:id/merge', (req, res) => {
    const targetId = parseProductId(req.params.id);
    const body = req.body || {};
    if (!Array.isArray(body.sourceIds) || body.sourceIds.length === 0) {
      throw new HttpError(400, 'INVALID_INPUT', 'Choose at least one other product to merge.');
    }
    const uniqueIds = [
      ...new Set(
        body.sourceIds.map((value) =>
          parseInteger(value, { label: 'Product to merge', min: 1, max: 2147483647 })
        )
      )
    ];
    const sourceIds = uniqueIds.filter((sourceId) => sourceId !== targetId);
    if (sourceIds.length === 0) {
      throw new HttpError(400, 'INVALID_INPUT', 'Choose at least one other product to merge.');
    }

    const now = new Date().toISOString();
    let result;
    withTransaction(db, () => {
      const target = getById.get(targetId);
      if (!target) {
        throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      }
      if (target.archived) {
        throw new HttpError(409, 'ARCHIVED', 'Restore this product before merging other items into it.');
      }

      const sources = [];
      for (const sourceId of sourceIds) {
        const source = getById.get(sourceId);
        if (!source) {
          throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'One of the selected products no longer exists.');
        }
        sources.push(source);
      }

      let targetBarcode = target.barcode;
      let totalQuantity = target.quantity;

      for (const source of sources) {
        moveMovements.run(targetId, source.id);
        moveAliases.run(targetId, source.id);

        if (source.barcode) {
          // Clear the source row's primary code first: adopting it as the
          // target's primary would otherwise trip the products.barcode UNIQUE
          // constraint while the source row still exists.
          clearSourceBarcode.run(source.id);
          if (targetBarcode === null) {
            updateBarcode.run(source.barcode, targetId);
            targetBarcode = source.barcode;
          } else {
            try {
              insertAlias.run(source.barcode, targetId, now);
            } catch (err) {
              if (isUniqueError(err)) {
                throw new HttpError(409, 'BARCODE_IN_USE', 'One of the selected products has a barcode that is already linked elsewhere.');
              }
              throw err;
            }
          }
        }

        totalQuantity += source.quantity;
        deleteProduct.run(source.id);
      }

      updateQuantity.run(totalQuantity, now, targetId);
      result = { product: withAliases(getById.get(targetId)), mergedIds: sourceIds };
    });

    res.json(result);
  });

  return router;
}

module.exports = { createProductsRouter };
