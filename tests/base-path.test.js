'use strict';

const { describe, it, before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../server/db');
const { createApp, normalizeBasePath } = require('../server/app');

test('normalizeBasePath produces a rooted path with one trailing slash', () => {
  assert.equal(normalizeBasePath(undefined), '/');
  assert.equal(normalizeBasePath(''), '/');
  assert.equal(normalizeBasePath('/'), '/');
  assert.equal(normalizeBasePath('hildingtarie'), '/hildingtarie/');
  assert.equal(normalizeBasePath('/hildingtarie'), '/hildingtarie/');
  assert.equal(normalizeBasePath('/hildingtarie/'), '/hildingtarie/');
  assert.equal(normalizeBasePath('/foo//bar/?x=1'), '/foo/bar/');
});

async function startApp(options) {
  const db = openDatabase(':memory:');
  const app = createApp({
    db,
    allowSignups: false,
    ...options
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  };
}

describe('Hosting under a configured BASE_PATH subpath', () => {
  let ctx;
  before(async () => {
    ctx = await startApp({ basePath: '/hildingtarie/' });
  });
  after(async () => {
    await ctx.close();
  });

  it('serves an index with prefixed assets and a client base meta tag', async () => {
    for (const requestPath of ['/', '/hildingtarie/', '/hildingtarie']) {
      const res = await fetch(ctx.base + requestPath);
      assert.equal(res.status, 200, requestPath);
      assert.match(res.headers.get('content-type'), /text\/html/);
      const html = await res.text();
      assert.ok(html.includes('<meta name="hildingtarie-base" content="/hildingtarie/">'), requestPath);
      assert.ok(html.includes('href="/hildingtarie/styles.css"'), requestPath);
      assert.ok(html.includes('src="/hildingtarie/app.js"'), requestPath);
      assert.ok(html.includes('href="/hildingtarie/manifest.webmanifest"'), requestPath);
      assert.ok(html.includes('src="/hildingtarie/icons/icon.svg"'), requestPath);
      assert.ok(!html.includes('{{BASE}}'), requestPath);
      assert.ok(!html.includes('HILDINGTARIE_BASE_META'), requestPath);
    }
  });

  it('serves static files both with the prefix preserved and with it stripped', async () => {
    for (const requestPath of ['/hildingtarie/styles.css', '/styles.css']) {
      const res = await fetch(ctx.base + requestPath);
      assert.equal(res.status, 200, requestPath);
      assert.match(res.headers.get('content-type'), /text\/css/);
    }

    const js = await fetch(ctx.base + '/hildingtarie/app.js');
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);

    const manifest = await fetch(ctx.base + '/hildingtarie/manifest.webmanifest');
    assert.equal(manifest.status, 200);
    const data = await manifest.json();
    assert.equal(data.start_url, './#/scan');
    assert.equal(data.scope, './');
    assert.equal(data.icons[0].src, 'icons/icon-192.png');
    assert.equal(data.icons[1].src, 'icons/icon-512.png');

    const icon = await fetch(ctx.base + '/hildingtarie/icons/icon.svg');
    assert.equal(icon.status, 200);
    assert.match(icon.headers.get('content-type'), /svg/);
  });

  it('routes API requests with and without the prefix and still enforces JSON', async () => {
    for (const requestPath of ['/api/health', '/hildingtarie/api/health']) {
      const res = await fetch(ctx.base + requestPath);
      assert.equal(res.status, 200, requestPath);
      assert.deepEqual(await res.json(), { ok: true });
    }

    const plain = await fetch(ctx.base + '/hildingtarie/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: '{}'
    });
    assert.equal(plain.status, 415);
    assert.equal((await plain.json()).code, 'JSON_REQUIRED');

    const register = await fetch(ctx.base + '/hildingtarie/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Subpath Admin',
        username: 'subpath',
        password: 'subpath-password-123'
      })
    });
    assert.equal(register.status, 201);
    const data = await register.json();
    assert.equal(data.user.role, 'admin');
    assert.equal(data.user.username, 'subpath');
  });
});

test('default root hosting keeps asset URLs relative and has no base meta tag', async () => {
  const ctx = await startApp({ basePath: '/' });
  try {
    const res = await fetch(ctx.base + '/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(!html.includes('name="hildingtarie-base"'));
    assert.ok(html.includes('href="styles.css"'));
    assert.ok(html.includes('src="app.js"'));
    assert.ok(html.includes('href="manifest.webmanifest"'));
    assert.ok(!html.includes('{{BASE}}'));
    assert.ok(!html.includes('HILDINGTARIE_BASE_META'));

    const css = await fetch(ctx.base + '/styles.css');
    assert.equal(css.status, 200);
    const health = await fetch(ctx.base + '/api/health');
    assert.equal(health.status, 200);
  } finally {
    await ctx.close();
  }
});
