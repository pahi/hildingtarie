import {
  $,
  $$,
  state,
  esc,
  icon,
  initials,
  statsMarkup,
  renderStats,
  loadingMarkup,
  emptyState,
  showToast,
  api,
  openDialog,
  closeDialog,
  setFormError,
  setBusy,
  wireKindButtons,
  wireQtyStepper,
  safeInt
} from '../core.js';

const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'low', label: 'Low stock' },
  { value: 'out', label: 'Out of stock' }
];

function statusChipsMarkup(current) {
  return STATUS_FILTERS.map(
    (item) =>
      `<button type="button" class="filter-chip${current === item.value ? ' is-active' : ''}" data-status="${item.value}" aria-pressed="${current === item.value}">${esc(item.label)}</button>`
  ).join('');
}

function categoryOptionsMarkup() {
  const f = state.inventory;
  const categories = [...f.categories];
  if (f.category && !categories.includes(f.category)) categories.push(f.category);
  categories.sort((a, b) => a.localeCompare(b));
  return (
    '<option value="">All categories</option>' +
    categories.map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join('')
  );
}

function stockBadgeMarkup(product) {
  if (product.archived) return '<span class="badge badge-muted">Archived</span>';
  if (product.status === 'out') return '<span class="badge badge-out">Out of stock</span>';
  if (product.status === 'low') return '<span class="badge badge-low">Low stock</span>';
  return '';
}

function productCardMarkup(product) {
  const action = product.archived
    ? `<button type="button" class="btn btn-soft btn-sm" data-action="restore-product" data-product-id="${product.id}">${icon('restore')}<span>Restore</span></button>`
    : `<button type="button" class="btn btn-soft btn-sm" data-action="open-product" data-product-id="${product.id}">${icon('edit')}<span>Manage</span></button>`;
  return `<article class="product-card${product.archived ? ' is-archived' : ''}">
    <div class="product-main">
      <div class="product-thumb" aria-hidden="true">${esc(initials(product.name).slice(0, 1))}</div>
      <div class="product-info">
        <h3 class="product-name">${esc(product.name)}</h3>
        <p class="product-meta">${product.brand ? `${esc(product.brand)} · ` : ''}${esc(product.category)}</p>
        <p class="product-code">${product.barcode ? `<span class="code-caption">Code</span><code class="barcode">${esc(product.barcode)}</code>` : '<span class="muted">No barcode</span>'}</p>
      </div>
    </div>
    <div class="product-side">
      <div class="product-qty"><strong>${product.quantity}</strong><span>${esc(product.unit)}</span></div>
      ${stockBadgeMarkup(product)}
      ${action}
    </div>
  </article>`;
}

