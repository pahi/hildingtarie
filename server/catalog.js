'use strict';

const { serializeProduct } = require('./validation');

/**
 * Shared product/barcode lookup helpers. A product's own `products.barcode`
 * is its primary code; additional codes live in `product_aliases` and all
 * resolve to the same stock record.
 */
function createCatalog(db) {
  const getById = db.prepare('SELECT * FROM products WHERE id = ?');
  const getByPrimaryBarcode = db.prepare('SELECT * FROM products WHERE barcode = ?');
  const getByAliasBarcode = db.prepare(
    'SELECT p.* FROM product_aliases a JOIN products p ON p.id = a.product_id WHERE a.barcode = ?'
  );
  const getAliasOwner = db.prepare('SELECT product_id FROM product_aliases WHERE barcode = ?');
  const listAliases = db.prepare(
    'SELECT barcode FROM product_aliases WHERE product_id = ? ORDER BY created_at, barcode'
  );
  const insertAlias = db.prepare('INSERT INTO product_aliases (barcode, product_id, created_at) VALUES (?, ?, ?)');
  const deleteAlias = db.prepare('DELETE FROM product_aliases WHERE product_id = ? AND barcode = ?');

  function listAliasesFor(productId) {
    return listAliases.all(productId).map((row) => row.barcode);
  }

  function withAliases(row) {
    return { ...serializeProduct(row), aliases: listAliasesFor(row.id) };
  }

  function findRowByBarcode(barcode) {
    return getByPrimaryBarcode.get(barcode) || getByAliasBarcode.get(barcode) || null;
  }

  return {
    getById,
    getByPrimaryBarcode,
    getAliasOwner,
    listAliasesFor,
    insertAlias,
    deleteAlias,
    withAliases,
    findRowByBarcode
  };
}

module.exports = { createCatalog };
