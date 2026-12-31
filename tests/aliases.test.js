'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../server/db');
const { createApp } = require('../server/app');

class Client {
  constructor(base) {
    this.base = base;
    this.cookies = new Map();
  }

  async request(method, path, body) {
    const headers = {};
    let payload;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    } else if (method !== 'GET') {
      headers['content-type'] = 'application/json';
      payload = '{}';
    }
    if (this.cookies.size) {
      headers.cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const res = await fetch(this.base + path, { method, headers, body: payload });
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const pair = line.split(';')[0];
      const index = pair.indexOf('=');
      if (index === -1) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (!value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, data };
  }

  get(path) {
    return this.request('GET', path);
  }
  post(path, body) {
    return this.request('POST', path, body);
  }
  patch(path, body) {
    return this.request('PATCH', path, body);
  }
  delete(path, body) {
    return this.request('DELETE', path, body);
  }
}

describe('Product barcode aliases and merging', () => {
  let db;
  let server;
  let base;
  let admin;
  let milk;
  let milkB;
  let milkC;
  let milkD;

  before(async () => {
    db = openDatabase(':memory:');
    const app = createApp({ db, allowSignups: false, trustProxy: 0 });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
    admin = new Client(base);
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('sets up an admin and creates separate milk products with different barcodes', async () => {
    const setup = await admin.post('/api/auth/register', {
      displayName: 'Alias Admin',
      username: 'aliasadmin',
      password: 'alias-password-123'
    });
    assert.equal(setup.status, 201);

    const a = await admin.post('/api/products', {
      barcode: 'MILK-A',
      name: 'Milk A',
      unit: 'carton',
      initialQuantity: 3,
      reorderLevel: 2
    });
    assert.equal(a.status, 201);
    assert.deepEqual(a.data.product.aliases, []);
    milk = a.data.product;

    const b = await admin.post('/api/products', {
      barcode: 'MILK-B',
      name: 'Milk B',
      unit: 'carton',
      initialQuantity: 2
    });
    assert.equal(b.status, 201);
    milkB = b.data.product;

    const c = await admin.post('/api/products', {
      barcode: 'MILK-C',
      name: 'Milk C',
      unit: 'carton',
      initialQuantity: 4
    });
    assert.equal(c.status, 201);
    milkC = c.data.product;
  });

  it('merges two or more products into one stock item and keeps every barcode working', async () => {
    const merged = await admin.post(`/api/products/${milk.id}/merge`, {
      sourceIds: [milkB.id, milkC.id]
    });
    assert.equal(merged.status, 200);
    assert.equal(merged.data.product.id, milk.id);
    assert.equal(merged.data.product.quantity, 9);
    assert.deepEqual([...merged.data.product.aliases].sort(), ['MILK-B', 'MILK-C']);
    assert.deepEqual(merged.data.mergedIds.sort((x, y) => x - y), [milkB.id, milkC.id].sort((x, y) => x - y));

    const list = await admin.get('/api/products');
    assert.equal(list.status, 200);
    assert.equal(list.data.products.length, 1);
    assert.equal(list.data.products[0].id, milk.id);

    const lookupB = await admin.get('/api/products/lookup?barcode=MILK-B');
    assert.equal(lookupB.status, 200);
    assert.equal(lookupB.data.product.id, milk.id);
    assert.deepEqual([...lookupB.data.product.aliases].sort(), ['MILK-B', 'MILK-C']);

    const searchAlias = await admin.get('/api/products?q=MILK-C');
    assert.equal(searchAlias.data.products.length, 1);
    assert.equal(searchAlias.data.products[0].id, milk.id);

    const outViaAlias = await admin.post('/api/scan', {
      barcode: 'MILK-B',
      action: 'out',
      quantity: 2,
      note: 'Different pack'
    });
    assert.equal(outViaAlias.status, 200);
    assert.equal(outViaAlias.data.product.id, milk.id);
    assert.equal(outViaAlias.data.product.quantity, 7);

    const movements = await admin.get(`/api/movements?productId=${milk.id}&limit=100`);
    assert.equal(movements.status, 200);
    assert.equal(movements.data.movements.length, 4); // 3 initial stock-ins + 1 out
    assert.ok(movements.data.movements.every((movement) => movement.productId === milk.id));
    assert.ok(movements.data.movements.every((movement) => movement.productName === 'Milk A'));

    const stats = await admin.get('/api/stats');
    assert.equal(stats.data.products, 1);
    assert.equal(stats.data.units, 7);
  });

  it('adds, removes and looks up manual barcode aliases', async () => {
    const added = await admin.post(`/api/products/${milk.id}/aliases`, { barcode: 'MILK-D' });
    assert.equal(added.status, 201);
    assert.ok(added.data.product.aliases.includes('MILK-D'));

    const lookup = await admin.get('/api/products/lookup?barcode=MILK-D');
    assert.equal(lookup.status, 200);
    assert.equal(lookup.data.product.id, milk.id);

    const checkIn = await admin.post('/api/scan', { barcode: 'MILK-D', action: 'in', quantity: 2 });
    assert.equal(checkIn.status, 200);
    assert.equal(checkIn.data.product.quantity, 9);

    const duplicate = await admin.post(`/api/products/${milk.id}/aliases`, { barcode: 'MILK-D' });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.code, 'ALIAS_EXISTS');

    const primaryDuplicate = await admin.post(`/api/products/${milk.id}/aliases`, { barcode: 'MILK-A' });
    assert.equal(primaryDuplicate.status, 409);

    const removed = await admin.delete(`/api/products/${milk.id}/aliases`, { barcode: 'MILK-D' });
    assert.equal(removed.status, 200);
    assert.ok(!removed.data.product.aliases.includes('MILK-D'));

    const lookupAfterRemove = await admin.get('/api/products/lookup?barcode=MILK-D');
    assert.equal(lookupAfterRemove.status, 404);

    const removeAgain = await admin.delete(`/api/products/${milk.id}/aliases`, { barcode: 'MILK-D' });
    assert.equal(removeAgain.status, 404);
    assert.equal(removeAgain.data.code, 'ALIAS_NOT_FOUND');

    const duplicateProduct = await admin.post('/api/products', {
      barcode: 'MILK-B',
      name: 'Duplicate alias product',
      initialQuantity: 1
    });
    assert.equal(duplicateProduct.status, 409);
    assert.equal(duplicateProduct.data.code, 'DUPLICATE_BARCODE');
  });

  it('links an unknown scanned code to an existing product while checking stock', async () => {
    const linkedIn = await admin.post('/api/scan', {
      barcode: 'MILK-E',
      action: 'in',
      quantity: 3,
      linkProductId: milk.id,
      note: 'New pack'
    });
    assert.equal(linkedIn.status, 200);
    assert.equal(linkedIn.data.linked, true);
    assert.equal(linkedIn.data.product.id, milk.id);
    assert.equal(linkedIn.data.product.quantity, 12);
    assert.ok(linkedIn.data.product.aliases.includes('MILK-E'));

    const lookupE = await admin.get('/api/products/lookup?barcode=MILK-E');
    assert.equal(lookupE.status, 200);
    assert.equal(lookupE.data.product.id, milk.id);

    const outE = await admin.post('/api/scan', { barcode: 'MILK-E', action: 'out', quantity: 1 });
    assert.equal(outE.status, 200);
    assert.equal(outE.data.product.quantity, 11);

    // Failed check-out rolls back the alias and stock changes.
    const tooMuch = await admin.post('/api/scan', {
      barcode: 'MILK-F',
      action: 'out',
      quantity: 99,
      linkProductId: milk.id
    });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.data.code, 'INSUFFICIENT_STOCK');
    const lookupF = await admin.get('/api/products/lookup?barcode=MILK-F');
    assert.equal(lookupF.status, 404);

    const missingTarget = await admin.post('/api/scan', {
      barcode: 'MILK-F',
      action: 'in',
      quantity: 1,
      linkProductId: 99999
    });
    assert.equal(missingTarget.status, 404);
    assert.equal(missingTarget.data.code, 'PRODUCT_NOT_FOUND');
  });

  it('rejects aliases owned by another product and handles primary barcode changes', async () => {
    const d = await admin.post('/api/products', {
      barcode: 'MILK-D',
      name: 'Milk D',
      initialQuantity: 1
    });
    assert.equal(d.status, 201);
    milkD = d.data.product;

    const conflict = await admin.post(`/api/products/${milk.id}/aliases`, { barcode: 'MILK-D' });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.code, 'BARCODE_IN_USE');
    assert.equal(conflict.data.productId, milkD.id);

    const primaryConflict = await admin.patch(`/api/products/${milk.id}`, { barcode: 'MILK-D' });
    assert.equal(primaryConflict.status, 409);
    assert.equal(primaryConflict.data.code, 'DUPLICATE_BARCODE');

    const promoteAlias = await admin.post(`/api/products/${milk.id}/aliases`, { barcode: 'MILK-G' });
    assert.equal(promoteAlias.status, 201);
    const newPrimary = await admin.patch(`/api/products/${milk.id}`, { barcode: 'MILK-G' });
    assert.equal(newPrimary.status, 200);
    assert.equal(newPrimary.data.product.barcode, 'MILK-G');
    assert.ok(!newPrimary.data.product.aliases.includes('MILK-G'));
    assert.ok(newPrimary.data.product.aliases.includes('MILK-A'), 'old primary becomes a linked alias');

    const lookupNew = await admin.get('/api/products/lookup?barcode=MILK-G');
    assert.equal(lookupNew.status, 200);
    assert.equal(lookupNew.data.product.id, milk.id);

    const oldPrimary = await admin.get('/api/products/lookup?barcode=MILK-A');
    assert.equal(oldPrimary.status, 200);
    assert.equal(oldPrimary.data.product.id, milk.id);

    const oldPrimaryScan = await admin.post('/api/scan', { barcode: 'MILK-A', action: 'in', quantity: 1 });
    assert.equal(oldPrimaryScan.status, 200);
    assert.equal(oldPrimaryScan.data.product.barcode, 'MILK-G');
  });

  it('supports products that only have linked codes and no primary barcode', async () => {
    const manual = await admin.post('/api/products', {
      name: 'Manual Almond Milk',
      unit: 'bottle',
      initialQuantity: 1
    });
    assert.equal(manual.status, 201);
    assert.equal(manual.data.product.barcode, null);

    const linked = await admin.post(`/api/products/${manual.data.product.id}/aliases`, { barcode: 'ALMOND-ALT' });
    assert.equal(linked.status, 201);
    assert.deepEqual(linked.data.product.aliases, ['ALMOND-ALT']);

    const lookup = await admin.get('/api/products/lookup?barcode=ALMOND-ALT');
    assert.equal(lookup.status, 200);
    assert.equal(lookup.data.product.id, manual.data.product.id);
    assert.equal(lookup.data.product.barcode, null);

    const out = await admin.post('/api/scan', { barcode: 'ALMOND-ALT', action: 'out', quantity: 1 });
    assert.equal(out.status, 200);
    assert.equal(out.data.product.quantity, 0);
    assert.deepEqual(out.data.product.aliases, ['ALMOND-ALT']);

    // Merging a barcoded product into a manual target with no primary barcode
    // adopts the source barcode as primary and keeps the manual item's alias.
    const barcoded = await admin.post('/api/products', {
      barcode: 'ALMOND-NEW',
      name: 'Almond Milk New Pack',
      unit: 'bottle',
      initialQuantity: 2
    });
    assert.equal(barcoded.status, 201);
    const mergedIntoManual = await admin.post(`/api/products/${manual.data.product.id}/merge`, {
      sourceIds: [barcoded.data.product.id]
    });
    assert.equal(mergedIntoManual.status, 200);
    assert.equal(mergedIntoManual.data.product.barcode, 'ALMOND-NEW');
    assert.equal(mergedIntoManual.data.product.quantity, 2);
    assert.deepEqual(mergedIntoManual.data.product.aliases, ['ALMOND-ALT']);
    const bothLookup = await admin.get('/api/products/lookup?barcode=ALMOND-ALT');
    assert.equal(bothLookup.status, 200);
    assert.equal(bothLookup.data.product.barcode, 'ALMOND-NEW');
  });

  it('validates merge input and protects archived products from being merge targets', async () => {
    const noSources = await admin.post(`/api/products/${milk.id}/merge`, { sourceIds: [] });
    assert.equal(noSources.status, 400);

    const selfOnly = await admin.post(`/api/products/${milk.id}/merge`, { sourceIds: [milk.id] });
    assert.equal(selfOnly.status, 400);

    const missing = await admin.post(`/api/products/${milk.id}/merge`, { sourceIds: [99999] });
    assert.equal(missing.status, 404);

    const empty = await admin.post('/api/products', {
      barcode: 'ARCH-EMPTY',
      name: 'Archived Empty',
      initialQuantity: 0
    });
    assert.equal(empty.status, 201);
    const archived = await admin.patch(`/api/products/${empty.data.product.id}`, { archived: true });
    assert.equal(archived.status, 200);

    const mergeIntoArchived = await admin.post(`/api/products/${empty.data.product.id}/merge`, {
      sourceIds: [milkD.id]
    });
    assert.equal(mergeIntoArchived.status, 409);
    assert.equal(mergeIntoArchived.data.code, 'ARCHIVED');
  });
});
