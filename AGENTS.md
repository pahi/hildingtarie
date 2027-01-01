# AGENTS.md — Hildingtarie

Guidance for coding agents and humans working in this repository.

## What this is

**Hildingtarie** is a self-hosted, multi-user home inventory web app. Users scan retail
barcodes and QR codes with their phone camera, check stock in and out, and every
movement is recorded against the signed-in account.

- **Server:** Node.js (>=22.13) + Express 5 + built-in `node:sqlite` (no native
  SQLite module), CommonJS, one process.
- **Client:** vanilla ES modules, no framework, bundled by esbuild into
  `public/app.js` (gitignored). Camera decoding is client-side with ZXing
  (`@zxing/browser` + `@zxing/library`).
- **Persistence:** SQLite at `data/hildingtarie.sqlite` (gitignored), WAL mode.
- **Runtime deps:** `express`, `@zxing/browser`, `@zxing/library`. Dev: `esbuild`.
  Do not add a second framework, ORM, icon font or CDN without a strong reason.
- **Remote:** `origin` = `git@192.168.23.221:hildingtarie.git`, default branch
  `main` (gitolite; read access for `@readers`, RW+ for `ph` and `gitrepo`).

## Commands

| Command | Purpose |
|---|---|
| `npm start` | `prestart` builds the client bundle, then starts HTTP on `PORT` (default 3000) |
| `npm run https` | Builds, generates certs if needed, starts HTTPS on `HTTPS_PORT` (default 3443) |
| `npm run cert` | Regenerate the local server certificate (reuses the existing local CA) |
| `npm run dev` | Build once, then `node --watch` the server |
| `npm run build` / `build:watch` | Build `client/app.js` → `public/app.js` |
| `npm test` | `pretest` builds, then runs `node --test` (API suites in `tests/`) |

Never hand-edit `public/app.js`; edit `client/` and rebuild. No lint/format tool
is configured — match the existing style (2-space indent, single quotes, CommonJS
on the server, ESM on the client, semicolons).

## Layout

| Path | Role |
|---|---|
| `server/index.js` | Config/env parsing, HTTP or HTTPS listener, graceful shutdown |
| `server/host.js` | Safe bind-host resolution (`HILDINGTARIE_HOST`, ignores shell `HOST` hostname) |
| `server/app.js` | Express assembly, security headers/CSP, CSRF + JSON checks, API mount, errors |
| `server/db.js` | Schema (`users`, `sessions`, `products`, `stock_movements`), `withTransaction` |
| `server/auth.js` | scrypt passwords, session tokens/cookies, auth middleware |
| `server/rate-limit.js` | In-memory login brute-force limiter |
| `server/validation.js` | Input limits, barcode normalisation, role/unit defaults, product serialiser |
| `server/catalog.js` | Primary/alias barcode lookup, alias statements, product+alias serialiser |
| `server/routes/auth.js` | `/api/auth/*` (me, register, login, logout) |
| `server/routes/users.js` | `/api/users` team management (admin-only mutations) |
| `server/routes/products.js` | `/api/products` list/lookup/create/patch (archive via PATCH) |
| `server/routes/stock.js` | `/api/scan`, `/api/products/:id/stock`, `/api/movements`, `/api/stats` |
| `client/app.js` | Auth screens, shell/user chip, hash routing, global logout |
| `client/core.js` | State, fetch wrapper, dialog/toast/format helpers, form wiring |
| `client/scanner.js` | `BarcodeScanner`: getUserMedia lifecycle, ZXing video, flip, photo decode |
| `client/views/scan.js` | Scanner UI and scan/create/action/success/archived dialogs |
| `client/views/inventory.js` | Product list, filters, add/manage dialogs, archive/restore |
| `client/views/activity.js` | Day-grouped movement timeline + pagination |
| `client/views/team.js` | Member list, add member, role toggle, password reset dialog |
| `public/` | Static shell, CSS, icons, manifest, built `app.js` (gitignored) |
| `scripts/` | esbuild script, cert generation/HTTPS helper, optional icon generator, FreeBSD `hildingtarie.rc` service script |
| `tests/api.test.js`, `tests/signup.test.js`, `tests/host.test.js`, `tests/base-path.test.js`, `tests/aliases.test.js`, `tests/migration.test.js` | Node test API/session/config/subpath/alias-merge/migration suites |
| `README.md` | User-facing setup, iPhone HTTPS, config, backups, troubleshooting |

