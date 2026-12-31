'use strict';

const net = require('node:net');

/**
 * Pick the address the HTTP/HTTPS server should bind to.
 *
 * We deliberately do not blindly trust the generic `HOST` environment
 * variable: shells such as zsh export `HOST=<hostname>`, which is not a bind
 * address and makes Node fail with EAI_ADDRFAMILY. Use `HILDINGTARIE_HOST`
 * (or `BIND_HOST`); `LARDER_HOST` is accepted as a legacy alias, and a legacy
 * `HOST` value is honoured only when it is an IP literal or `localhost`.
 */
function resolveBindHost(env = process.env) {
  const explicit = env.HILDINGTARIE_HOST ?? env.LARDER_HOST ?? env.BIND_HOST;
  if (explicit !== undefined && String(explicit).trim()) return String(explicit).trim();

  const legacy = env.HOST;
  if (legacy !== undefined) {
    const value = String(legacy).trim();
    if (value === 'localhost' || net.isIP(value) !== 0) return value;
  }

  return '0.0.0.0';
}

module.exports = { resolveBindHost };
