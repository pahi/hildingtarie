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

function productCodeList(product) {
  return [...(product.barcode ? [product.barcode] : []), ...(product.aliases || [])];
}

function productCardMarkup(product) {
  const action = product.archived
    ? `<button type="button" class="btn btn-soft btn-sm" data-action="restore-product" data-product-id="${product.id}">${icon('restore')}<span>Restore</span></button>`
    : `<button type="button" class="btn btn-soft btn-sm" data-action="open-product" data-product-id="${product.id}">${icon('edit')}<span>Manage</span></button>`;
  const codes = productCodeList(product);
  const codeMarkup = codes.length
    ? `<span class="code-caption">${codes.length > 1 ? 'Codes' : 'Code'}</span><code class="barcode">${esc(codes[0])}</code>${codes.length > 1 ? `<span class="badge badge-muted">+${codes.length - 1}</span>` : ''}`
    : '<span class="muted">No barcode</span>';
  return `<article class="product-card${product.archived ? ' is-archived' : ''}">
    <div class="product-main">
      <div class="product-thumb" aria-hidden="true">${esc(initials(product.name).slice(0, 1))}</div>
      <div class="product-info">
        <h3 class="product-name">${esc(product.name)}</h3>
        <p class="product-meta">${product.brand ? `${esc(product.brand)} · ` : ''}${esc(product.category)}</p>
        ${product.createdByName ? `<p class="product-audit-line">Added by ${esc(product.createdByName)}</p>` : ''}
        <p class="product-code">${codeMarkup}</p>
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
        <p class="lede">Everything in your shared inventory, with stock counts updated as people scan.</p>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-soft" id="btn-merge-products">${icon('merge')}<span>Merge products</span></button>
        <button type="button" class="btn btn-primary" id="btn-add-product">${icon('plus')}<span>Add product</span></button>
      </div>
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
  $('#btn-merge-products').addEventListener('click', () => openMergeProductsDialog());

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
        'Your inventory is empty',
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
          <input name="reorderLevel" type="number" inputmode="numeric" min="0" max="99999" step="1" value="1">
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
    const reorderLevel = safeInt(fd.get('reorderLevel'), { min: 0, max: 99999, fallback: 1 });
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
      <code class="barcode">${product.barcode ? esc(product.barcode) : (product.aliases && product.aliases.length ? `${product.aliases.length} linked code${product.aliases.length === 1 ? '' : 's'}` : 'No barcode')}</code>
      <p class="product-audit">Added by <strong>${esc(product.createdByName || 'Unknown')}</strong>${product.createdByUsername ? ` <span class="muted">@${esc(product.createdByUsername)}</span>` : ''}</p>
    </div>

    <section class="dialog-section">
      <div class="section-head">
        <h3>Barcodes counted as this product</h3>
        <span class="section-note" id="product-code-count"></span>
      </div>
      <div id="product-barcode-list" class="barcode-list"></div>
      <form id="add-alias-form" class="alias-form">
        <div class="input-row alias-add-row">
          <input id="alias-barcode-input" name="barcode" type="text" maxlength="512" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Add another barcode or QR value" aria-label="Add another barcode or QR value">
          <button type="submit" class="btn btn-soft btn-sm">${icon('plus')} Link code</button>
        </div>
        <p class="form-error" hidden role="alert"></p>
      </form>
      <div class="alias-actions">
        <span class="field-hint">Scanning any linked code updates the same stock count.</span>
        <button type="button" class="btn btn-soft btn-sm" id="btn-merge-into-product">${icon('merge')} Merge another product</button>
      </div>
    </section>

    <section class="dialog-section">
      <div class="section-head">
        <h3>Update stock</h3>
        <span class="section-note">Next change will be recorded by ${esc(state.user.displayName)} (you)</span>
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
          <label class="field span-2">Primary barcode / QR value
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

  const codeList = $('#product-barcode-list');
  const aliasForm = $('#add-alias-form');
  const refreshProductCodes = () => {
    const codes = productCodeList(product);
    const countEl = $('#product-code-count');
    if (countEl) countEl.textContent = codes.length ? `${codes.length} ${codes.length === 1 ? 'code' : 'codes'}` : '';
    if (!codeList) return;
    const rows = [];
    if (product.barcode) {
      rows.push(`<div class="barcode-row"><code class="barcode">${esc(product.barcode)}</code><span class="badge badge-muted">Primary</span></div>`);
    }
    (product.aliases || []).forEach((alias, index) => {
      rows.push(`<div class="barcode-row"><code class="barcode">${esc(alias)}</code><span class="badge badge-ok">Linked</span><button type="button" class="icon-btn" data-remove-alias="${index}" aria-label="Remove linked code">${icon('x')}</button></div>`);
    });
    codeList.innerHTML = rows.length
      ? rows.join('')
      : '<p class="muted small barcode-empty">No barcode linked yet. Add one below, or scan a code and choose “Link to existing”.</p>';
  };
  refreshProductCodes();

  if (codeList) {
    codeList.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-remove-alias]');
      if (!button) return;
      const index = Number(button.dataset.removeAlias);
      const barcode = (product.aliases || [])[index];
      if (!barcode) return;
      button.disabled = true;
      try {
        const data = await api(`/products/${product.id}/aliases`, {
          method: 'DELETE',
          body: { barcode }
        });
        product.aliases = data.product.aliases || [];
        refreshProductCodes();
        showToast('Linked code removed from this product.');
        if (state.route === 'inventory') loadInventoryProducts({ skeleton: false });
      } catch (err) {
        if (err.status === 401) return;
        button.disabled = false;
        showToast(err.message, 'error');
      }
    });
  }

  if (aliasForm) {
    aliasForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      setFormError(aliasForm, '');
      const input = aliasForm.elements.barcode;
      const barcode = String(input.value || '').trim();
      if (!barcode) {
        setFormError(aliasForm, 'Enter a barcode or QR value first.');
        input.focus();
        return;
      }
      const button = aliasForm.querySelector('button[type="submit"]');
      setBusy(button, true, 'Linking…');
      try {
        const data = await api(`/products/${product.id}/aliases`, {
          method: 'POST',
          body: { barcode }
        });
        product.aliases = data.product.aliases || [];
        input.value = '';
        setBusy(button, false);
        refreshProductCodes();
        showToast('Code linked. Scanning it now updates this product.');
        if (state.route === 'inventory') loadInventoryProducts({ skeleton: false });
      } catch (err) {
        if (err.status === 401) return;
        setBusy(button, false);
        setFormError(aliasForm, err.message);
        if (err.code === 'BARCODE_IN_USE' || err.code === 'ALIAS_EXISTS') input.select && input.select();
      }
    });
  }

  const mergeIntoButton = $('#btn-merge-into-product');
  if (mergeIntoButton) {
    mergeIntoButton.addEventListener('click', () => openMergeProductsDialog(product.id));
  }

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


function mergeCodeCount(product) {
  return (product.barcode ? 1 : 0) + (product.aliases ? product.aliases.length : 0);
}

async function openMergeProductsDialog(presetTargetId = null) {
  const trigger = presetTargetId === null ? $('#btn-merge-products') : $('#btn-merge-into-product');
  if (trigger) setBusy(trigger, true, 'Loading products…');
  try {
    const data = await api('/products');
    if (state.route !== 'inventory') return;
    const products = data.products;
    if (trigger) setBusy(trigger, false);
    if (products.length < 2) {
      showToast('There need to be at least two active products to merge.', 'error');
      return;
    }
    openMergeDialog(products, presetTargetId);
  } catch (err) {
    if (trigger) setBusy(trigger, false);
    if (err.status !== 401) showToast(err.message, 'error');
  }
}

function openMergeDialog(products, presetTargetId = null) {
  let targetId = products.some((product) => product.id === presetTargetId) ? presetTargetId : products[0].id;
  const selected = new Set();

  openDialog(`<div class="dialog-card dialog-wide">
    <div class="dialog-head">
      <div><p class="eyebrow">Count as one</p><h2>Merge products</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>
    <p class="lede">Choose the product to keep, then select two or more products to combine. Stock is added together, every barcode keeps working, and activity history is preserved.</p>
    <form id="merge-products-form" class="form-stack merge-form">
      <label class="field">Keep this product
        <select name="targetId" id="merge-target">
          ${products
            .map(
              (product) =>
                `<option value="${product.id}">${esc(product.name)} — ${product.quantity} ${esc(product.unit)} · ${mergeCodeCount(product)} ${mergeCodeCount(product) === 1 ? 'code' : 'codes'}</option>`
            )
            .join('')}
        </select>
      </label>

      <div class="merge-picker">
        <div class="section-head">
          <h3>Also count as this product</h3>
          <span class="section-note" id="merge-count"></span>
        </div>
        <div class="search-field merge-search">
          ${icon('search')}
          <input id="merge-search-input" type="search" placeholder="Filter products" aria-label="Filter products to merge" autocomplete="off" spellcheck="false">
        </div>
        <div id="merge-list" class="merge-list" role="group" aria-label="Products to merge"></div>
      </div>

      <div id="merge-summary" class="merge-summary" hidden></div>
      <p class="form-error" hidden role="alert"></p>
      <div class="dialog-actions">
        <button type="button" class="btn btn-soft" data-close-dialog>Cancel</button>
        <button type="submit" class="btn btn-primary" id="merge-submit-btn" disabled>Select products to merge</button>
      </div>
    </form>
  </div>`);

  const form = $('#merge-products-form');
  const targetSelect = $('#merge-target');
  const searchInput = $('#merge-search-input');
  const listEl = $('#merge-list');
  const summaryEl = $('#merge-summary');
  const submitBtn = $('#merge-submit-btn');
  const countEl = $('#merge-count');
  targetSelect.value = String(targetId);

  const selectedProducts = () => products.filter((product) => selected.has(product.id));
  const currentTarget = () => products.find((product) => product.id === Number(targetSelect.value)) || products[0];

  const updateSummary = () => {
    const target = currentTarget();
    const sources = selectedProducts();
    const unitsAdded = sources.reduce((sum, product) => sum + product.quantity, 0);
    const totalQuantity = target.quantity + unitsAdded;
    const totalCodes = mergeCodeCount(target) + sources.reduce((sum, product) => sum + mergeCodeCount(product), 0);
    if (countEl) countEl.textContent = `${sources.length} selected`;
    if (summaryEl) {
      summaryEl.hidden = sources.length === 0;
      summaryEl.innerHTML = sources.length
        ? `${icon('merge')}<span>Keep <strong>${esc(target.name)}</strong> (${target.quantity} ${esc(target.unit)}) and add ${sources.map((p) => `<strong>${esc(p.name)}</strong>`).join(', ')}. Result: <strong>${totalQuantity} ${esc(target.unit)}</strong> across ${totalCodes} ${totalCodes === 1 ? 'code' : 'codes'}.</span>`
        : '';
    }
    submitBtn.disabled = sources.length === 0;
    submitBtn.textContent = sources.length
      ? `Merge ${sources.length} ${sources.length === 1 ? 'product' : 'products'} into this one`
      : 'Select products to merge';
  };

  const renderMergeList = () => {
    const target = currentTarget();
    selected.delete(target.id);
    const query = String(searchInput.value || '').trim().toLowerCase();
    const others = products.filter((product) => {
      if (product.id === target.id) return false;
      if (!query) return true;
      const haystack = [product.name, product.brand, product.barcode, ...(product.aliases || [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
    if (!others.length) {
      listEl.innerHTML = `<p class="muted small merge-empty">${query ? 'No other products match that filter.' : 'There are no other active products to merge.'}</p>`;
      updateSummary();
      return;
    }
    listEl.innerHTML = others
      .map(
        (product) => `<label class="merge-item">
          <input type="checkbox" value="${product.id}" ${selected.has(product.id) ? 'checked' : ''}>
          <span class="product-thumb" aria-hidden="true">${esc(initials(product.name).slice(0, 1))}</span>
          <span class="merge-item-copy">
            <strong>${esc(product.name)}</strong>
            <span>${product.quantity} ${esc(product.unit)} · ${mergeCodeCount(product)} ${mergeCodeCount(product) === 1 ? 'code' : 'codes'}${product.brand ? ` · ${esc(product.brand)}` : ''}</span>
          </span>
        </label>`
      )
      .join('');
    updateSummary();
  };

  targetSelect.addEventListener('change', () => {
    targetId = Number(targetSelect.value);
    selected.delete(targetId);
    renderMergeList();
  });
  searchInput.addEventListener('input', renderMergeList);
  listEl.addEventListener('change', (event) => {
    if (!event.target.matches('input[type="checkbox"]')) return;
    const id = Number(event.target.value);
    if (event.target.checked) selected.add(id);
    else selected.delete(id);
    updateSummary();
  });

  renderMergeList();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const target = currentTarget();
    const sources = selectedProducts();
    if (!sources.length) {
      setFormError(form, 'Select at least one other product to merge.');
      return;
    }
    if (
      !window.confirm(
        `Merge ${sources.map((p) => `“${p.name}”`).join(', ')} into “${target.name}”? Their stock will be added together and their barcodes will keep working.`
      )
    ) {
      return;
    }
    setBusy(submitBtn, true, 'Merging…');
    try {
      const data = await api(`/products/${target.id}/merge`, {
        method: 'POST',
        body: { sourceIds: sources.map((product) => product.id) }
      });
      closeDialog();
      showToast(
        `Merged ${sources.length} ${sources.length === 1 ? 'product' : 'products'} into “${data.product.name}” — now ${data.product.quantity} ${data.product.unit} in stock.`
      );
      if (state.route === 'inventory') {
        await Promise.all([loadInventoryProducts({ skeleton: false }), loadInventoryStats()]);
      }
    } catch (err) {
      if (err.status === 401) return;
      setBusy(submitBtn, false);
      setFormError(form, err.message);
    }
  });
}