## Architecture notes

- **Auth/session:** first registered account is `admin`; later accounts are
  `member`. Self-service registration is off unless `ALLOW_SIGNUPS=true` (then
  `/api/auth/register` creates members). Login uses case-insensitive usernames.
  scrypt hashes are parsed from the stored string; session tokens are random
  256-bit values and only their SHA-256 is stored in `sessions`.
- **Cookies:** `hildingtarie_session`, `HttpOnly`, `SameSite=Lax`, 30 days, `Secure`
  when `req.secure` (set `TRUST_PROXY=1` behind a TLS-terminating proxy).
- **Login limiter:** `server/rate-limit.js` is keyed by client IP only, not
  IP+username, so a nonexistent or rotating username cannot bypass HTTP 429.
  Successful login clears the IP budget. Reset it in API tests by doing a
  successful login after earlier failed-login tests.
- **CSRF:** all mutating `/api` requests must be JSON (`Content-Type`) and, when
  `Origin` is present, its host must match `Host` (or `X-Forwarded-Host` when
  `trustProxy` is enabled). No CORS headers are sent.
- **Stock:** `products.quantity` is the source of truth, constrained `>= 0`;
  every change inserts a `stock_movements` row (`kind` `in`/`out`, signed by
  UI). Manual products may have `barcode = NULL`; stock changes for them go
  through `POST /api/products/:id/stock`, while scanning uses `POST /api/scan`.
- **Renamed from Larder:** defaults/identifiers now use Hildingtarie
  (`hildingtarie_session`, `HILDINGTARIE_HOST`, `HILDINGTARIE_BASE_META`,
  `data/hildingtarie.sqlite`, `scripts/hildingtarie.rc`). Backwards
  compatibility is intentionally kept for existing deployments: legacy
  `larder_session` cookie is accepted and cleared on login/logout,
  `LARDER_HOST` / `LARDER_BASE_PATH` env aliases still work, and if
  `data/larder.sqlite` exists while `data/hildingtarie.sqlite` does not it is
  used automatically. Do not remove those fallbacks without a data migration.
- **Creator attribution:** `products.created_by` stores the user who added the
  product (set by both product creation paths); product responses expose
  `createdByName`/`createdByUsername`. Stock changes keep their own `user_id` in
  `stock_movements` and must never overwrite `products.created_by`. On opening
  an older database, `server/db.js` adds `created_by` and backfills it from the
  earliest `in` movement. The UI's “next change will be recorded by …” note
  refers to `state.user`, while “Added by” uses the product's creator fields.
- **Barcode aliases:** `products.barcode` is a product's primary code;
  additional equivalent codes live in `product_aliases` (globally unique across
  both tables). `server/catalog.js` resolves either code to the same product
  and adds an `aliases` array to product responses. `POST /api/products/:id/aliases`
  links a code, `DELETE /api/products/:id/aliases` unlinks it, and
  `POST /api/products/:id/merge` folds source products into a target: stock is
  summed, movements and aliases are reassigned to the target, and source rows
  are deleted.
  If the target has no primary barcode, a source primary is adopted after
  clearing the source row (to avoid the products.barcode UNIQUE constraint);
  changing a primary code keeps the old primary as a linked alias when the new
  code is non-empty.
 `POST /api/scan` supports `linkProductId` to link an unknown code
  to an existing product while applying a stock movement in one transaction.
- **Archive, not delete:** products are archived only when quantity is 0 and can
  be restored from the Archived filter. There is no delete endpoint, so history
  is never cascaded away.
- **Stats:** computed live from `products` + today's movements; `checkedInToday`
  / `checkedOutToday` use server-local midnight converted to UTC ISO.
- **Bind address:** comes from `HILDINGTARIE_HOST` (falling back to `0.0.0.0`). Do not
  read bare `HOST` directly — shells export `HOST=<hostname>`, which makes
  `server.listen()` fail with `EAI_ADDRFAMILY`. Legacy `HOST` is only accepted
  from `server/host.js` when it is an IP literal or `localhost`.