export function renderInventoryView() {
  const view = $('#view');
  const f = state.inventory;
  view.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Inventory</h1>
        <p class="lede">Everything in your shared larder, with stock counts updated as people scan.</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-add-product">${icon('plus')}<span>Add product</span></button>
    </div>

    <section class="card overview-card" aria-label="Inventory overview">
      <div id="inventory-stats">${statsMarkup(state.stats)}</div>
    </section>

    <section class="card inventory-card" aria-label="Products">
      <div class="inventory-toolbar">
        <div class="search-field">
          ${icon('search')}
          <input id="inventory-search" type="search" placeholder="Search name, brand or barcode" aria-label="Search inventory" autocomplete="off" spellcheck="false" value="${esc(f.q)}">
        </div>
        <div class="select-field">
          <label class="sr-only" for="inventory-category">Category</label>
          <select id="inventory-category">${categoryOptionsMarkup()}</select>
        </div>
      </div>

      <div class="filter-row">
        <div class="filter-chips" role="group" aria-label="Filter by stock status">${statusChipsMarkup(f.status)}</div>
        <button type="button" class="filter-chip filter-chip-archive${f.archived ? ' is-active' : ''}" id="btn-archived" aria-pressed="${f.archived}">${icon('archive')}<span>Archived</span></button>
      </div>

      <div class="list-head">
        <span id="inventory-count" class="result-count"></span>
        <span id="inventory-refreshing" class="list-refreshing" hidden><span class="spinner spinner-xs"></span>Updating…</span>
      </div>

      <div id="inventory-list" class="product-list">${loadingMarkup('Checking the shelves…')}</div>
    </section>`;

  const searchInput = $('#inventory-search');
  let searchTimer = null;
  const scheduleSearch = () => {
    f.q = searchInput.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (state.route === 'inventory') loadInventoryProducts({ skeleton: false });
    }, 220);
  };
  searchInput.addEventListener('input', scheduleSearch);
  searchInput.addEventListener('search', scheduleSearch);

  $('#btn-add-product').addEventListener('click', openAddProductDialog);

  const categorySelect = $('#inventory-category');
  categorySelect.value = f.category;
  categorySelect.addEventListener('change', (event) => {
    f.category = event.target.value;
    loadInventoryProducts({ skeleton: false });
  });

  $$('#view [data-status]').forEach((button) => {
    button.addEventListener('click', () => {
      f.status = button.dataset.status;
      f.archived = false;
      updateInventoryFilterUI();
      loadInventoryProducts({ skeleton: false });
    });
  });

  $('#btn-archived').addEventListener('click', () => {
    f.archived = !f.archived;
    f.status = 'all';
    updateInventoryFilterUI();
    loadInventoryProducts({ skeleton: false });
  });

  $('#inventory-list').addEventListener('click', handleInventoryListClick);

  updateInventoryFilterUI();
  loadInventoryProducts({ skeleton: true });
  loadInventoryStats();
}

function updateInventoryFilterUI() {
  const f = state.inventory;
  $$('#view [data-status]').forEach((button) => {
    const active = button.dataset.status === f.status;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  const archive = $('#btn-archived');
  if (archive) {
    archive.classList.toggle('is-active', f.archived);
    archive.setAttribute('aria-pressed', String(f.archived));
  }
}

function renderCategoryOptions() {
  const select = $('#inventory-category');
  if (!select) return;
  select.innerHTML = categoryOptionsMarkup();
  select.value = state.inventory.category;
}

async function loadInventoryProducts({ skeleton = false } = {}) {
  if (state.route !== 'inventory') return;
  const f = state.inventory;
  const reqId = ++f.reqId;
  f.loading = true;

  const list = $('#inventory-list');
  const refreshing = $('#inventory-refreshing');
  if (skeleton || !f.loaded) {
    if (list) list.innerHTML = loadingMarkup('Checking the shelves…');
  } else if (list) {
    list.classList.add('is-refreshing');
    if (refreshing) refreshing.hidden = false;
  }

  const params = new URLSearchParams();
  if (f.q.trim()) params.set('q', f.q.trim());
  if (f.category) params.set('category', f.category);
  if (f.status !== 'all') params.set('status', f.status);
  if (f.archived) params.set('archived', '1');

  try {
    const data = await api(`/products${params.toString() ? `?${params.toString()}` : ''}`);
    if (reqId !== f.reqId || state.route !== 'inventory') return;
    f.products = data.products;
    f.categories = data.categories;
    f.loaded = true;
    f.loading = false;
    renderCategoryOptions();
    renderInventoryList();
  } catch (err) {
    if (reqId !== f.reqId || state.route !== 'inventory') return;
    if (err.status === 401) return;
    f.loading = false;
    if (list) {
      list.classList.remove('is-refreshing');
      list.innerHTML = emptyState(
        'alert',
        'Could not load inventory',
        err.message,
        '<button type="button" class="btn btn-soft" data-action="retry-products">Try again</button>',
        'error'
      );
    }
    if (refreshing) refreshing.hidden = true;
    const count = $('#inventory-count');
    if (count) count.textContent = '';
  }
}

function renderInventoryList() {
  const list = $('#inventory-list');
  if (!list) return;
  const f = state.inventory;
  list.classList.remove('is-refreshing');
  const refreshing = $('#inventory-refreshing');
  if (refreshing) refreshing.hidden = true;

  const countEl = $('#inventory-count');
  const units = f.products.reduce((sum, product) => sum + product.quantity, 0);
  if (countEl) {
    countEl.textContent = f.products.length
      ? `${f.products.length} ${f.products.length === 1 ? 'product' : 'products'} · ${units} ${units === 1 ? 'unit' : 'units'}${f.archived ? ' · archived' : ''}`
      : '';
  }

  const filtered = Boolean(f.q.trim() || f.category || f.status !== 'all');

  if (!f.products.length) {
    if (f.archived) {
      list.innerHTML = filtered
        ? emptyState(
            'archive',
            'No archived products match',
            'Try different filters or return to active inventory.',
            '<button type="button" class="btn btn-soft" data-action="clear-filters">Clear filters</button>'
          )
        : emptyState('archive', 'No archived products', 'Products you archive while out of stock will appear here so you can restore them.');
    } else if (filtered) {
      list.innerHTML = emptyState(
        'search',
        'No products match these filters',
        'Try a different search, category or stock filter.',
        '<button type="button" class="btn btn-soft" data-action="clear-filters">Clear filters</button>'
      );
    } else {
      list.innerHTML = emptyState(
        'inventory',
        'Your larder is empty',
        'Scan a barcode with your camera, or add a product by hand to get started.',
        `<a class="btn btn-soft" href="#/scan">${icon('scan')} Scan a product</a><button type="button" class="btn btn-primary" data-action="add-product">${icon('plus')} Add manually</button>`
      );
    }
    return;
  }

  list.innerHTML = f.products.map(productCardMarkup).join('');
}

async function handleInventoryListClick(event) {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const action = trigger.dataset.action;

  if (action === 'add-product') {
    openAddProductDialog();
    return;
  }

  if (action === 'clear-filters') {
    clearInventoryFilters();
    return;
  }

  if (action === 'retry-products') {
    loadInventoryProducts({ skeleton: true });
    return;
  }

  if (action === 'open-product') {
    const product = state.inventory.products.find((item) => item.id === Number(trigger.dataset.productId));
    if (product) openProductDialog(product);
    return;
  }

  if (action === 'restore-product') {
    const id = Number(trigger.dataset.productId);
    setBusy(trigger, true, 'Restoring…');
    try {
      const data = await api(`/products/${id}`, { method: 'PATCH', body: { archived: false } });
      showToast(`Restored “${data.product.name}”.`);
      await Promise.all([loadInventoryProducts({ skeleton: false }), loadInventoryStats()]);
    } catch (err) {
      if (err.status === 401) return;
      setBusy(trigger, false);
      showToast(err.message, 'error');
    }
  }
}

function clearInventoryFilters() {
  const f = state.inventory;
  f.q = '';
  f.category = '';
  f.status = 'all';
  f.archived = false;
  const search = $('#inventory-search');
  if (search) search.value = '';
  const category = $('#inventory-category');
  if (category) category.value = '';
  updateInventoryFilterUI();
  loadInventoryProducts({ skeleton: false });
}

async function loadInventoryStats() {
  try {
    const data = await api('/stats');
    state.stats = data;
    if (state.route === 'inventory') renderStats($('#inventory-stats'), data);
  } catch (err) {
    if (err.status === 401) return;
    const el = $('#inventory-stats');
    if (el && state.route === 'inventory') el.innerHTML = '<p class="muted small">Overview unavailable right now.</p>';
  }
}

function openAddProductDialog() {
  openDialog(`<div class="dialog-card dialog-wide">
    <div class="dialog-head">
      <div><p class="eyebrow">Inventory</p><h2>Add a product</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>
    <form id="add-product-form" class="form-stack">
      <div class="form-grid">
        <label class="field span-2">Product name
          <input name="name" type="text" required maxlength="120" autocomplete="off" autofocus placeholder="e.g. Oat milk 1L">
        </label>
        <label class="field">Brand <span class="optional">(optional)</span>
          <input name="brand" type="text" maxlength="80" autocomplete="off">
        </label>
        <label class="field">Category
          <input name="category" type="text" list="dl-categories" value="Other" maxlength="40" autocomplete="off">
        </label>
        <label class="field">Unit
          <input name="unit" type="text" list="dl-units" value="pcs" maxlength="20" autocomplete="off">
        </label>
        <label class="field">Low-stock alert at
          <input name="reorderLevel" type="number" inputmode="numeric" min="0" max="99999" step="1" value="2">
        </label>
        <label class="field span-2">Barcode or QR value <span class="optional">(optional)</span>
          <input name="barcode" type="text" maxlength="512" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Leave blank if there isn't one">
        </label>
      </div>

      <fieldset class="movement-box">
        <legend>Starting stock</legend>
        <div class="movement-grid">
          <label class="field">Quantity on hand
            <div class="stepper">
              <button type="button" class="stepper-btn" data-qty-step="-1" aria-label="Decrease quantity">${icon('minus')}</button>
              <input name="initialQuantity" type="number" inputmode="numeric" min="0" max="99999" step="1" value="0">
              <button type="button" class="stepper-btn" data-qty-step="1" aria-label="Increase quantity">${icon('plus')}</button>
            </div>
          </label>
          <label class="field">Note <span class="optional">(optional)</span>
            <input name="note" type="text" maxlength="300" placeholder="e.g. Market stall">
          </label>
        </div>
        <p class="field-hint">Any starting stock is recorded as checked in by you.</p>
      </fieldset>

      <label class="field">Notes <span class="optional">(optional)</span>
        <textarea name="notes" rows="2" maxlength="300" placeholder="Anything worth remembering about this item"></textarea>
      </label>

      <p class="form-error" hidden role="alert"></p>
      <div class="dialog-actions">
        <button type="button" class="btn btn-soft" data-close-dialog>Cancel</button>
        <button type="submit" class="btn btn-primary">${icon('plus')} Add product</button>
      </div>
    </form>
  </div>`);

  const form = $('#add-product-form');
  const initialInput = form.elements.initialQuantity;
  wireQtyStepper(form, initialInput, { min: 0 });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name) {
      setFormError(form, 'Give the product a name first.');
      form.elements.name.focus();
      return;
    }
    const initialQuantity = safeInt(fd.get('initialQuantity'), { min: 0, max: 99999 });
    if (initialQuantity === null) {
      setFormError(form, 'Starting quantity must be a whole number of 0 or more.');
      return;
    }
    const reorderLevel = safeInt(fd.get('reorderLevel'), { min: 0, max: 99999, fallback: 2 });
    const button = form.querySelector('button[type="submit"]');
    setBusy(button, true, 'Adding product…');

    try {
      const data = await api('/products', {
        method: 'POST',
        body: {
          name,
          brand: String(fd.get('brand') || '').trim(),
          category: String(fd.get('category') || '').trim() || 'Other',
          unit: String(fd.get('unit') || '').trim() || 'pcs',
          reorderLevel,
          barcode: String(fd.get('barcode') || '').trim(),
          notes: String(fd.get('notes') || '').trim(),
          initialQuantity,
          note: String(fd.get('note') || '').trim()
        }
      });
      closeDialog();
      const f = state.inventory;
      f.q = '';
      f.category = '';
      f.status = 'all';
      f.archived = false;
      showToast(`Added “${data.product.name}” to inventory.`);
      if (state.route === 'inventory') {
        renderInventoryView();
      } else {
        loadInventoryStats();
      }
    } catch (err) {
      if (err.status === 401) return;
      setBusy(button, false);
      setFormError(
        form,
        err.code === 'DUPLICATE_BARCODE'
          ? 'A product with that barcode already exists. Scan it from the Scan tab to update its stock.'
          : err.message
      );
      if (err.code === 'DUPLICATE_BARCODE') form.elements.barcode.focus();
    }
  });
}

function openProductDialog(product) {
  const unit = product.unit;
  const statusLabel = product.status === 'out' ? 'Out of stock' : product.status === 'low' ? 'Low stock' : 'In stock';
  const statusClass = product.status === 'out' ? 'badge-out' : product.status === 'low' ? 'badge-low' : 'badge-ok';

  openDialog(`<div class="dialog-card dialog-wide">
    <div class="dialog-head">
      <div><p class="eyebrow">Manage product</p><h2>${esc(product.name)}</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>

    <div class="product-dialog-summary">
      <div class="product-thumb" aria-hidden="true">${esc(initials(product.name).slice(0, 1))}</div>
      <div class="product-dialog-meta">
        <span class="badge ${statusClass}">${statusLabel}</span>
        <span class="product-qty-text"><strong>${product.quantity}</strong> ${esc(unit)} on hand</span>
      </div>
      <code class="barcode">${product.barcode ? esc(product.barcode) : 'No barcode'}</code>
    </div>

    <section class="dialog-section">
      <div class="section-head">
        <h3>Update stock</h3>
        <span class="section-note">Recorded as ${esc(state.user.displayName)}</span>
      </div>
      <form id="product-stock-form" class="form-stack">
        <div class="segmented" role="group" aria-label="Stock action">
          <button type="button" class="seg-btn is-active" data-kind="in" aria-pressed="true">${icon('plus')} Check in</button>
          <button type="button" class="seg-btn" data-kind="out" aria-pressed="false" ${product.quantity === 0 ? 'disabled' : ''}>${icon('minus')} Check out</button>
        </div>
        <div class="movement-grid">
          <label class="field">Quantity
            <div class="stepper">
              <button type="button" class="stepper-btn" data-qty-step="-1" aria-label="Decrease quantity">${icon('minus')}</button>
              <input name="quantity" type="number" inputmode="numeric" min="1" max="99999" step="1" value="1" required>
              <button type="button" class="stepper-btn" data-qty-step="1" aria-label="Increase quantity">${icon('plus')}</button>
            </div>
            <span class="field-hint">${product.quantity} ${esc(unit)} currently on hand</span>
          </label>
          <label class="field">Note <span class="optional">(optional)</span>
            <input name="note" type="text" maxlength="300" placeholder="e.g. Fridge, weekly shop">
          </label>
        </div>
        <p class="form-error" hidden role="alert"></p>
        <div class="dialog-actions">
          <button type="submit" class="btn btn-primary" data-stock-submit>Check in 1 ${esc(unit)}</button>
        </div>
      </form>
    </section>

    <section class="dialog-section">
      <div class="section-head"><h3>Product details</h3></div>
      <form id="product-edit-form" class="form-stack">
        <div class="form-grid">
          <label class="field span-2">Name
            <input name="name" type="text" required maxlength="120" autocomplete="off" value="${esc(product.name)}">
          </label>
          <label class="field">Brand <span class="optional">(optional)</span>
            <input name="brand" type="text" maxlength="80" autocomplete="off" value="${esc(product.brand)}">
          </label>
          <label class="field">Category
            <input name="category" type="text" list="dl-categories" maxlength="40" autocomplete="off" value="${esc(product.category)}">
          </label>
          <label class="field">Unit
            <input name="unit" type="text" list="dl-units" maxlength="20" autocomplete="off" value="${esc(product.unit)}">
          </label>
          <label class="field">Low-stock alert at
            <input name="reorderLevel" type="number" inputmode="numeric" min="0" max="99999" step="1" value="${product.reorderLevel}">
          </label>
          <label class="field span-2">Barcode / QR value
            <input name="barcode" type="text" maxlength="512" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(product.barcode || '')}" placeholder="Leave blank if there isn't one">
          </label>
          <label class="field span-2">Notes
            <textarea name="notes" rows="2" maxlength="300" placeholder="Anything worth remembering about this item">${esc(product.notes)}</textarea>
          </label>
        </div>

        <p class="form-error" hidden role="alert"></p>
        <div class="dialog-actions dialog-actions-split">
          ${
            product.quantity === 0
              ? `<button type="button" class="btn btn-danger-soft" id="archive-product-btn">${icon('archive')} Archive</button>`
              : ''
          }
          <span class="spacer"></span>
          <button type="submit" class="btn btn-primary">Save details</button>
        </div>
      </form>
    </section>
  </div>`);

  const stockForm = $('#product-stock-form');
  const stockQty = stockForm.elements.quantity;
  const stockSubmit = stockForm.querySelector('[data-stock-submit]');
  let currentKind = 'in';

  const updateStockLabel = () => {
    const raw = Number.parseInt(stockQty.value, 10);
    const shown = Number.isFinite(raw) && raw > 0 ? raw : 1;
    stockSubmit.textContent = `${currentKind === 'in' ? 'Check in' : 'Check out'} ${shown} ${unit}`;
  };

  wireKindButtons(stockForm, 'in', (kind) => {
    currentKind = kind;
    updateStockLabel();
  });
  wireQtyStepper(stockForm, stockQty, { min: 1 });
  stockQty.addEventListener('input', updateStockLabel);
  updateStockLabel();

  stockForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(stockForm, '');
    const quantity = safeInt(stockQty.value, { min: 1, max: 99999 });
    if (quantity === null) {
      setFormError(stockForm, 'Enter a whole number of at least 1.');
      return;
    }
    if (currentKind === 'out' && quantity > product.quantity) {
      setFormError(stockForm, `Only ${product.quantity} ${unit} in stock.`);
      return;
    }
    const note = String(stockForm.elements.note.value || '').trim();
    setBusy(stockSubmit, true, currentKind === 'in' ? 'Checking in…' : 'Checking out…');

    try {
      const data = await api(`/products/${product.id}/stock`, {
        method: 'POST',
        body: { action: currentKind, quantity, note }
      });
      closeDialog();
      showToast(
        `${currentKind === 'in' ? 'Checked in' : 'Checked out'} ${quantity} ${unit} — now ${data.product.quantity} ${unit} in stock.`
      );
      if (state.route === 'inventory') {
        await Promise.all([loadInventoryProducts({ skeleton: false }), loadInventoryStats()]);
      }
    } catch (err) {
      if (err.status === 401) return;
      setBusy(stockSubmit, false);
      updateStockLabel();
      setFormError(stockForm, err.message);
    }
  });

  const editForm = $('#product-edit-form');
  editForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(editForm, '');
    const fd = new FormData(editForm);
    const name = String(fd.get('name') || '').trim();
    if (!name) {
      setFormError(editForm, 'Product name is required.');
      editForm.elements.name.focus();
      return;
    }
    const reorderLevel = safeInt(fd.get('reorderLevel'), { min: 0, max: 99999 });
    if (reorderLevel === null) {
      setFormError(editForm, 'Low-stock alert must be a whole number of 0 or more.');
      return;
    }
    const button = editForm.querySelector('button[type="submit"]');
    setBusy(button, true, 'Saving…');

    try {
      await api(`/products/${product.id}`, {
        method: 'PATCH',
        body: {
          name,
          brand: String(fd.get('brand') || '').trim(),
          category: String(fd.get('category') || '').trim() || 'Other',
          unit: String(fd.get('unit') || '').trim() || 'pcs',
          reorderLevel,
          barcode: String(fd.get('barcode') || '').trim(),
          notes: String(fd.get('notes') || '').trim()
        }
      });
      closeDialog();
      showToast('Product details saved.');
      if (state.route === 'inventory') {
        await Promise.all([loadInventoryProducts({ skeleton: false }), loadInventoryStats()]);
      }
    } catch (err) {
      if (err.status === 401) return;
      setBusy(button, false);
      setFormError(
        editForm,
        err.code === 'DUPLICATE_BARCODE' ? 'Another product already uses that barcode.' : err.message
      );
      if (err.code === 'DUPLICATE_BARCODE') editForm.elements.barcode.focus();
    }
  });

  const archiveButton = $('#archive-product-btn');
  if (archiveButton) {
    archiveButton.addEventListener('click', async () => {
      if (!window.confirm(`Archive “${product.name}”? You can restore it later from the Archived filter.`)) return;
      setBusy(archiveButton, true, 'Archiving…');
      try {
        await api(`/products/${product.id}`, { method: 'PATCH', body: { archived: true } });
        closeDialog();
        showToast(`Archived “${product.name}”.`);
        if (state.route === 'inventory') {
          await Promise.all([loadInventoryProducts({ skeleton: false }), loadInventoryStats()]);
        }
      } catch (err) {
        if (err.status === 401) return;
        setBusy(archiveButton, false);
        setFormError(editForm, err.message);
      }
    });
  }
}
