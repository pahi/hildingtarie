import {
  $,
  $$,
  state,
  ROUTES,
  esc,
  icon,
  initials,
  avatarTone,
  api,
  setUnauthorizedHandler,
  showToast,
  setFormError,
  setBusy,
  closeDialog,
  assetUrl
} from './core.js';
import { renderScanView, stopScanner } from './views/scan.js';
import { renderInventoryView } from './views/inventory.js';
import { renderActivityView } from './views/activity.js';
import { renderTeamView } from './views/team.js';

const USERNAME_PATTERN = '[A-Za-z0-9][A-Za-z0-9_.\\-]{2,31}';

function normalizeRouteHash() {
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0];
  if (ROUTES.includes(raw)) return raw;
  history.replaceState(null, '', '#/scan');
  return 'scan';
}

function handleRouteChange() {
  if (!state.user) return;
  stopScanner();
  closeDialog();
  const route = normalizeRouteHash();
  state.route = route;
  updateNav(route);
  renderRoute(route);
  window.scrollTo(0, 0);
}

function renderRoute(route) {
  switch (route) {
    case 'scan':
      renderScanView();
      break;
    case 'inventory':
      renderInventoryView();
      break;
    case 'activity':
      renderActivityView();
      break;
    case 'team':
      renderTeamView();
      break;
    default:
      renderScanView();
  }
}

