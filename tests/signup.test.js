'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../server/db');
const { createApp } = require('../server/app');

function cookieLines(res) {
  return typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
}

function cookieHeader(res) {
  return cookieLines(res)
    .map((line) => line.split(';')[0])
    .join('; ');
}

function cookieAttributes(res) {
  return cookieLines(res).join('\n');
}

describe('Optional open sign-ups and proxy-aware sessions', () => {
  let db;
  let server;
  let base;

  before(async () => {
    db = openDatabase(':memory:');
    const app = createApp({ db, allowSignups: true, trustProxy: 1 });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  async function post(path, body, headers = {}) {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body)
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { res, data };
  }

  it('promotes the first user to admin and later open sign-ups to member', async () => {
    const meta = await (await fetch(base + '/api/auth/me')).json();
    assert.equal(meta.needsSetup, true);
    assert.equal(meta.allowSignups, true);

    const first = await post('/api/auth/register', {
      displayName: 'First Admin',
      username: 'first',
      password: 'first-password-123'
    });
    assert.equal(first.res.status, 201);
    assert.equal(first.data.user.role, 'admin');
    const firstCookie = cookieHeader(first.res);
    assert.match(firstCookie, /hildingtarie_session=/);

    const second = await post('/api/auth/register', {
      displayName: 'Second Member',
      username: 'second',
      password: 'second-password-123'
    });
    assert.equal(second.res.status, 201);
    assert.equal(second.data.user.role, 'member');
    assert.match(cookieHeader(second.res), /hildingtarie_session=/);

    const secondMe = await (
      await fetch(base + '/api/auth/me', { headers: { cookie: cookieHeader(second.res) } })
    ).json();
    assert.equal(secondMe.user.username, 'second');
    assert.equal(secondMe.user.role, 'member');
    assert.equal(secondMe.allowSignups, true);
    assert.equal(secondMe.needsSetup, false);

    // Existing browsers with the pre-rename cookie stay signed in, and the old
    // cookie name is cleared on the next login response.
    const sessionLine = cookieLines(second.res).find((line) => line.startsWith('hildingtarie_session='));
    const token = sessionLine.split(';')[0].slice('hildingtarie_session='.length);
    const legacyMe = await (
      await fetch(base + '/api/auth/me', { headers: { cookie: `larder_session=${token}` } })
    ).json();
    assert.equal(legacyMe.user.username, 'second');
    assert.equal(legacyMe.user.role, 'member');
  });

  it('marks the session cookie Secure when a trusted proxy terminates TLS', async () => {
    const login = await post(
      '/api/auth/login',
      { username: 'second', password: 'second-password-123' },
      { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'hildingtarie.example' }
    );
    assert.equal(login.res.status, 200);
    const cookie = cookieAttributes(login.res);
    assert.match(cookie, /hildingtarie_session=/);
    assert.match(cookie, /larder_session=;/);
    assert.match(cookie, /;\s*Secure/i);

    // A direct plain-HTTP request from the same trusted proxy setup is not Secure.
    const plain = await post('/api/auth/login', { username: 'second', password: 'second-password-123' });
    assert.equal(plain.res.status, 200);
    assert.doesNotMatch(cookieAttributes(plain.res), /;\s*Secure/i);
  });
});
