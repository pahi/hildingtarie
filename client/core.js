export const ROUTES = ['scan', 'inventory', 'activity', 'team'];

export const state = {
  user: null,
  needsSetup: false,
  allowSignups: false,
  authMode: 'login',
  route: 'scan',
  scanner: { scanning: false, starting: false, canFlip: false, deviceLabel: '' },
  stats: null,
  inventory: {
    q: '',
    category: '',
    status: 'all',
    archived: false,
    products: [],
    categories: [],
    loaded: false,
    loading: false,
    reqId: 0
  },
  activity: {
    items: [],
    offset: 0,
    hasMore: true,
    total: 0,
    loading: false,
    reqId: 0,
    loaded: false
  },
  users: [],
  dialogToken: 0
};

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

export function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

export function avatarTone(id) {
  return `tone-${Math.abs(Number(id) || 0) % 4}`;
}

export function dateLabel(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function dateTimeLabel(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function relativeTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diff = Math.max(0, Date.now() - date.getTime());
  if (diff < 60 * 1000) return 'just now';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} min ago`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} hr ago`;
  if (diff < 7 * 24 * 60 * 60 * 1000) {
    const days = Math.floor(diff / (24 * 60 * 60 * 1000));
    return days === 1 ? 'yesterday' : `${days} days ago`;
  }
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(date);
}

export function localDayKey(iso) {
  const date = new Date(iso);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function dayGroupLabel(iso) {
  const date = new Date(iso);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;
  const key = localDayKey(iso);
  if (key === todayKey) return 'Today';
  if (key === yesterdayKey) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  }).format(date);
}

export function loadingMarkup(label = 'Loading…') {
  return `<div class="loading-row"><span class="spinner spinner-sm"></span><span>${esc(label)}</span></div>`;
}

export function emptyState(iconName, title, text, actions = '', tone = '') {
  return `<div class="empty-state${tone === 'error' ? ' empty-state-error' : ''}">
    <div class="empty-icon${tone === 'warn' || tone === 'error' ? ' empty-icon-warn' : ''}">${icon(iconName)}</div>
    <h3>${esc(title)}</h3>
    <p>${esc(text)}</p>
    ${actions ? `<div class="empty-actions">${actions}</div>` : ''}
  </div>`;
}

export function statsMarkup(data) {
  if (!data) {
    return `<div class="stat-grid">${Array.from({ length: 4 })
      .map(
        () =>
          '<div class="stat-tile stat-skeleton"><span class="skeleton skeleton-lg"></span><span class="skeleton skeleton-sm"></span></div>'
      )
      .join('')}</div>`;
  }
  const tiles = [
    { iconName: 'inventory', value: data.products, label: 'Products tracked', tone: '' },
    { iconName: 'plus', value: data.units, label: 'Units on hand', tone: '' },
    { iconName: 'alert', value: data.lowStock, label: 'Low stock', tone: data.lowStock > 0 ? 'warn' : '' },
    {
      iconName: 'activity',
      value: `${data.checkedInToday} in · ${data.checkedOutToday} out`,
      label: 'Movements today',
      tone: '',
      text: true
    }
  ];
  return `<div class="stat-grid">${tiles
    .map(
      (tile) => `<div class="stat-tile${tile.tone ? ` stat-${tile.tone}` : ''}">
        <span class="stat-icon">${icon(tile.iconName)}</span>
        <div class="stat-copy">
          <strong class="stat-value${tile.text ? ' stat-value-text' : ''}">${esc(tile.value)}</strong>
          <span class="stat-label">${esc(tile.label)}</span>
        </div>
      </div>`
    )
    .join('')}</div>`;
}

export function renderStats(el, data) {
  if (el) el.innerHTML = statsMarkup(data);
}