function updateNav(route) {
  $$('.nav-link, .tab-link').forEach((link) => {
    const active = link.dataset.route === route;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function renderShellUser() {
  const user = state.user;
  if (!user) return;
  const tone = avatarTone(user.id);
  const init = initials(user.displayName);
  const role = user.role === 'admin' ? 'Admin' : 'Member';

  const sidebar = $('#sidebar-user');
  if (sidebar) {
    sidebar.innerHTML = `<span class="avatar ${tone}" aria-hidden="true">${esc(init)}</span><div class="user-meta"><strong>${esc(user.displayName)}</strong><span>${role} · @${esc(user.username)}</span></div>`;
  }
  const topbar = $('#topbar-user');
  if (topbar) {
    topbar.innerHTML = `<span class="avatar avatar-sm ${tone}" aria-hidden="true">${esc(init)}</span>`;
    topbar.setAttribute('aria-label', `${user.displayName} — team and account`);
  }
}

/* ------------------------------------------------------------------ auth */

function authHeroMarkup() {
  return `<section class="auth-hero">
    <div class="brand brand-auth">
      <img src="${assetUrl('icons/icon.svg')}" alt="" width="40" height="40">
      <span class="brand-name">Hildingtarie</span>
    </div>
    <div class="auth-hero-copy">
      <p class="eyebrow">Home inventory, simplified</p>
      <h1>Know what's in the cupboard.</h1>
      <p class="auth-hero-text">Scan barcodes and QR codes with your iPhone camera, check groceries and household staples in and out, and see who changed what — together.</p>
      <ul class="auth-points">
        <li>${icon('scan')}<div><strong>Scan with your camera</strong><span>Retail barcodes and QR codes, straight from your iPhone.</span></div></li>
        <li>${icon('inventory')}<div><strong>Check in and out</strong><span>Keep shared stock counts honest without spreadsheets.</span></div></li>
        <li>${icon('team')}<div><strong>Everyone accounted for</strong><span>Every movement is recorded against the signed-in user.</span></div></li>
      </ul>
    </div>
    <p class="auth-foot">${icon('lock')}<span>Private by design — your inventory stays on your server.</span></p>
  </section>`;
}

function showAuth(mode = 'login', { notice = '' } = {}) {
  if (state.needsSetup) mode = 'setup';
  if (mode === 'register' && !state.allowSignups) mode = 'login';
  if (!['setup', 'login', 'register'].includes(mode)) mode = 'login';
  state.authMode = mode;

  const auth = $('#auth');
  const shell = $('#shell');
  const loading = $('#loading');
  if (loading) loading.hidden = true;
  if (shell) {
    shell.hidden = true;
    const view = $('#view');
    if (view) view.innerHTML = '';
  }
  auth.hidden = false;

  const isSetup = mode === 'setup';
  const isRegister = mode === 'register';
  const isLogin = mode === 'login';

  const eyebrow = isSetup ? 'First-run setup' : isRegister ? 'Create account' : 'Sign in';
  const title = isSetup ? 'Set up Hildingtarie' : isRegister ? 'Join Hildingtarie' : 'Welcome back';
  const lede = isSetup
    ? 'Create the first account. As admin, you can add household members from the Team page.'
    : isRegister
      ? 'Create an account to scan and track shared stock under your own name.'
      : 'Sign in to scan, stock and track your shared inventory.';
  const submitLabel = isSetup ? 'Create admin account' : isRegister ? 'Create account' : 'Sign in';

  const accountFields = `
    <div class="form-grid auth-name-grid">
      <label class="field">Display name
        <input name="displayName" type="text" required maxlength="60" autocomplete="name" autofocus>
      </label>
      <label class="field">Username
        <input name="username" type="text" required minlength="3" maxlength="32" pattern="${USERNAME_PATTERN}" autocomplete="username" autocapitalize="none" spellcheck="false">
      </label>
    </div>
    <label class="field">Password <span class="optional">8+ characters</span>
      <input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password">
    </label>
    <label class="field">Confirm password
      <input name="confirm" type="password" required minlength="8" maxlength="128" autocomplete="new-password">
    </label>`;

  const loginFields = `
    <label class="field">Username
      <input name="username" type="text" required autocomplete="username" autocapitalize="none" spellcheck="false" autofocus>
    </label>
    <label class="field">Password
      <input name="password" type="password" required autocomplete="current-password">
    </label>`;

  let switchHtml = '';
  if (isLogin) {
    switchHtml = state.allowSignups
      ? `<p class="auth-switch">New here? <button type="button" class="link-btn" data-auth-switch="register">Create an account</button></p>`
      : `<p class="auth-switch muted">New here? Ask an admin to add you from the Team page.</p>`;
  } else if (isRegister) {
    switchHtml = `<p class="auth-switch">Already have an account? <button type="button" class="link-btn" data-auth-switch="login">Sign in</button></p>`;
  } else {
    switchHtml = `<p class="auth-switch muted">This first account is the admin. You can add other people once you're in.</p>`;
  }

  auth.innerHTML = `<div class="auth-wrap">
    ${authHeroMarkup()}
    <section class="auth-panel card" aria-label="Account access">
      <div class="auth-panel-head">
        <p class="eyebrow">${eyebrow}</p>
        <h1>${title}</h1>
        <p class="lede">${lede}</p>
      </div>
      ${notice ? `<div class="notice notice-info" role="status">${icon('lock')}<span>${esc(notice)}</span></div>` : ''}
      <form id="auth-form" class="form-stack">
        ${isLogin ? loginFields : accountFields}
        <p class="form-error" hidden role="alert"></p>
        <button type="submit" class="btn btn-primary btn-block">${submitLabel}</button>
      </form>
      ${switchHtml}
    </section>
  </div>`;

  $$('[data-auth-switch]', auth).forEach((button) => {
    button.addEventListener('click', () => showAuth(button.dataset.authSwitch));
  });

  const form = $('#auth-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');

    if (isLogin) {
      if (!username || !password) {
        setFormError(form, 'Enter your username and password.');
        return;
      }
    } else {
      const displayName = String(fd.get('displayName') || '').trim();
      const confirm = String(fd.get('confirm') || '');
      if (!displayName) {
        setFormError(form, 'Display name is required.');
        form.elements.displayName.focus();
        return;
      }
      if (password.length < 8) {
        setFormError(form, 'Password must be at least 8 characters.');
        form.elements.password.focus();
        return;
      }
      if (password !== confirm) {
        setFormError(form, "Those passwords don't match.");
        form.elements.confirm.focus();
        return;
      }
    }

    const button = form.querySelector('button[type="submit"]');
    setBusy(button, true, isSetup ? 'Creating admin account…' : isRegister ? 'Creating account…' : 'Signing in…');

    try {
      const payload = isLogin
        ? { username, password }
        : { displayName: String(fd.get('displayName') || '').trim(), username, password };
      const data = await api(isLogin ? '/auth/login' : '/auth/register', { method: 'POST', body: payload });
      state.user = data.user;
      state.needsSetup = false;
      await enterApp();
    } catch (err) {
      setBusy(button, false);
      setFormError(form, err.message);
      if (err.code === 'USERNAME_TAKEN' || err.code === 'INVALID_USERNAME') {
        if (form.elements.username) form.elements.username.focus();
      } else if (err.code === 'BAD_CREDENTIALS') {
        if (form.elements.password && form.elements.password.select) form.elements.password.select();
      }
    }
  });

  const focusTarget = auth.querySelector('[autofocus]');
  if (focusTarget) {
    requestAnimationFrame(() => {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch {
        focusTarget.focus();
      }
    });
  }
}

async function enterApp() {
  // Refresh server-side settings (e.g. whether open signups are allowed).
  try {
    const meta = await api('/auth/me');
    if (meta.user) state.user = meta.user;
    state.needsSetup = Boolean(meta.needsSetup);
    state.allowSignups = Boolean(meta.allowSignups);
  } catch {
    // Keep the user data returned by the sign-in response.
  }

  const loading = $('#loading');
  const auth = $('#auth');
  const shell = $('#shell');
  if (loading) loading.hidden = true;
  if (auth) {
    auth.hidden = true;
    auth.innerHTML = '';
  }
  if (shell) shell.hidden = false;

  renderShellUser();
  stopScanner();
  closeDialog();
  const route = normalizeRouteHash();
  state.route = route;
  updateNav(route);
  renderRoute(route);
  window.scrollTo(0, 0);
}

function leaveApp() {
  stopScanner();
  closeDialog();
  state.user = null;
  state.stats = null;
  state.users = [];
  state.inventory.products = [];
  state.inventory.categories = [];
  state.inventory.loaded = false;
  state.inventory.q = '';
  state.inventory.category = '';
  state.inventory.status = 'all';
  state.inventory.archived = false;
  state.activity = { items: [], offset: 0, hasMore: true, total: 0, loading: false, reqId: 0, loaded: false };
  const shell = $('#shell');
  if (shell) shell.hidden = true;
  const view = $('#view');
  if (view) view.innerHTML = '';
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST', body: {} });
  } catch (err) {
    if (err.status !== 401) {
      showToast(err.message || 'Could not sign out. Please try again.', 'error');
      return;
    }
  }
  leaveApp();
  showAuth('login', { notice: 'You have been signed out.' });
  window.scrollTo(0, 0);
}