- **Subpath hosting (`BASE_PATH`):** default `/` keeps asset URLs relative; when
  configured (e.g. `/hildingtarie/`), `server/app.js` injects
  `<meta name="hildingtarie-base">`, fills the `{{BASE}}` placeholders in
  `public/index.html`, and strips a forwarded prefix from incoming URLs (so both
  prefix-stripping and prefix-preserving proxies work). The client must build
  asset/API URLs via `assetUrl()` / `apiUrl()` in `client/core.js`; never add a
  root-absolute `/styles.css`, `/icons/...` or `/api/...` reference in HTML or JS.

## Hard invariants — do not regress these

1. **API responses are `Cache-Control: no-store`.** A browser that cached a
   lookup 404 before a product existed would stay stuck on the old 404 after the
   product was created. Keep the `/api` no-store middleware in `server/app.js`.
2. **Dialog token race.** `openDialog()` increments `state.dialogToken`; the
   dialog `close` listener increments it only `if (!dialogEl.open)`. That lets
   "Try again" close and immediately reopen a dialog while its new lookup is in
   flight. Do not clear `dialogEl.innerHTML` in the close handler (a queued close
   event would wipe a newly opened dialog). Late async responses are ignored via
   `dialogStale(token)` in `scan.js` or the token checks in other views.
3. **Username `<pattern>` escapes the hyphen as `\-`.** In JS source the constant
   must be `'[A-Za-z0-9][A-Za-z0-9_.\\-]{2,31}'`. Browsers compile `pattern`
   attributes with the RegExp `v` flag; an unescaped hyphen makes the HTML pattern
   invalid and logs a console syntax error. Applies to `client/app.js` and
   `client/views/team.js`.
4. **Barcode normalisation belongs on the server** (`normalizeBarcode`): trim,
   reject empty/control chars/>512, and map numeric 13-digit codes starting with
   `0` to the 12-digit UPC-A form. QR payloads stay case-sensitive. Never key a
   lookup off an unnormalised client value.
5. **Never allow negative stock.** `out` checks availability inside the same
   SQLite transaction as the update + movement insert, in both `/api/scan` and
   `/api/products/:id/stock`. Keep `withTransaction` around mutations.
6. **Scanner lifecycle is generation-based.** `BarcodeScanner` increments
   `generation` on stop/detection, stops ZXing controls immediately on a hit, and
   ignores callbacks from stale generations. The UI owns no camera stream. Keep
   this when touching `client/scanner.js`: detection stops the camera and emits
   state before invoking `onResult`; "Scan next" calls `startCamera()` after
   closing the dialog. Photo mode decodes from a down-scaled canvas and tries
   0°/90°/180°/270°.
7. **iPhone camera needs HTTPS.** `http://localhost` is a secure context;
   `http://<LAN-IP>` is not. `npm run https` issues a server cert from a local CA
   in `.cert/` (existing CA is reused so iPhone trust survives re-issuing). Never
   commit `.cert/`, `.env`, `data/` or real keys.
8. **Escaping/DOM safety.** Every dynamic string inserted into `innerHTML` goes
   through `esc()` (client/core.js), or use `textContent`. User content includes
   product names/brands/barcodes/notes, categories/units and user display names.
   Error text is shown via `setFormError`/`showToast`, both of which escape.
9. **CSP is strict:** `style-src 'self'`, `script-src 'self'`, no inline event
   handlers, no inline `style=` attributes; no external scripts/fonts/CDNs.
   If a new feature seems to need inline styles, add a CSS class instead.
10. **Build output is computed.** `public/app.js` and `.map` are gitignored; the
    npm scripts build before starting/testing. `npm start` on a fresh clone needs
    `npm install` first.
11. **Subpath-safe URLs.** Never hardcode root-absolute static/API/media URLs
    (`/styles.css`, `/icons/...`, `/api/...`) in HTML or client JS. Keep the
    `{{BASE}}` placeholders and `<!-- HILDINGTARIE_BASE_META -->` marker in
    `public/index.html`, use `assetUrl()`/`apiUrl()` in `client/core.js`, and use
    relative URLs in the web manifest. `BASE_PATH` (e.g. `/hildingtarie/`) must
    work with proxies that both strip and preserve the prefix.
12. **Classify ZXing misses with `instanceof`, never `error.name`.** esbuild
    minifies class/constructor names in the production bundle, so
    `NotFoundException`/`ChecksumException`/`FormatException` do not have their
    original `.name` strings. `isScanMiss()` in `client/scanner.js` checks
    `instanceof` against the imported classes (same module instances as
    `BrowserMultiFormatReader`). Breaking this makes the camera stop on the
    first empty frame and makes photo decoding abort after the first rotation
    miss, showing the raw “No MultiFormat Readers…” message. Use an explicit
    custom error name (`PhotoNoCodeError`) for UI-facing “no code found”.
