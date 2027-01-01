# Hildingtarie — Home Inventory

A shared home inventory you run yourself. Scan grocery and household barcodes or QR codes with your iPhone camera, check things in and out, and see exactly who changed what.

- **Camera scanning** — retail barcodes (EAN/UPC, Code 128, Code 39, ITF, Codabar, Data Matrix) and QR codes, decoded in the browser with ZXing. No cloud scanning service.
- **Check in / check out** — every movement is timestamped and recorded against the signed-in user, with an optional note.
- **Shared inventory** — quantities, units, low-stock alerts, categories, barcode lookup, manual products without a barcode, and archiving.
- **Multiple users** — the first account is the admin; admins add household members from the Team page, promote/demote admins, and reset passwords. Optional open sign-ups can be enabled.
- **Private by design** — all data stays in a local SQLite database. No third-party scripts, fonts, trackers or CDNs are loaded.
- **Phone-friendly** — mobile-first interface, installable manifest and icons for adding to the home screen.

---

## Quick start

Requires **Node.js 22.13 or newer** (Hildingtarie uses Node's built-in SQLite driver; there is no native SQLite module to compile).

```bash
npm install
npm start
```

Open <http://localhost:3000>. The first visit asks you to create an admin account. After that, go to **Team → Add a member** to create accounts for the other people in your household.

`npm start` builds the browser bundle into `public/app.js` and starts the server. The database is created automatically at `data/hildingtarie.sqlite`.

---

## Scanning with an iPhone camera

Browsers only allow `getUserMedia` camera access on a **secure context**. `http://localhost` is treated as secure, but `http://192.168.x.x` is not — so on an iPhone you need HTTPS.

You have two options:

### Option A — built-in local HTTPS (no tunnel)

```bash
npm run https
```

On first use this creates a small local certificate authority in `.cert/` (reused on later runs) and starts the HTTPS server on port `3443`. The server prints addresses such as `https://192.168.1.23:3443`.

1. Send `.cert/ca.pem` to the iPhone (AirDrop is easiest) and install the profile when prompted:
   **Settings → Profile Downloaded → Install**.
2. Enable full trust for it: **Settings → General → About → Certificate Trust Settings → turn on full trust for “Hildingtarie Local CA”**.
3. Open the printed `https://…:3443` **Network** address in Safari. Allow camera access when asked.

Notes:

- The phone and computer must be on the same network. On macOS, allow incoming connections for `node` if the firewall prompts.
- If your network address changes (DHCP), run `npm run cert` again and restart `npm run https`. The existing CA is kept, so the iPhone does not need to reinstall it; only the server certificate is re-issued.
- Certificates cover `localhost`, the machine's `.local` hostname, and the current LAN IPv4 addresses detected when the certificate is generated. For other hostnames, pass extra SAN entries:
  `EXTRA_SAN="DNS:hildingtarie.lan,IP:192.168.1.50" npm run cert`.

### Option B — HTTPS tunnel or reverse proxy (often easiest)

Run the normal HTTP server locally and put an HTTPS tunnel/VPN in front of it. For example:

```bash
npm start                                                    # local HTTP server
cloudflared tunnel --url http://localhost:3000               # or Tailscale Serve / Caddy
```

Open the resulting `https://…` URL on the iPhone. This avoids installing a local certificate.

If you run behind a TLS-terminating reverse proxy, set `TRUST_PROXY=1` in `.env`. That lets Express see the forwarded HTTPS protocol and host, so session cookies are issued as `Secure` and same-origin checks work with `X-Forwarded-Host`.

> Camera access is also available on modern Android/desktop browsers over HTTPS. If the camera is unavailable or blocked, use **Scan from photo** or type the code by hand — both work without camera permission.

### Hosting under a subpath

When Hildingtarie is exposed at a URL like `https://example.org/hildingtarie/` (rather than the domain root), add the prefix to `.env` and restart:

```dotenv
BASE_PATH=/hildingtarie/
TRUST_PROXY=1
```

Then restart the server (`npm start` / `npm run https`). Hildingtarie generates asset/API URLs under that prefix. It works whether the reverse proxy strips the prefix before forwarding (`proxy_pass http://127.0.0.1:3000/;`) or forwards it intact (`proxy_pass http://127.0.0.1:3000;`): the server itself accepts both forms and strips the configured prefix when it arrives intact. With `TRUST_PROXY=1`, also forward the original host/protocol so session cookies and same-origin checks see the public HTTPS URL:

```nginx
location /hildingtarie/ {
    proxy_pass http://127.0.0.1:3000/;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

`BASE_PATH=/` is the default for root hosting. Asset URLs are relative by default, so a stripped-prefix subpath with a trailing slash also works without extra configuration, but setting `BASE_PATH` is recommended for subpath deployments (and required when the public URL has no trailing slash or the prefix is forwarded intact).


### Running as a FreeBSD rc.d service

`scripts/hildingtarie.rc` is a FreeBSD `rc.subr` script that starts the Node server under FreeBSD's `daemon(8)` supervisor, appends output to `/var/log/hildingtarie.log`, and runs the client bundle build (`scripts/build.mjs`) before each start by default.

```bash
install -m 755 /opt/hildingtarie/scripts/hildingtarie.rc /usr/local/etc/rc.d/hildingtarie
sysrc hildingtarie_enable=YES
service hildingtarie start
service hildingtarie status
tail -f /var/log/hildingtarie.log
```

It defaults to `/opt/hildingtarie`, `/usr/local/bin/node`, `/var/log/hildingtarie.log`, and `hildingtarie_user=root`. Override any setting with `sysrc`, for example `sysrc hildingtarie_user=hildingtarie`, `sysrc hildingtarie_build=NO`.

To run as an unprivileged user instead of root:

```bash
pw groupadd hildingtarie
pw useradd hildingtarie -g hildingtarie -m -d /var/db/hildingtarie -s /usr/sbin/nologin -c "Hildingtarie service"
install -d -m 750 -o hildingtarie -g hildingtarie /opt/hildingtarie/data
chown hildingtarie:hildingtarie /opt/hildingtarie/.env   # if the file exists
sysrc hildingtarie_user=hildingtarie
service hildingtarie restart
```

Stop with `service hildingtarie stop` (sends `SIGTERM` to Node so the server shuts down gracefully). If you use a dedicated user and HTTPS certificates in `.cert/`, make sure that user can read them, or keep using the reverse-proxy HTTPS setup above.


---

## Using Hildingtarie

### Scan & stock

- Tap **Start camera**, point the iPhone at a barcode or QR code, and wait for the result. You can also switch between cameras when more than one is available.
- If the code is new, give the product a name (plus optional brand, category, unit and low-stock level) and check in the first quantity.
- If the code is recognised, choose **Check in** or **Check out**, a quantity and an optional note (for example “Fridge” or “Weekly shop”).
- **Scan from photo** lets you pick an iPhone photo or take one; the app tries the image at several rotations and decodes the first barcode/QR code it finds. This works even on a plain HTTP page.
- **Or enter a code by hand** is useful for damaged or missing barcodes.
- **Scan next** after a successful movement closes the dialog and immediately reopens the camera.
- When an archived product is scanned, Hildingtarie asks before restoring it.
- 12-digit UPC-A codes and their 13-digit EAN-13 form with a leading zero are normalised to the same product.

### Inventory

- Search by name, brand or barcode; filter by category, **Low stock**, **Out of stock**, or **Archived**.
- **Manage** opens the product: update stock (recorded against you), edit details, replace/clear the barcode, or archive it.
- Archiving is only allowed when stock is zero, so history is not lost; archived products stay under the Archived filter and can be restored.
- **Add product** creates an item by hand, with an optional barcode and optional starting stock.

### Counting different barcodes as one product

The same milk can arrive with different pack barcodes. Hildingtarie can treat them as one stock item:

- When scanning a new code, choose **Link to existing** in the “New code” dialog, pick the product it belongs to, and record the check-in/out. That barcode is linked to the product and updates the same stock count from then on.
- Use **Inventory → Merge products** to combine two or more existing products. Choose the product to keep and select the products to merge into it. Their stock is added together, every barcode keeps working, and their activity history is preserved.
- In **Manage → Barcodes counted as this product**, you can add or remove linked barcodes. The primary barcode can be changed under **Product details**; replacing it keeps the previous primary code as a linked barcode so it continues to work. Searching by any linked barcode finds the product.

### Activity

A day-grouped timeline of every stock movement, showing the user, product, quantity, unit, time and note. Older movements load in pages.

Each product also records who added it, so **Added by** on an item is different from who is signed in now. Stock changes are always recorded against the signed-in user carrying them out; the product dialog makes this distinction explicit.

### Team

- All signed-in users can see the team list.
- Admins can add members, promote/demote other members, and reset passwords. Resetting a password signs that user out of their existing sessions.
- At least one admin always remains.
- **This device → Sign out** signs out the current session.

### Accounts

The first account created is the admin. By default new accounts are created only by an admin on the Team page. Set `ALLOW_SIGNUPS=true` in `.env` to allow anyone who can reach the site to create a member account. Passwords must be at least 8 characters.

---

## Configuration

Copy `.env.example` to `.env` and adjust as needed. Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HILDINGTARIE_HOST` | `0.0.0.0` | Interface/address to bind (use `127.0.0.1` if a local proxy only should reach it). Legacy `LARDER_HOST` is still accepted. Bare `HOST` is ignored unless it is an IP literal or `localhost`, because shells commonly export `HOST=<hostname>`. |
| `DB_PATH` | `./data/hildingtarie.sqlite` | SQLite database file (relative paths resolve from the project folder). Existing installs that still have `data/larder.sqlite` keep using that file automatically. |
| `BASE_PATH` | `/` | Public URL prefix when hosted under a subpath, e.g. `/hildingtarie/` |
| `HTTPS_PORT` | `3443` | HTTPS port when started with `npm run https` or `HTTPS=1` |
| `HTTPS` | unset | Set to `1` to serve HTTPS directly with `TLS_CERT`/`TLS_KEY` |
| `TLS_CERT` / `TLS_KEY` | `.cert/fullchain.pem`, `.cert/server-key.pem` | Override certificate paths |
| `ALLOW_SIGNUPS` | `false` | Allow self-service member registration |
| `TRUST_PROXY` | `0` | Set to `1` behind a trusted reverse proxy (secure cookies, forwarded host, client IP) |
| `COOKIE_SECURE` | `auto` | Override session-cookie `Secure` detection with `true`/`false` |

Do not enable open sign-ups or expose the HTTP port directly to the public internet. For remote access use an HTTPS tunnel, VPN, or reverse proxy with TLS.

---

## Upgrading from the previous “Larder” name

Renaming is backwards-compatible with existing data and sessions:

- If `data/larder.sqlite` exists and `data/hildingtarie.sqlite` does not, the server keeps using the existing database automatically. No data is lost; just keep backing up whichever file is present.
- Existing browsers with the old `larder_session` cookie remain signed in; the old cookie is cleared and replaced on the next login/logout.
- The FreeBSD service is now `hildingtarie`: install `scripts/hildingtarie.rc`, enable `hildingtarie_enable=YES`, and remove the old `larder` service/script. Rename any custom `larder_*` rc.conf settings to `hildingtarie_*`.
- `LARDER_HOST` / `LARDER_BASE_PATH` are still accepted as legacy env aliases.

## Data and backups

- Database: `data/hildingtarie.sqlite` (SQLite in WAL mode).
- Easiest backup: stop the server, then copy `data/hildingtarie.sqlite` (and any `-wal`/`-shm` files if present).
- Or make a consistent online backup with the SQLite CLI:

  ```bash
  mkdir -p backup
  sqlite3 data/hildingtarie.sqlite ".backup 'backup/hildingtarie-$(date +%F).sqlite'"
  ```

There are no uploaded product images or other binary assets in the database.

---

## Security notes

- Passwords are hashed with scrypt (per-user random salt). Sessions use random 256-bit tokens; only a SHA-256 hash of each token is stored server-side.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS.
- State-changing requests must be JSON and same-origin (`Origin` check), which protects against CSRF; there are no CORS headers.
- Login failures are rate-limited by client IP across all usernames, so rotating or nonexistent usernames cannot bypass the limit.
- Responses have a restrictive Content-Security-Policy and camera permission is limited to same-origin.
- Camera frames are decoded locally in the browser; no image or video leaves the device.
- There is no email-based password recovery — an admin resets passwords from the Team page.

---

## Development and tests

```bash
npm run build          # build public/app.js from client/
npm run build:watch    # rebuild client bundle on changes
npm run dev            # build once, then run the server with --watch
npm test               # build and run the API test suite (node:test)
```

Project layout:

```
client/                browser source (ES modules)
  app.js               auth, shell, routing
  core.js              API client, state, dialogs, form helpers, formatting
  scanner.js           ZXing camera + photo scanner
  views/               scan, inventory, activity, team
server/                Express API and SQLite layer
public/                static assets, built app.js, icons, manifest
scripts/               build and local certificate helpers
tests/api.test.js      end-to-end API tests (auth, stock, archive, stats, CSRF, rate limits)
```

The browser bundle is built with esbuild and is ignored by git; `npm start`, `npm run https`, `npm run dev` and `npm test` build it first. The raster app icons are committed; regenerate them only if needed with `python3 scripts/generate-icons.py` (requires Pillow).

---

## Troubleshooting

- **Camera preview stays black / permission denied** — make sure the iPhone is on an `https://` URL, allow camera access (iPhone: **Settings → Safari → Camera**), close other apps using the camera, then tap **Start camera** again. Or use photo/manual scanning.
- **Certificate warning on iPhone** — install `.cert/ca.pem`, then enable full trust under **Settings → General → About → Certificate Trust Settings**.
- **Barcode not recognised** — use good light, hold the code 15–20 cm away so it fills a good part of the viewfinder, or try **Scan from photo**. If the label is damaged, type the digits by hand.
- **A new item is not found after scanning** — when a scanned code is unknown, Hildingtarie asks you to name it and checks it in first; afterwards it is linked to that code for everyone.
- **404s for `styles.css`, `app.js`, icons or manifest behind a reverse proxy** — Hildingtarie is probably mounted under a subpath. Set `BASE_PATH=/your-prefix/` in `.env`, restart, and make sure the proxy forwards that path to the backend (stripped or intact both work).
- **Can't sign in** — usernames are case-insensitive. An admin can reset a forgotten password from the Team page.
- **`EAI_ADDRFAMILY` / cannot listen on a hostname** — Hildingtarie binds with `HILDINGTARIE_HOST` (default `0.0.0.0`), not the bare `HOST` environment variable that some shells set to the machine's hostname. Put `HILDINGTARIE_HOST=0.0.0.0` in `.env` if you want to set it explicitly.
