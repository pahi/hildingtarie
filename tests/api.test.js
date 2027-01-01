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

  async request(method, path, { body, rawBody, headers = {} } = {}) {
    const h = { ...headers };
    let payload;
    if (body !== undefined) {
      h['content-type'] = h['content-type'] || 'application/json';
      payload = JSON.stringify(body);
    } else if (rawBody !== undefined) {
      h['content-type'] = h['content-type'] || 'application/json';
      payload = rawBody;
    } else if (!['GET', 'HEAD'].includes(method)) {
      h['content-type'] = h['content-type'] || 'application/json';
      payload = '{}';
    }
    if (this.cookies.size) {
      h.cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const res = await fetch(this.base + path, { method, headers: h, body: payload });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of setCookies) {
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
    return { status: res.status, data, headers: res.headers };
  }

  get(path) {
    return this.request('GET', path);
  }

  post(path, body, opts = {}) {
    return this.request('POST', path, { body, ...opts });
  }

  patch(path, body, opts = {}) {
    return this.request('PATCH', path, { body, ...opts });
  }
}

describe('Hildingtarie API', () => {
  let db;
  let server;
  let base;
  let admin;
  let bob;
  let milk;
  let apples;

  const PASSWORD = 'correct-horse-battery';
  const BOB_PASSWORD = 'bob-secret-password';

  before(async () => {
    db = openDatabase(':memory:');
    const app = createApp({ db, allowSignups: false, trustProxy: 1 });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
    admin = new Client(base);
    bob = new Client(base);
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('starts in first-run setup mode and validates registration', async () => {
    const status = await admin.get('/api/auth/me');
    assert.equal(status.status, 200);
    assert.equal(status.headers.get('cache-control'), 'no-store');
    assert.equal(status.data.user, null);
    assert.equal(status.data.needsSetup, true);
    assert.equal(status.data.allowSignups, true);

    const weak = await admin.post('/api/auth/register', {
      displayName: 'Alice',
      username: 'alice',
      password: 'short'
    });
    assert.equal(weak.status, 400);
    assert.equal(weak.data.code, 'WEAK_PASSWORD');

    const badName = await admin.post('/api/auth/register', {
      displayName: 'Alice',
      username: 'A!',
      password: PASSWORD
    });
    assert.equal(badName.status, 400);
    assert.equal(badName.data.code, 'INVALID_USERNAME');
  });

  it('registers the first user as admin and establishes a session', async () => {
    const res = await admin.post('/api/auth/register', {
      displayName: 'Alice',
      username: 'alice',
      password: PASSWORD
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.user.username, 'alice');
    assert.equal(res.data.user.displayName, 'Alice');
    assert.equal(res.data.user.role, 'admin');
    assert.match(res.headers.get('set-cookie'), /HttpOnly/);
    assert.match(res.headers.get('set-cookie'), /SameSite=Lax/);

    const me = await admin.get('/api/auth/me');
    assert.equal(me.data.user.username, 'alice');
    assert.equal(me.data.needsSetup, false);
    assert.equal(me.data.allowSignups, false);

    const again = await new Client(base).post('/api/auth/register', {
      displayName: 'Mallory',
      username: 'mallory',
      password: PASSWORD
    });
    assert.equal(again.status, 403);
    assert.equal(again.data.code, 'SIGNUPS_DISABLED');
  });

  it('logs in case-insensitively and rejects bad credentials', async () => {
    const fresh = new Client(base);
    const bad = await fresh.post('/api/auth/login', { username: 'alice', password: 'wrong-password' });
    assert.equal(bad.status, 401);
    assert.equal(bad.data.code, 'BAD_CREDENTIALS');

    const ok = await fresh.post('/api/auth/login', { username: 'ALICE', password: PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.role, 'admin');
    const me = await fresh.get('/api/auth/me');
    assert.equal(me.data.user.username, 'alice');
  });

  it('lets the admin add members, and only admins manage users', async () => {
    const added = await admin.post('/api/users', {
      displayName: 'Bob',
      username: 'bob',
      password: BOB_PASSWORD,
      role: 'member'
    });
    assert.equal(added.status, 201);
    assert.equal(added.data.user.role, 'member');

    const duplicate = await admin.post('/api/users', {
      displayName: 'Bobby',
      username: 'bob',
      password: BOB_PASSWORD
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.code, 'USERNAME_TAKEN');

    const login = await bob.post('/api/auth/login', { username: 'bob', password: BOB_PASSWORD });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.displayName, 'Bob');

    const forbidden = await bob.post('/api/users', {
      displayName: 'Eve',
      username: 'eve',
      password: 'eve-password-123'
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.data.code, 'ADMIN_ONLY');

    const list = await bob.get('/api/users');
    assert.equal(list.status, 200);
    assert.equal(list.data.users.length, 2);
  });

  it('scans an unknown barcode and creates the product on check-in', async () => {
    const unknown = await admin.get('/api/products/lookup?barcode=012345678905');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.data.code, 'NOT_FOUND');

    const cannotOut = await bob.post('/api/scan', {
      barcode: '012345678905',
      action: 'out',
      quantity: 1
    });
    assert.equal(cannotOut.status, 404);
    assert.equal(cannotOut.data.code, 'UNKNOWN_PRODUCT');

    // A 13-digit EAN-13 representation with a leading zero is canonicalised
    // to the 12-digit UPC-A value.
    const missingName = await bob.post('/api/scan', {
      barcode: '0012345678905',
      action: 'in',
      quantity: 3
    });
    assert.equal(missingName.status, 400);
    assert.equal(missingName.data.code, 'NAME_REQUIRED');

    const created = await bob.post('/api/scan', {
      barcode: '0012345678905',
      action: 'in',
      quantity: 3,
      name: 'Whole Milk',
      brand: 'Dairy Co',
      category: 'Dairy',
      unit: 'carton',
      note: 'Fridge'
    });
    assert.equal(created.status, 200);
    assert.equal(created.data.created, true);
    assert.equal(created.data.product.barcode, '012345678905');
    assert.equal(created.data.product.quantity, 3);
    assert.equal(created.data.product.unit, 'carton');
    assert.equal(created.data.product.reorderLevel, 1);
    assert.equal(created.data.product.status, 'ok');
    assert.equal(created.data.product.createdByName, 'Bob');
    assert.equal(created.data.product.createdByUsername, 'bob');
    milk = created.data.product;

    const lookup = await admin.get('/api/products/lookup?barcode=012345678905');
    assert.equal(lookup.status, 200);
    assert.equal(lookup.data.product.name, 'Whole Milk');
    assert.equal(lookup.data.product.quantity, 3);
    assert.equal(lookup.data.product.createdByName, 'Bob');

    const lookup13 = await bob.get('/api/products/lookup?barcode=0012345678905');
    assert.equal(lookup13.status, 200);
    assert.equal(lookup13.data.product.id, milk.id);
  });

  it('checks stock out and in with user attribution and guards overselling', async () => {
    const out = await admin.post('/api/scan', {
      barcode: '012345678905',
      action: 'out',
      quantity: 2,
      note: 'Breakfast'
    });
    assert.equal(out.status, 200);
    assert.equal(out.data.created, false);
    assert.equal(out.data.product.quantity, 1);
    assert.equal(out.data.product.status, 'low');

    const tooMuch = await bob.post('/api/scan', {
      barcode: '012345678905',
      action: 'out',
      quantity: 5
    });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.data.code, 'INSUFFICIENT_STOCK');
    assert.equal(tooMuch.data.available, 1);

    const unchanged = await admin.get('/api/products/lookup?barcode=012345678905');
    assert.equal(unchanged.data.product.quantity, 1);

    const backIn = await bob.post('/api/scan', {
      barcode: '012345678905',
      action: 'in',
      quantity: 4,
      note: 'Weekly shop'
    });
    assert.equal(backIn.status, 200);
    assert.equal(backIn.data.product.quantity, 5);
    milk = backIn.data.product;
  });

  it('creates manual products, including several without barcodes', async () => {
    const created = await admin.post('/api/products', {
      name: 'Loose Apples',
      category: 'Produce',
      unit: 'kg',
      initialQuantity: 6,
      reorderLevel: 3,
      note: 'Market stall'
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.product.barcode, null);
    assert.equal(created.data.product.quantity, 6);
    assert.equal(created.data.product.status, 'ok');
    assert.equal(created.data.product.createdByName, 'Alice');
    assert.equal(created.data.product.createdByUsername, 'alice');
    apples = created.data.product;

    const second = await admin.post('/api/products', {
      name: 'Loose Onions',
      category: 'Produce',
      initialQuantity: 0
    });
    assert.equal(second.status, 201);
    assert.equal(second.data.product.barcode, null);
    assert.equal(second.data.product.quantity, 0);
    assert.equal(second.data.product.status, 'out');
    assert.equal(second.data.product.reorderLevel, 1);

    const duplicate = await admin.post('/api/products', {
      barcode: '0012345678905',
      name: 'Another Milk',
      initialQuantity: 1
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.data.code, 'DUPLICATE_BARCODE');
  });

  it('searches and filters inventory and reports categories', async () => {
    const all = await admin.get('/api/products');
    assert.equal(all.status, 200);
    assert.equal(all.data.products.length, 3);
    assert.deepEqual(all.data.categories, ['Dairy', 'Produce']);
    const byName = Object.fromEntries(all.data.products.map((product) => [product.name, product]));
    assert.equal(byName['Whole Milk'].createdByName, 'Bob');
    assert.equal(byName['Loose Apples'].createdByName, 'Alice');

    const milkSearch = await admin.get('/api/products?q=milk');
    assert.equal(milkSearch.data.products.length, 1);
    assert.equal(milkSearch.data.products[0].name, 'Whole Milk');

    const dairy = await admin.get('/api/products?category=Dairy');
    assert.equal(dairy.data.products.length, 1);
    assert.equal(dairy.data.categories.length, 2);

    const out = await admin.get('/api/products?status=out');
    assert.equal(out.data.products.length, 1);
    assert.equal(out.data.products[0].name, 'Loose Onions');

    const low = await admin.get('/api/products?status=low');
    assert.equal(low.data.products.length, 0);

    // Special LIKE characters are treated literally by instr().
    const literal = await admin.get('/api/products?q=%25');
    assert.equal(literal.data.products.length, 0);
  });

  it('edits products, protects stock while archiving, and restores archived items', async () => {
    const edit = await bob.patch(`/api/products/${milk.id}`, {
      name: 'Whole Milk (2L)',
      reorderLevel: 4,
      notes: 'Keep cold'
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.data.product.name, 'Whole Milk (2L)');
    assert.equal(edit.data.product.reorderLevel, 4);
    assert.equal(edit.data.product.quantity, 5);
    milk = edit.data.product;

    const blocked = await admin.patch(`/api/products/${milk.id}`, { archived: true });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, 'IN_STOCK');

    const empty = await admin.post('/api/scan', {
      barcode: '012345678905',
      action: 'out',
      quantity: 5
    });
    assert.equal(empty.data.product.quantity, 0);

    const archived = await admin.patch(`/api/products/${milk.id}`, { archived: true });
    assert.equal(archived.status, 200);
    assert.equal(archived.data.product.archived, true);

    const active = await admin.get('/api/products');
    assert.equal(active.data.products.some((p) => p.id === milk.id), false);
    const archivedList = await admin.get('/api/products?archived=1');
    assert.equal(archivedList.data.products.length, 1);
    assert.equal(archivedList.data.products[0].id, milk.id);

    const lookup = await admin.get('/api/products/lookup?barcode=012345678905');
    assert.equal(lookup.status, 200);
    assert.equal(lookup.data.product.archived, true);

    const scanArchived = await admin.post('/api/scan', {
      barcode: '012345678905',
      action: 'in',
      quantity: 1
    });
    assert.equal(scanArchived.status, 409);
    assert.equal(scanArchived.data.code, 'ARCHIVED');

    const restored = await admin.patch(`/api/products/${milk.id}`, { archived: false });
    assert.equal(restored.status, 200);
    assert.equal(restored.data.product.archived, false);

    const checkIn = await admin.post('/api/scan', {
      barcode: '012345678905',
      action: 'in',
      quantity: 2
    });
    assert.equal(checkIn.data.product.quantity, 2);
    milk = checkIn.data.product;
    assert.equal(milk.status, 'low');
  });

  it('reports accurate stats and a paginated activity feed', async () => {
    const stats = await admin.get('/api/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.data.products, 3);
    assert.equal(stats.data.units, 8); // milk 2 + apples 6 + onions 0
    assert.equal(stats.data.lowStock, 1);
    assert.equal(stats.data.outOfStock, 1);
    assert.equal(stats.data.archived, 0);
    assert.ok(stats.data.checkedInToday >= 9);
    assert.ok(stats.data.checkedOutToday >= 7);

    const page1 = await admin.get('/api/movements?limit=3');
    assert.equal(page1.status, 200);
    assert.equal(page1.data.movements.length, 3);
    assert.equal(page1.data.hasMore, true);
    assert.ok(page1.data.total > 3);

    // Most recent first: admin checked in 2 milk just above.
    const newest = page1.data.movements[0];
    assert.equal(newest.kind, 'in');
    assert.equal(newest.quantity, 2);
    assert.equal(newest.productName, 'Whole Milk (2L)');
    assert.equal(newest.userDisplayName, 'Alice');
    assert.equal(newest.username, 'alice');

    const page2 = await admin.get('/api/movements?limit=100&offset=3');
    assert.equal(page2.status, 200);
    assert.equal(page2.data.hasMore, false);
    assert.equal(page2.data.movements.length, page1.data.total - 3);

    const timeline = await admin.get('/api/movements?limit=100');
    const users = new Set(timeline.data.movements.map((m) => m.userDisplayName));
    assert.ok(users.has('Alice'));
    assert.ok(users.has('Bob'));
    assert.ok(timeline.data.movements.some((m) => m.note === 'Weekly shop' && m.userDisplayName === 'Bob'));
    assert.ok(timeline.data.movements.some((m) => m.kind === 'out' && m.userDisplayName === 'Alice'));

    const byProduct = await admin.get(`/api/movements?productId=${milk.id}&limit=100`);
    assert.ok(byProduct.data.movements.every((m) => m.productId === milk.id));
  });

  it('updates stock by product id for manual products without a barcode', async () => {
    const out = await bob.post(`/api/products/${apples.id}/stock`, {
      action: 'out',
      quantity: 2,
      note: 'Crumble'
    });
    assert.equal(out.status, 200);
    assert.equal(out.data.product.quantity, 4);
    assert.equal(out.data.product.status, 'ok');

    const tooMuch = await bob.post(`/api/products/${apples.id}/stock`, {
      action: 'out',
      quantity: 9
    });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.data.code, 'INSUFFICIENT_STOCK');
    assert.equal(tooMuch.data.available, 4);

    const backIn = await admin.post(`/api/products/${apples.id}/stock`, {
      action: 'in',
      quantity: 2,
      note: 'Top up'
    });
    assert.equal(backIn.status, 200);
    assert.equal(backIn.data.product.quantity, 6);

    const missing = await admin.post('/api/products/99999/stock', { action: 'in', quantity: 1 });
    assert.equal(missing.status, 404);
    assert.equal(missing.data.code, 'PRODUCT_NOT_FOUND');

    const invalidAction = await admin.post(`/api/products/${apples.id}/stock`, { action: 'sideways', quantity: 1 });
    assert.equal(invalidAction.status, 400);
  });

  it('enforces at least one admin, supports promotion and password resets revoke sessions', async () => {
    const demoteSelf = await admin.patch(`/api/users/${1}`, { role: 'member' });
    assert.equal(demoteSelf.status, 409);
    assert.equal(demoteSelf.data.code, 'LAST_ADMIN');

    const promoteBob = await admin.patch('/api/users/2', { role: 'admin' });
    assert.equal(promoteBob.status, 200);
    assert.equal(promoteBob.data.user.role, 'admin');

    const demoteAlice = await bob.patch('/api/users/1', { role: 'member' });
    assert.equal(demoteAlice.status, 200);
    assert.equal(demoteAlice.data.user.role, 'member');

    const noLongerAdmin = await admin.post('/api/users', {
      displayName: 'Eve',
      username: 'eve',
      password: 'eve-password-123'
    });
    assert.equal(noLongerAdmin.status, 403);
    assert.equal(noLongerAdmin.data.code, 'ADMIN_ONLY');

    const promoteAlice = await bob.patch('/api/users/1', { role: 'admin' });
    assert.equal(promoteAlice.data.user.role, 'admin');

    // Bob already has a session; resetting his password must revoke it.
    const beforeReset = await bob.get('/api/auth/me');
    assert.equal(beforeReset.data.user.username, 'bob');
    const reset = await admin.patch('/api/users/2', { password: 'new-bob-password-456' });
    assert.equal(reset.status, 200);

    const afterReset = await bob.get('/api/auth/me');
    assert.equal(afterReset.data.user, null);

    const oldLogin = await bob.post('/api/auth/login', { username: 'bob', password: BOB_PASSWORD });
    assert.equal(oldLogin.status, 401);
    const newLogin = await bob.post('/api/auth/login', { username: 'bob', password: 'new-bob-password-456' });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.data.user.username, 'bob');
  });

  it('rejects cross-origin, non-JSON and malformed requests', async () => {
    const evil = await admin.post(
      '/api/scan',
      { barcode: '012345678905', action: 'in', quantity: 1 },
      { headers: { origin: 'https://evil.example' } }
    );
    assert.equal(evil.status, 403);
    assert.equal(evil.data.code, 'BAD_ORIGIN');

    const plain = await admin.request('POST', '/api/scan', {
      rawBody: JSON.stringify({ barcode: '012345678905', action: 'in', quantity: 1 }),
      headers: { 'content-type': 'text/plain' }
    });
    assert.equal(plain.status, 415);
    assert.equal(plain.data.code, 'JSON_REQUIRED');

    const malformed = await admin.request('POST', '/api/auth/login', { rawBody: '{' });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.data.code, 'INVALID_JSON');

    const unauth = await new Client(base).get('/api/products');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.data.code, 'UNAUTHENTICATED');

    // Behind a trusted TLS proxy, the public forwarded host is accepted for
    // same-origin CSRF checks while a foreign origin is still blocked.
    const proxied = await new Client(base).post(
      '/api/auth/login',
      { username: 'nobody-proxy', password: 'wrong-password' },
      {
        headers: {
          origin: 'https://hildingtarie.example',
          'x-forwarded-host': 'hildingtarie.example',
          'x-forwarded-proto': 'https'
        }
      }
    );
    assert.equal(proxied.status, 401);
    assert.equal(proxied.data.code, 'BAD_CREDENTIALS');
  });

  it('rate-limits failed logins across rotating and nonexistent usernames', async () => {
    // Start from a clean failure budget for this IP (the CSRF test above made
    // one failed login from 127.0.0.1).
    const resetClient = new Client(base);
    const resetLogin = await resetClient.post('/api/auth/login', { username: 'alice', password: PASSWORD });
    assert.equal(resetLogin.status, 200);

    const attacker = new Client(base);
    for (let i = 0; i < 8; i++) {
      const res = await attacker.post('/api/auth/login', {
        username: `nobody-${i}`,
        password: 'wrong-password'
      });
      assert.equal(res.status, 401);
    }
    // A brand-new nonexistent name from the same IP must still get 429.
    const blocked = await attacker.post('/api/auth/login', {
      username: 'nobody-final',
      password: 'wrong-password'
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.data.code, 'TOO_MANY_ATTEMPTS');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);

    // The locked IP is limited for real usernames too.
    const realBlocked = await attacker.post('/api/auth/login', { username: 'alice', password: 'wrong-password' });
    assert.equal(realBlocked.status, 429);

    const logout = await admin.post('/api/auth/logout', {});
    assert.equal(logout.status, 200);
    assert.match(logout.headers.getSetCookie().join('\n'), /^hildingtarie_session=;/m);
    assert.match(logout.headers.getSetCookie().join('\n'), /^larder_session=;/m);
    const me = await admin.get('/api/auth/me');
    assert.equal(me.data.user, null);
  });
});
