'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveBindHost } = require('../server/host');

test('resolveBindHost ignores a shell-provided hostname in HOST', () => {
  assert.equal(resolveBindHost({}), '0.0.0.0');
  assert.equal(resolveBindHost({ HOST: 'hildingtarie' }), '0.0.0.0');
  assert.equal(resolveBindHost({ HOST: 'hildingtarie.local' }), '0.0.0.0');
});

test('resolveBindHost honours explicit addresses and legacy IP literals', () => {
  assert.equal(resolveBindHost({ HILDINGTARIE_HOST: '127.0.0.1' }), '127.0.0.1');
  assert.equal(resolveBindHost({ HILDINGTARIE_HOST: ' 0.0.0.0 ' }), '0.0.0.0');
  assert.equal(resolveBindHost({ HILDINGTARIE_HOST: 'hildingtarie.lan' }), 'hildingtarie.lan');
  assert.equal(resolveBindHost({ BIND_HOST: '::' }), '::');
  assert.equal(resolveBindHost({ HOST: '127.0.0.1' }), '127.0.0.1');
  assert.equal(resolveBindHost({ HOST: '::1' }), '::1');
  assert.equal(resolveBindHost({ HOST: 'localhost' }), 'localhost');
  assert.equal(resolveBindHost({ HOST: 'hildingtarie', HILDINGTARIE_HOST: '0.0.0.0' }), '0.0.0.0');
  assert.equal(resolveBindHost({ LARDER_HOST: '127.0.0.1' }), '127.0.0.1');
  assert.equal(resolveBindHost({ HILDINGTARIE_HOST: '10.0.0.5', LARDER_HOST: '127.0.0.1' }), '10.0.0.5');
});