13. **Dialogs scroll internally on iPhone.** `#app-dialog` itself is
    `overflow: hidden` and `height: 100dvh`; `.dialog-card` is the scroll
    container (`max-height: calc(100dvh - ...)`, `overflow-y: auto`), and
    `.dialog-actions` are sticky on narrow/short screens (and have bottom scroll
    padding). iOS Safari does not reliably scroll a modal `<dialog>` element;
    removing this makes the “new code” form's Cancel / Check in product buttons
    fall below the screen with no way to reach them.

## Validation and API conventions

- JSON uses camelCase (`reorderLevel`, `displayName`, `productName`); DB columns
  are snake_case and mapped in `serializeProduct()` / `toPublicUser()` /
  movement mapping.
- Error shape: `{ "error": "human text", "code": "MACHINE_CODE", ...extra }`.
  `HttpError(status, code, message, extra)` is thrown from routes and handled in
  `server/app.js`. Unique-constraint violations are translated to `409` with
  explicit codes (`USERNAME_TAKEN`, `DUPLICATE_BARCODE`).
- Limits: names ≤120, brand ≤80, category ≤40, unit ≤20, notes/note ≤300,
  barcode ≤512, password 8–128, username 3–32, quantities/reorder 1..99999
  (initial qty/reorder may be 0), list/movements pagination bounded.
- Product status is derived: `0 → out`, `>0 && <= reorderLevel → low`, else `ok`.
  `lowStock` stats excludes zero-quantity items (they count as `outOfStock`).
- `/api/products/lookup` intentionally returns `404 NOT_FOUND` for an unknown
  code; the scan UI catches that and opens the "new code" form. Browser/console
  noise from that 404 is expected.

## Testing expectations

- `npm test` runs the API suites (`tests/api.test.js`, `tests/signup.test.js`):
  first-run setup, admin/member accounts, signups, proxy-aware `Secure` cookies,
  CSRF/origin/JSON rejection, unknown-scan creation, UPC-A/EAN-13
  canonicalisation, check-in/out, oversell guard, stock-by-id for barcode-less
  products, manual creation, search/filter, edit, archive/restore, stats,
  paginated movements, last-admin protection, role changes, password-reset
  session revocation, rate limiting and API no-store.
- `tests/aliases.test.js` covers merging multiple products (stock sum, alias
  and movement reassignment), manual alias add/remove, lookup/search by alias,
  linking unknown scanned codes while checking in/out, rollback on insufficient
  stock, primary barcode changes/conflicts (old primary preserved as alias),
  merging into a manual target with no primary, and products with only linked codes.
- `tests/migration.test.js` verifies legacy databases gain `created_by` and that
  it is backfilled from the earliest stock-in user, not a later stock movement.
- Add or update API tests when changing server behaviour. There is no committed
  browser test suite; during development this app was exercised in Chromium
  with Playwright using generated EAN-13/QR images (photo path), a synthetic Y4M
  barcode video for the live camera path, and mobile/desktop responsive checks.
  For client changes, rebuild (`npm run build`) and manually verify: setup/login,
  photo + live scan (or mock `getUserMedia` with blank frames before the code,
  to prove transient misses don't stop the camera), rotated 90°/180°/270° photos
  and a blank photo, check in/out, inventory filters, archive/restore, activity,
  team, sign-out/log-in, no horizontal overflow at phone and desktop widths, and
  a subpath proxy check with both prefix-stripping and prefix-preserving routing.
- Cert helper sanity: `npm run cert` twice must keep the same CA fingerprint and
  change only the server cert serial; `openssl verify -CAfile .cert/ca.pem
  .cert/server.pem` must pass; `npm run https` should answer `GET /api/health`
  over TLS.

## Change checklist

- Server change → run `npm test`; keep transactions, validation codes and
  `Cache-Control: no-store` intact.
- Client change → `npm run build`; verify the flows above and keep escaping/CSP
  rules; update `README.md` if user-visible behaviour, env vars or HTTPS steps
  change.
- Update this file when architecture, commands, invariants or layout change.
- Commit on `main` and push to `origin`; use descriptive messages.