function handleSessionExpired() {
  if (!state.user) return;
  leaveApp();
  showAuth('login', { notice: 'Your session has ended. Please sign in again.' });
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------------- boot */

function bindGlobal() {
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="logout"]');
    if (!button) return;
    event.preventDefault();
    if (button.dataset.busy) return;
    button.dataset.busy = '1';
    button.disabled = true;
    logout().finally(() => {
      if (button.isConnected) {
        button.disabled = false;
        delete button.dataset.busy;
      }
    });
  });

  window.addEventListener('hashchange', () => {
    if (state.user) handleRouteChange();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopScanner();
  });
}

async function init() {
  setUnauthorizedHandler(handleSessionExpired);
  bindGlobal();

  try {
    const data = await api('/auth/me');
    state.user = data.user || null;
    state.needsSetup = Boolean(data.needsSetup);
    state.allowSignups = Boolean(data.allowSignups);
    if (state.user) {
      await enterApp();
    } else {
      showAuth(state.needsSetup ? 'setup' : 'login');
      window.scrollTo(0, 0);
    }
  } catch (err) {
    state.user = null;
    state.needsSetup = false;
    showAuth('login', { notice: err.message || 'Could not reach the server. Please try again.' });
    window.scrollTo(0, 0);
  }
}

init();
