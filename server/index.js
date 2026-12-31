'use strict';

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');

const { openDatabase } = require('./db');
const { createApp } = require('./app');
const { resolveBindHost } = require('./host');

const ROOT = path.join(__dirname, '..');

function envBool(name, fallback = false) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function parsePort(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`Invalid port: ${value}`);
  }
  return n;
}

function parseTrustProxy(value) {
  if (value === undefined || value === '' || ['0', 'false', 'off'].includes(String(value).toLowerCase())) return 0;
  if (['1', 'true', 'on'].includes(String(value).toLowerCase())) return 1;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function parseCookieSecure(value) {
  if (value === undefined || value === '' || String(value).toLowerCase() === 'auto') return undefined;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function findLanAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return [...new Set(addresses)];
}

const port = parsePort(process.env.PORT, 3000);
const httpsPort = parsePort(process.env.HTTPS_PORT, 3443);
const host = resolveBindHost(process.env);
const dataDir = path.join(ROOT, 'data');
const legacyDbPath = path.join(dataDir, 'larder.sqlite');
const defaultDbPath = path.join(dataDir, 'hildingtarie.sqlite');
// Existing installs may still have data/larder.sqlite from before the rename;
// keep using it instead of silently creating a new empty database.
const dbPath = process.env.DB_PATH
  ? process.env.DB_PATH === ':memory:'
    ? ':memory:'
    : path.resolve(ROOT, process.env.DB_PATH)
  : fs.existsSync(defaultDbPath) || !fs.existsSync(legacyDbPath)
    ? defaultDbPath
    : legacyDbPath;
const allowSignups = envBool('ALLOW_SIGNUPS', false);
const basePath = process.env.BASE_PATH || process.env.HILDINGTARIE_BASE_PATH || process.env.LARDER_BASE_PATH || '/';
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
const cookieSecure = parseCookieSecure(process.env.COOKIE_SECURE);

let tls;
const httpsRequested = envBool('HTTPS', false) || Boolean(process.env.TLS_CERT || process.env.TLS_KEY);
if (httpsRequested) {
  const certPath = process.env.TLS_CERT
    ? path.resolve(ROOT, process.env.TLS_CERT)
    : path.join(ROOT, '.cert', 'fullchain.pem');
  const keyPath = process.env.TLS_KEY ? path.resolve(ROOT, process.env.TLS_KEY) : path.join(ROOT, '.cert', 'server-key.pem');
  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    console.error(
      `\nHTTPS was requested but the certificate files were not found:\n  ${certPath}\n  ${keyPath}\n\nRun "npm run cert" first, or use "npm run https".\n`
    );
    process.exit(1);
  }
  tls = { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
}

const db = openDatabase(dbPath);
const app = createApp({
  db,
  allowSignups,
  trustProxy,
  cookieSecure,
  basePath,
  publicDir: path.join(ROOT, 'public')
});

const server = tls ? https.createServer(tls, app) : http.createServer(app);
const activePort = tls ? httpsPort : port;
const protocol = tls ? 'https' : 'http';

server.on('error', (err) => {
  console.error(`\n  Could not listen on ${host}:${activePort}: ${err.message}`);
  if (err.code === 'EADDRINUSE') {
    console.error('  That port is already in use. Stop the other process or set PORT / HTTPS_PORT.');
  } else if (err.code === 'EACCES') {
    console.error('  Permission denied. Use a port above 1024 or run with sufficient privileges.');
  } else if (err.code === 'EAI_ADDRFAMILY' || err.code === 'EAI_NONAME') {
    console.error('  The bind address could not be resolved. Set HILDINGTARIE_HOST to an IP address such as 0.0.0.0.');
  }
  process.exit(1);
});

server.listen(activePort, host, () => {
  console.log('\n  Hildingtarie is ready.\n');
  console.log(`  Local:   ${protocol}://localhost:${activePort}`);
  if (host === '0.0.0.0' || host === '::') {
    for (const address of findLanAddresses()) {
      console.log(`  Network: ${protocol}://${address}:${activePort}`);
    }
  }
  console.log(`  Database: ${dbPath}`);
  if (!tls) {
    console.log(
      '\n  Note: the iPhone camera requires a secure page (HTTPS).\n  For phone scanning run "npm run https", or put Hildingtarie behind an HTTPS tunnel/proxy.\n'
    );
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n  ${signal} received, shutting down…`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
