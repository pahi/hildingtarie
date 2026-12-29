import {
  $,
  state,
  esc,
  icon,
  initials,
  avatarTone,
  relativeTime,
  dateTimeLabel,
  localDayKey,
  dayGroupLabel,
  loadingMarkup,
  emptyState,
  showToast,
  api
} from '../core.js';

const PAGE_SIZE = 20;

function movementMarkup(movement) {
  const isIn = movement.kind === 'in';
  const amount = `${isIn ? '+' : '−'}${movement.quantity}`;
  const code = movement.productBarcode
    ? `<code class="barcode inline-barcode">${esc(movement.productBarcode)}</code>`
    : '<span class="muted">No barcode</span>';
  const note = movement.note ? `<p class="movement-note">“${esc(movement.note)}”</p>` : '';
  return `<li class="movement-item">
    <span class="avatar avatar-sm ${avatarTone(movement.userId)}" aria-hidden="true">${esc(initials(movement.userDisplayName))}</span>
    <div class="movement-main">
      <p class="movement-text"><strong>${esc(movement.userDisplayName)}</strong> ${isIn ? 'checked in' : 'checked out'} <strong>${movement.quantity} ${esc(movement.productUnit)}</strong> of <strong>${esc(movement.productName)}</strong></p>
      <p class="movement-meta"><span title="${esc(dateTimeLabel(movement.createdAt))}">${esc(relativeTime(movement.createdAt))}</span><span class="dot">·</span>${code}</p>
      ${note}
    </div>
    <span class="movement-amount ${isIn ? 'is-in' : 'is-out'}">${esc(amount)}</span>
  </li>`;
}

export function renderActivityView() {
  state.activity = {
    items: [],
    offset: 0,
    hasMore: true,
    total: 0,
    loading: false,
    reqId: 0,
    loaded: false
  };

  const view = $('#view');
  view.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Activity</h1>
        <p class="lede">Every check-in and check-out, attributed to the signed-in user.</p>
      </div>
    </div>

    <section class="card timeline-card" aria-label="Stock activity">
      <div class="card-head timeline-head">
        <h2>Stock movements</h2>
        <span id="activity-total" class="badge badge-muted"></span>
      </div>
      <div id="activity-list" class="activity-list">${loadingMarkup('Loading activity…')}</div>
    </section>`;

  $('#activity-list').addEventListener('click', (event) => {
    const more = event.target.closest('[data-activity-more]');
    if (more) {
      loadActivity(false);
      return;
    }
    const retry = event.target.closest('[data-action="retry-activity"]');
    if (retry) loadActivity(true);
  });

  loadActivity(true);
}

async function loadActivity(reset) {
  if (state.route !== 'activity') return;
  const a = state.activity;
  if (a.loading) return;

  if (reset) {
    a.items = [];
    a.offset = 0;
    a.hasMore = true;
    a.total = 0;
    a.loaded = false;
  }

  const reqId = ++a.reqId;
  a.loading = true;
  const list = $('#activity-list');
  const totalEl = $('#activity-total');

  if (reset) {
    if (list) list.innerHTML = loadingMarkup('Loading activity…');
    if (totalEl) totalEl.textContent = '';
  } else {
    renderActivityList();
  }

  try {
    const data = await api(`/movements?limit=${PAGE_SIZE}&offset=${a.offset}`);
    if (reqId !== a.reqId || state.route !== 'activity') return;
    if (reset) a.items = data.movements;
    else a.items.push(...data.movements);
    a.offset += data.movements.length;
    a.hasMore = data.hasMore;
    a.total = data.total;
    a.loading = false;
    a.loaded = true;
    renderActivityList();
  } catch (err) {
    if (reqId !== a.reqId || state.route !== 'activity') return;
    if (err.status === 401) return;
    a.loading = false;
    a.loaded = true;
    if (a.items.length) {
      renderActivityList();
      showToast(err.message, 'error');
    } else if (list) {
      list.innerHTML = emptyState(
        'alert',
        'Could not load activity',
        err.message,
        '<button type="button" class="btn btn-soft" data-action="retry-activity">Try again</button>',
        'error'
      );
    }
  }
}

function renderActivityList() {
  const list = $('#activity-list');
  if (!list) return;
  const a = state.activity;
  const totalEl = $('#activity-total');
  if (totalEl) {
    totalEl.textContent = a.total ? `${a.total} ${a.total === 1 ? 'movement' : 'movements'}` : '';
  }

  if (!a.items.length) {
    list.innerHTML = emptyState(
      'activity',
      'No activity yet',
      'Check something in from the Scan tab and it will appear here.',
      `<a class="btn btn-soft" href="#/scan">${icon('scan')} Go to Scan</a>`
    );
    return;
  }

  const groups = [];
  let current = null;
  for (const movement of a.items) {
    const key = localDayKey(movement.createdAt);
    if (!current || current.key !== key) {
      current = { key, label: dayGroupLabel(movement.createdAt), items: [] };
      groups.push(current);
    }
    current.items.push(movement);
  }

  const groupsHtml = groups
    .map(
      (group) => `<section class="timeline-day">
        <h3 class="timeline-day-label">${esc(group.label)}</h3>
        <ul class="timeline-items">${group.items.map(movementMarkup).join('')}</ul>
      </section>`
    )
    .join('');

  let footer = '';
  if (a.loading) {
    footer = '<div class="timeline-foot"><button type="button" class="btn btn-soft" disabled><span class="btn-spinner"></span> Loading…</button></div>';
  } else if (a.hasMore) {
    footer =
      '<div class="timeline-foot"><button type="button" class="btn btn-soft" data-activity-more>Load older activity</button></div>';
  } else {
    footer = `<div class="timeline-foot"><p class="timeline-end">${icon('check')} You're all caught up — ${a.total} ${a.total === 1 ? 'movement' : 'movements'} in total.</p></div>`;
  }

  list.innerHTML = `<div class="timeline">${groupsHtml}${footer}</div>`;
}
