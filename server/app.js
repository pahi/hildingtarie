'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { HttpError } = require('./errors');
const { createAuth, requireAuth, hashPassword } = require('./auth');
const { createLoginRateLimiter } = require('./rate-limit');
const { createAuthRouter } = require('./routes/auth');
const { createProductsRouter } = require('./routes/products');
const { createStockRouter } = require('./routes/stock');
const { createUsersRouter } = require('./routes/users');

function normalizeBasePath(value) {
  if (value === undefined || value === null) return '/';
  let raw = String(value).trim();
  if (!raw || raw === '/') return '/';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).pathname;
    } catch {
      return '/';
    }
  }
  raw = raw.split(/[?#]/)[0];
  if (!raw.startsWith('/')) raw = `/${raw}`;
  raw = raw.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return raw ? `${raw}/` : '/';
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function createApp(options) {
  const {
    db,
    allowSignups = false,
    trustProxy = 0,
    cookieSecure = undefined,
    basePath = '/',
    publicDir = path.join(__dirname, '..', 'public')
  } = options;

  const app = express();
  const normalizedBasePath = normalizeBasePath(basePath);
  const basePrefix = normalizedBasePath === '/' ? '' : normalizedBasePath.slice(0, -1);
  const auth = createAuth(db);
  const loginLimiter = createLoginRateLimiter();

  function isSecure(req) {
    if (typeof cookieSecure === 'boolean') return cookieSecure;
    return req.secure;
  }

  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  // Accept requests both with the public subpath prefix forwarded intact by a
  // proxy and with the prefix already stripped by the proxy.
  if (basePrefix) {
    app.use((req, res, next) => {
      const url = req.url;
      if (url === basePrefix) {
        req.url = '/';
      } else if (url.startsWith(`${basePrefix}/`)) {
        req.url = url.slice(basePrefix.length);
      } else if (url.startsWith(`${basePrefix}?`)) {
        req.url = `/${url.slice(basePrefix.length)}`;
      }
      next();
    });
  }

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob: mediastream:",
        "style-src 'self'",
        "script-src 'self'",
        "connect-src 'self'",
        "font-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'"
      ].join('; ')
    );
    next();
  });

  // Reject cross-site state-changing requests. JSON-only requests also cannot
  // be submitted by a regular HTML form, which keeps cookie auth CSRF-safe.
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
      let originHost = null;
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = null;
      }
      const allowedHosts = new Set([req.get('host')]);
      if (trustProxy) {
        const forwardedHost = req.get('x-forwarded-host');
        if (forwardedHost) {
          for (const host of forwardedHost.split(',')) {
            if (host.trim()) allowedHosts.add(host.trim());
          }
        }
      }
      if (!originHost || !allowedHosts.has(originHost)) {
        return res.status(403).json({ error: 'Cross-site request blocked.', code: 'BAD_ORIGIN' });
      }
    }
    if (req.path.startsWith('/api') && !(req.is('application/json') || req.is('application/*+json'))) {
      return res.status(415).json({ error: 'Requests must use JSON.', code: 'JSON_REQUIRED' });
    }
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  // API responses are live inventory data and must never be served from a
  // browser cache (in particular, "not found" lookups before a product exists).
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({ ok: true });
  });

  app.use(
    '/api/auth',
    createAuthRouter({ db, auth, allowSignups: Boolean(allowSignups), isSecure, loginLimiter })
  );

  // Everything below this line requires a signed-in user.
  app.use('/api', requireAuth(auth));

  app.use('/api/products', createProductsRouter({ db }));
  app.use('/api', createStockRouter({ db }));
  app.use('/api/users', createUsersRouter({ db, hashPassword }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  // index.html holds relative asset URLs plus {{BASE}} placeholders. When the
  // app is mounted under a configured subpath (BASE_PATH=/hildingtarie/), the
  // placeholders become prefixed URLs and a meta tag tells the client bundle
  // where its API lives. With the default '/', URLs stay relative so root and
  // subpath hosting both work.
  const indexTemplate = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  const assetPrefix = normalizedBasePath === '/' ? '' : normalizedBasePath;
  const baseMeta =
    normalizedBasePath === '/'
      ? ''
      : `<meta name="hildingtarie-base" content="${escapeAttr(normalizedBasePath)}">`;
  const indexHtml = indexTemplate
    .split('{{BASE}}')
    .join(escapeAttr(assetPrefix))
    .replace('<!-- HILDINGTARIE_BASE_META -->', baseMeta);

  const serveIndex = (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(indexHtml);
  };
  app.get('/', serveIndex);
  app.get('/index.html', serveIndex);

  app.use(
    express.static(publicDir, {
      index: false,
      etag: true,
      setHeaders(res, filePath) {
        if (/\.(html|js|css|webmanifest)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      }
    })
  );

  app.use((req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) {
      const payload = { error: err.message, code: err.code };
      if (err.extra && typeof err.extra === 'object') Object.assign(payload, err.extra);
      return res.status(err.status).json(payload);
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'The request body was not valid JSON.', code: 'INVALID_JSON' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'The request body is too large.', code: 'TOO_LARGE' });
    }
    console.error('[error]', err);
    return res.status(500).json({ error: 'Something went wrong on the server.', code: 'INTERNAL_ERROR' });
  });

  return app;
}

module.exports = { createApp, normalizeBasePath };