let toastCount = 0;
export function showToast(message, tone = 'success') {
  const root = $('#toasts');
  if (!root) return;
  toastCount += 1;
  const el = document.createElement('div');
  el.className = `toast toast-${tone}`;
  el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  el.innerHTML = `${icon(tone === 'error' ? 'alert' : 'check')}<span>${esc(message)}</span>`;
  root.appendChild(el);
  while (root.children.length > 3) root.firstElementChild.remove();
  requestAnimationFrame(() => el.classList.add('is-visible'));
  setTimeout(() => {
    el.classList.remove('is-visible');
    setTimeout(() => el.remove(), 260);
  }, 3800);
}

let unauthorizedHandler = null;
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  } else if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    payload = '{}';
  }
  let res;
  try {
    res = await fetch(apiUrl(path), { method, headers, body: payload });
  } catch {
    const err = new Error('Could not reach the server. Check your connection and try again.');
    err.status = 0;
    err.code = 'NETWORK';
    throw err;
  }
  let data = null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('json')) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status}).`);
    err.status = res.status;
    err.code = data && data.code;
    if (data && typeof data === 'object') {
      if (data.available !== undefined) err.available = data.available;
      if (data.productId !== undefined) err.productId = data.productId;
    }
    if (res.status === 401 && !path.startsWith('/auth/') && typeof unauthorizedHandler === 'function') {
      unauthorizedHandler();
    }
    throw err;
  }
  return data;
}

const baseMeta = document.querySelector('meta[name="hildingtarie-base"]');
const BASE_PREFIX = baseMeta && baseMeta.content ? baseMeta.content.replace(/\/$/, '') : '';

export function assetUrl(relativePath) {
  return BASE_PREFIX ? `${BASE_PREFIX}/${relativePath.replace(/^\//, '')}` : relativePath.replace(/^\//, '');
}

function apiUrl(path) {
  if (BASE_PREFIX) return `${BASE_PREFIX}/api${path}`;
  return new URL(`api${path}`, document.baseURI).toString();
}

export const dialogEl = $('#app-dialog');

export function openDialog(html) {
  const token = ++state.dialogToken;
  dialogEl.innerHTML = html;
  $$('[data-close-dialog]', dialogEl).forEach((btn) => btn.addEventListener('click', closeDialog));
  if (!dialogEl.open) dialogEl.showModal();
  dialogEl.scrollTop = 0;
  const target =
    dialogEl.querySelector('[autofocus]') ||
    dialogEl.querySelector('input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])');
  if (target) {
    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }
  }
  return token;
}

export function closeDialog() {
  if (dialogEl.open) dialogEl.close();
}

export function isDialogOpen() {
  return dialogEl.open;
}

dialogEl.addEventListener('close', () => {
  // If a new dialog was opened before this queued close event fired, keep the
  // new dialog's token intact so its in-flight request is still accepted.
  if (!dialogEl.open) state.dialogToken++;
});
dialogEl.addEventListener('click', (event) => {
  if (event.target === dialogEl) closeDialog();
});

export function setFormError(form, message) {
  const el = form && form.querySelector('.form-error');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
  if (message && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
}

export function setBusy(button, busy, label = 'Working…') {
  if (!button) return;
  if (busy) {
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="btn-spinner"></span><span>${esc(label)}</span>`;
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

export function wireKindButtons(root, initialKind, onChange) {
  let kind = initialKind;
  const buttons = $$('[data-kind]', root);
  const render = () => {
    buttons.forEach((btn) => {
      const active = btn.dataset.kind === kind;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (typeof onChange === 'function') onChange(kind);
  };
  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      kind = btn.dataset.kind;
      render();
    });
  });
  render();
  return {
    get kind() {
      return kind;
    }
  };
}

export function wireQtyStepper(root, input, { min = 1, max = 99999 } = {}) {
  if (!input) return;
  $$('[data-qty-step]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = Number.parseInt(input.value, 10);
      const base = Number.isFinite(raw) ? raw : min;
      const next = Math.min(max, Math.max(min, base + Number(btn.dataset.qtyStep)));
      input.value = String(next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
}

export function safeInt(value, { min = 0, max = 99999, fallback = null } = {}) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
}

export function monthYearLabel(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(date);
}
