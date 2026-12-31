import {
  $,
  $$,
  state,
  esc,
  icon,
  initials,
  statsMarkup,
  renderStats,
  showToast,
  api,
  openDialog,
  closeDialog,
  isDialogOpen,
  setFormError,
  setBusy,
  wireKindButtons,
  wireQtyStepper,
  safeInt
} from '../core.js';
import { BarcodeScanner, cameraErrorMessage } from '../scanner.js';

const scanner = new BarcodeScanner({
  onStateChange(next) {
    state.scanner = { ...state.scanner, ...next };
    syncScannerUI();
  },
  onResult(text) {
    if (state.route === 'scan') handleScannedCode(text);
  },
  onError(message) {
    if (state.route === 'scan') showScannerMessage(message);
  }
});

export function stopScanner() {
  scanner.stop();
}

export function renderScanView() {
  const view = $('#view');
  view.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Scan &amp; stock</h1>
        <p class="lede">Point your iPhone camera at a barcode or QR code to check groceries and household staples in and out.</p>
      </div>
    </div>

    <div class="scan-layout">
      <section class="card scanner-card" aria-label="Barcode and QR scanner">
        <div class="camera-stage" id="camera-stage">
          <video id="scanner-video" class="scanner-video" playsinline muted autoplay aria-label="Camera preview"></video>
          <div class="camera-placeholder" id="camera-placeholder">
            <div class="camera-icon-wrap">${icon('camera')}</div>
            <h3 id="camera-placeholder-title">Camera is off</h3>
            <p id="camera-placeholder-text">Tap Start camera and point it at a barcode or QR code.</p>
          </div>
          <div class="scan-frame" aria-hidden="true">
            <i class="corner corner-tl"></i>
            <i class="corner corner-tr"></i>
            <i class="corner corner-bl"></i>
            <i class="corner corner-br"></i>
            <span class="scan-line"></span>
          </div>
          <div class="camera-status">
            <span class="status-dot"></span>
            <span id="camera-status-text">Camera off</span>
          </div>
        </div>

        <div class="scanner-controls">
          <button type="button" class="btn btn-primary" id="btn-camera" aria-pressed="false">${icon('camera')}<span>Start camera</span></button>
          <button type="button" class="btn btn-soft" id="btn-flip" hidden>${icon('flip')}<span>Flip camera</span></button>
          <button type="button" class="btn btn-soft" id="btn-photo">${icon('photo')}<span>Scan from photo</span></button>
          <input type="file" id="scan-file" accept="image/*" hidden>
        </div>

        <div id="scanner-message" class="notice" role="alert" hidden></div>

        <div class="scanner-divider" aria-hidden="true"></div>

        <form class="manual-entry" id="manual-form">
          <label for="manual-code">Or enter a code by hand</label>
          <div class="input-row">
            <input id="manual-code" name="barcode" type="text" inputmode="text" maxlength="512" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Barcode or QR value">
            <button type="submit" class="btn btn-soft">Look up</button>
          </div>
        </form>
      </section>

      <aside class="scan-side">
        <section class="card snapshot-card">
          <div class="card-head"><h2>Today at a glance</h2></div>
          <div id="scan-stats">${statsMarkup(state.stats)}</div>
        </section>
        <section class="card tips-card">
          <div class="card-head"><h2>Scanning tips</h2></div>
          <ul class="tips-list">
            <li>Hold the barcode about 15–20 cm from the camera in good light.</li>
            <li>Retail barcodes and QR codes both work — give the camera a moment to focus.</li>
            <li>No beep? Try “Scan from photo” or type the code by hand.</li>
            <li>A new code is named once on its first check-in, then it's recognised every time.</li>
          </ul>
        </section>
      </aside>
    </div>`;

  $('#btn-camera').addEventListener('click', toggleCamera);
  $('#btn-flip').addEventListener('click', async () => {
    clearScannerMessage();
    try {
      await scanner.flip();
    } catch (err) {
      if (state.route === 'scan') showScannerMessage(cameraErrorMessage(err));
    }
  });
  $('#btn-photo').addEventListener('click', () => {
    const input = $('#scan-file');
    if (input) {
      input.value = '';
      input.click();
    }
  });
  $('#scan-file').addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) handlePhotoSelected(file);
  });
  $('#manual-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('#manual-code');
    const code = input.value.trim();
    if (!code) {
      showScannerMessage('Type or paste a barcode or QR value first.');
      input.focus();
      return;
    }
    clearScannerMessage();
    input.value = '';
    handleScannedCode(code);
  });

  syncScannerUI();
  loadScanStats();
}

function syncScannerUI() {
  const stage = $('#camera-stage');
  if (!stage) return;
  const scanning = Boolean(state.scanner.scanning);
  const starting = Boolean(state.scanner.starting);
  stage.classList.toggle('is-active', scanning);
  stage.classList.toggle('is-starting', starting);

  const button = $('#btn-camera');
  if (button) {
    button.disabled = starting;
    button.className = `btn ${scanning ? 'btn-soft' : 'btn-primary'}`;
    button.innerHTML = scanning
      ? `${icon('stop')}<span>Stop camera</span>`
      : starting
        ? '<span class="btn-spinner"></span><span>Opening camera…</span>'
        : `${icon('camera')}<span>Start camera</span>`;
    button.setAttribute('aria-pressed', String(scanning));
  }

  const flipButton = $('#btn-flip');
  if (flipButton) flipButton.hidden = !(scanning && state.scanner.canFlip);

  const title = $('#camera-placeholder-title');
  const text = $('#camera-placeholder-text');
  if (title && text && !scanning) {
    if (starting) {
      title.textContent = 'Opening camera…';
      text.textContent = 'Allow camera access if your browser asks.';
    } else {
      title.textContent = 'Camera is off';
      text.textContent = 'Tap Start camera and point it at a barcode or QR code.';
    }
  }

  const status = $('.camera-status', stage);
  if (status) status.classList.toggle('is-visible', scanning || starting);
  const statusText = $('#camera-status-text');
  if (statusText) statusText.textContent = scanning ? 'Scanning' : starting ? 'Opening camera' : 'Camera off';
}

function showScannerMessage(message, tone = 'error') {
  const el = $('#scanner-message');
  if (!el) return;
  el.hidden = false;
  el.className = `notice notice-${tone === 'error' ? 'error' : tone === 'success' ? 'success' : 'info'}`;
  el.innerHTML = `${icon(tone === 'error' ? 'alert' : tone === 'success' ? 'check' : 'camera')}<span>${esc(message)}</span>`;
  el.scrollIntoView({ block: 'nearest' });
}

function clearScannerMessage() {
  const el = $('#scanner-message');
  if (!el) return;
  el.hidden = true;
  el.innerHTML = '';
}

async function toggleCamera() {
  if (state.scanner.scanning || state.scanner.starting) {
    scanner.stop();
    return;
  }
  clearScannerMessage();
  await startCamera();
}

async function startCamera() {
  clearScannerMessage();
  const video = $('#scanner-video');
  if (!video) return false;
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showScannerMessage(
      'Camera scanning needs a secure HTTPS connection. Open Hildingtarie using its https:// address, or use “Scan from photo” or type the code below.'
    );
    return false;
  }
  try {
    await scanner.start(video);
    return true;
  } catch (err) {
    if (state.route === 'scan') showScannerMessage(cameraErrorMessage(err));
    return false;
  }
}

let photoBusy = false;

async function handlePhotoSelected(file) {
  if (photoBusy) return;
  photoBusy = true;
  if (state.scanner.scanning || state.scanner.starting) scanner.stop();
  clearScannerMessage();

  const fileInput = $('#scan-file');
  const photoButton = $('#btn-photo');
  const original = photoButton ? photoButton.innerHTML : '';
  if (photoButton) {
    photoButton.disabled = true;
    photoButton.innerHTML = '<span class="btn-spinner"></span><span>Reading photo…</span>';
  }

  try {
    const code = await scanner.decodeFile(file);
    if (fileInput) fileInput.value = '';
    if (photoButton) {
      photoButton.disabled = false;
      photoButton.innerHTML = original;
    }
    await handleScannedCode(code);
  } catch (err) {
    const noCode = Boolean(err && err.name === 'PhotoNoCodeError');
    if (noCode) {
      showScannerMessage(
        'No barcode or QR code was found in that photo. Try a sharper photo with the code filling more of the frame.'
      );
    } else {
      showScannerMessage(
        err && err.message ? `Couldn't read that photo: ${err.message}` : 'Could not read that photo. Try another image.'
      );
    }
  } finally {
    photoBusy = false;
    if (photoButton && photoButton.isConnected) {
      photoButton.disabled = false;
      photoButton.innerHTML = original;
    }
    if (fileInput && fileInput.isConnected) fileInput.value = '';
  }
}

async function loadScanStats() {
  try {
    const data = await api('/stats');
    state.stats = data;
    if (state.route === 'scan') renderStats($('#scan-stats'), data);
  } catch (err) {
    if (err.status === 401) return;
    const el = $('#scan-stats');
    if (el && state.route === 'scan') el.innerHTML = '<p class="muted small">Stats unavailable right now.</p>';
  }
}

async function handleScannedCode(raw) {
  const code = String(raw || '').trim();
  if (!code) return;
  if (state.scanner.scanning || state.scanner.starting) scanner.stop();

  const token = openDialog(`<div class="dialog-card dialog-small">
    <div class="dialog-loading">
      <span class="spinner"></span>
      <h2>Looking up code…</h2>
      <code class="dialog-code">${esc(code)}</code>
    </div>
  </div>`);

  try {
    const data = await api(`/products/lookup?barcode=${encodeURIComponent(code)}`);
    if (dialogStale(token)) return;
    openScanActionDialog(data.product, code);
  } catch (err) {
    if (err.status === 401) return;
    if (dialogStale(token)) return;
    if (err.code === 'NOT_FOUND') {
      openScanCreateDialog(code);
    } else {
      openScanErrorDialog(code, err.message);
    }
  }
}

// Ignore late responses after the dialog was closed or replaced.
function dialogStale(token) {
  return token !== state.dialogToken || !isDialogOpen();
}

function openScanErrorDialog(code, message) {
  openDialog(`<div class="dialog-card">
    <div class="dialog-head">
      <div><p class="eyebrow">Scan</p><h2>Couldn't look that up</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>
    <div class="code-panel"><span class="code-caption">Scanned code</span><code>${esc(code)}</code></div>
    <div class="notice notice-error">${icon('alert')}<span>${esc(message)}</span></div>
    <div class="dialog-actions">
      <button type="button" class="btn btn-soft" data-close-dialog>Close</button>
      <button type="button" class="btn btn-primary" id="scan-retry-btn" autofocus>Try again</button>
    </div>
  </div>`);
  const retry = $('#scan-retry-btn');
  if (retry) {
    retry.addEventListener('click', () => {
      closeDialog();
      handleScannedCode(code);
    });
  }
}

function openScanCreateDialog(code) {
  const dialogToken = openDialog(`<div class="dialog-card dialog-wide">
    <div class="dialog-head">
      <div><p class="eyebrow">New code</p><h2 id="scan-create-title">Name this product</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>
    <div class="code-panel"><span class="code-caption">Scanned code</span><code>${esc(code)}</code></div>

    <div class="segmented scan-mode-toggle" role="group" aria-label="What to do with this code">
      <button type="button" class="seg-btn is-active" data-create-mode="new" aria-pressed="true">New product</button>
      <button type="button" class="seg-btn" data-create-mode="link" aria-pressed="false">${icon('merge')} Link to existing</button>
    </div>

    <form id="scan-create-form" class="form-stack">
      <fieldset id="scan-create-new-fields" class="mode-fields">
        <div class="form-grid">
          <label class="field span-2">Product name
            <input name="name" type="text" required maxlength="120" autocomplete="off" autofocus placeholder="e.g. Whole milk 1L">
          </label>
          <label class="field">Brand <span class="optional">(optional)</span>
            <input name="brand" type="text" maxlength="80" autocomplete="off" placeholder="e.g. Dairy Co">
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
        </div>

        <fieldset class="movement-box">
          <legend>First check-in</legend>
          <div class="movement-grid">
            <label class="field">Quantity
              <div class="stepper">
                <button type="button" class="stepper-btn" data-qty-step="-1" aria-label="Decrease quantity">${icon('minus')}</button>
                <input name="quantity" type="number" inputmode="numeric" min="1" max="99999" step="1" value="1" required>
                <button type="button" class="stepper-btn" data-qty-step="1" aria-label="Increase quantity">${icon('plus')}</button>
              </div>
            </label>
            <label class="field">Note <span class="optional">(optional)</span>
              <input name="note" type="text" maxlength="300" placeholder="e.g. Fridge, weekly shop">
            </label>
          </div>
          <p class="field-hint">New items start with a check-in. You can check them out later from Scan or Inventory.</p>
        </fieldset>
      </fieldset>

      <fieldset id="scan-link-fields" class="mode-fields" hidden disabled>
        <label class="field">Use existing product
          <select name="linkProductId" id="scan-link-product">
            <option value="">Loading products…</option>
          </select>
        </label>
        <p class="field-hint" id="scan-link-hint">Choose the product this code belongs to.</p>

        <fieldset class="movement-box">
          <legend>Stock update</legend>
          <div class="movement-grid">
            <div class="field">Stock action
              <div class="segmented" role="group" aria-label="Stock action">
                <button type="button" class="seg-btn is-active" data-kind="in" aria-pressed="true">${icon('plus')} Check in</button>
                <button type="button" class="seg-btn" data-kind="out" aria-pressed="false">${icon('minus')} Check out</button>
              </div>
            </div>
            <label class="field">Quantity
              <div class="stepper">
                <button type="button" class="stepper-btn" data-qty-step="-1" aria-label="Decrease quantity">${icon('minus')}</button>
                <input name="linkQuantity" type="number" inputmode="numeric" min="1" max="99999" step="1" value="1" required>
                <button type="button" class="stepper-btn" data-qty-step="1" aria-label="Increase quantity">${icon('plus')}</button>
              </div>
            </label>
          </div>
          <label class="field">Note <span class="optional">(optional)</span>
            <input name="linkNote" type="text" maxlength="300" placeholder="e.g. New pack size">
          </label>
          <p class="field-hint">This code will be linked to the chosen product. Scanning it later updates the same stock count.</p>
        </fieldset>
      </fieldset>

      <p class="form-error" hidden role="alert"></p>
      <div class="dialog-actions">
        <button type="button" class="btn btn-soft" data-close-dialog>Cancel</button>
        <button type="submit" class="btn btn-primary" id="scan-create-submit">${icon('plus')} Check in product</button>
      </div>
    </form>
  </div>`);

  const form = $('#scan-create-form');
  const title = $('#scan-create-title');
  const newFields = $('#scan-create-new-fields');
  const linkFields = $('#scan-link-fields');
  const modeButtons = $$('[data-create-mode]', $('#app-dialog'));
  const linkSelect = $('#scan-link-product');
  const linkHint = $('#scan-link-hint');
  const linkQtyInput = $('#scan-link-fields').querySelector('input[name="linkQuantity"]');
  const newQtyInput = form.querySelector('input[name="quantity"]');
  const submitBtn = $('#scan-create-submit');
  let mode = 'new';
  let linkProducts = [];
  let linkLoaded = false;
  let linkLoading = false;
  let linkKind = 'in';

  const currentLinkProduct = () => linkProducts.find((product) => product.id === Number(linkSelect.value)) || null;

  const updateSubmitLabel = () => {
    if (!submitBtn) return;
    if (mode === 'new') {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `${icon('plus')}<span>Check in product</span>`;
      return;
    }
    const product = currentLinkProduct();
    if (!product) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `${icon('merge')}<span>Link to product</span>`;
      return;
    }
    const rawQty = Number.parseInt(linkQtyInput.value, 10);
    const shownQty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
    submitBtn.disabled = false;
    submitBtn.innerHTML = `${icon('merge')}<span>${linkKind === 'in' ? 'Link &amp; check in' : 'Link &amp; check out'} ${shownQty} ${esc(product.unit)}</span>`;
  };

  const updateLinkProductInfo = () => {
    const product = currentLinkProduct();
    if (linkHint) {
      if (product) {
        const codes = (product.barcode ? 1 : 0) + (product.aliases ? product.aliases.length : 0);
        linkHint.textContent = `${product.quantity} ${product.unit} currently in stock · ${codes} ${codes === 1 ? 'code' : 'codes'} already linked.${product.quantity === 0 ? ' Check in first — nothing to check out.' : ''}`;
      } else {
        linkHint.textContent = 'Choose the product this code belongs to.';
      }
    }
    updateSubmitLabel();
  };

  const loadLinkProducts = async () => {
    if (linkLoaded || linkLoading) return;
    linkLoading = true;
    linkSelect.disabled = true;
    linkSelect.innerHTML = '<option value="">Loading products…</option>';
    try {
      const data = await api('/products');
      if (dialogToken !== state.dialogToken || !isDialogOpen()) return;
      linkProducts = data.products.filter((product) => !product.archived);
      linkLoaded = true;
      linkLoading = false;
      if (!linkProducts.length) {
        linkSelect.innerHTML = '<option value="">No active products yet</option>';
        linkSelect.disabled = true;
        if (mode === 'link') setFormError(form, 'No active products yet. Choose “New product” to create the first one.');
      } else {
        linkSelect.disabled = false;
        linkSelect.innerHTML = linkProducts
          .map(
            (product) =>
              `<option value="${product.id}">${esc(product.name)} — ${product.quantity} ${esc(product.unit)}${product.brand ? ` · ${esc(product.brand)}` : ''}</option>`
          )
          .join('');
      }
      updateLinkProductInfo();
    } catch (err) {
      if (err.status === 401) return;
      linkLoading = false;
      linkLoaded = false;
      linkSelect.innerHTML = '<option value="">Could not load products</option>';
      linkSelect.disabled = true;
      if (dialogToken === state.dialogToken && isDialogOpen() && mode === 'link') {
        setFormError(form, err.message);
      }
      updateSubmitLabel();
    }
  };

  const setMode = (nextMode) => {
    mode = nextMode;
    modeButtons.forEach((button) => {
      const active = button.dataset.createMode === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    newFields.hidden = mode !== 'new';
    newFields.disabled = mode !== 'new';
    linkFields.hidden = mode !== 'link';
    linkFields.disabled = mode !== 'link';
    if (title) title.textContent = mode === 'new' ? 'Name this product' : 'Link this code to a product';
    setFormError(form, '');
    if (mode === 'link') loadLinkProducts();
    updateSubmitLabel();
  };

  modeButtons.forEach((button) => {
    button.addEventListener('click', () => setMode(button.dataset.createMode));
  });

  wireKindButtons(linkFields, 'in', (kind) => {
    linkKind = kind;
    updateSubmitLabel();
  });
  wireQtyStepper(linkFields, linkQtyInput, { min: 1 });
  wireQtyStepper(newFields, newQtyInput, { min: 1 });
  linkQtyInput.addEventListener('input', updateSubmitLabel);
  linkSelect.addEventListener('change', updateLinkProductInfo);
  newQtyInput.addEventListener('input', updateSubmitLabel);
  updateSubmitLabel();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');

    if (mode === 'link') {
      const product = currentLinkProduct();
      if (!product) {
        setFormError(form, 'Choose an existing product to link this code to.');
        return;
      }
      const quantity = safeInt(linkQtyInput.value, { min: 1, max: 99999 });
      if (quantity === null) {
        setFormError(form, 'Quantity must be a whole number of at least 1.');
        return;
      }
      if (linkKind === 'out' && quantity > product.quantity) {
        setFormError(form, `Only ${product.quantity} ${product.unit} in stock.`);
        return;
      }
      const note = String(form.elements.linkNote.value || '').trim();
      setBusy(submitBtn, true, linkKind === 'in' ? 'Linking & checking in…' : 'Linking & checking out…');
      try {
        const data = await api('/scan', {
          method: 'POST',
          body: {
            barcode: code,
            action: linkKind,
            quantity,
            note,
            linkProductId: product.id
          }
        });
        showScanSuccess({ product: data.product, kind: linkKind, quantity, created: false, linked: true });
        loadScanStats();
      } catch (err) {
        if (err.status === 401) return;
        setBusy(submitBtn, false);
        updateSubmitLabel();
        setFormError(form, err.message);
      }
      return;
    }

    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name) {
      setFormError(form, 'Give this product a name first.');
      form.elements.name.focus();
      return;
    }
    const quantity = safeInt(fd.get('quantity'), { min: 1, max: 99999 });
    if (quantity === null) {
      setFormError(form, 'Quantity must be a whole number of at least 1.');
      return;
    }
    const reorderLevel = safeInt(fd.get('reorderLevel'), { min: 0, max: 99999, fallback: 1 });
    setBusy(submitBtn, true, 'Checking in…');

    try {
      const data = await api('/scan', {
        method: 'POST',
        body: {
          barcode: code,
          action: 'in',
          quantity,
          name,
          brand: String(fd.get('brand') || '').trim(),
          category: String(fd.get('category') || '').trim() || 'Other',
          unit: String(fd.get('unit') || '').trim() || 'pcs',
          reorderLevel,
          note: String(fd.get('note') || '').trim()
        }
      });
      showScanSuccess({ product: data.product, kind: 'in', quantity, created: true, linked: false });
      loadScanStats();
    } catch (err) {
      if (err.status === 401) return;
      setBusy(submitBtn, false);
      setFormError(
        form,
        err.code === 'DUPLICATE_BARCODE'
          ? 'That code is already linked to another product. Close this dialog and scan it again to update its stock.'
          : err.message
      );
      if (err.code === 'DUPLICATE_BARCODE' && form.elements.name) form.elements.name.focus();
    }
  });
}

function openScanActionDialog(product, scannedCode = product.barcode) {
  if (product.archived) {
    openArchivedScanDialog(product, scannedCode);
    return;
  }

  const unit = product.unit;
  const brandLine = product.brand ? `${esc(product.brand)} · ` : '';

  openDialog(`<div class="dialog-card dialog-wide">
    <div class="dialog-head">
      <div><p class="eyebrow">${esc(product.category)}</p><h2>${esc(product.name)}</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>

    <div class="scan-product-row">
      <div class="product-thumb" aria-hidden="true">${esc(initials(product.name).slice(0, 1))}</div>
      <div class="scan-product-info">
        <p class="product-meta">${brandLine}${esc(product.category)}</p>
        <code class="barcode">${esc(scannedCode || product.barcode || 'No barcode')}</code>
      </div>
      <div class="scan-stock">
        <span>In stock</span>
        <strong>${product.quantity} <small>${esc(unit)}</small></strong>
      </div>
    </div>

    <form id="scan-action-form" class="form-stack">
      <fieldset class="movement-box">
        <legend>What are you doing?</legend>
        <div class="movement-grid">
          <div class="field">Stock action
            <div class="segmented" role="group" aria-label="Stock action">
              <button type="button" class="seg-btn is-active" data-kind="in" aria-pressed="true">${icon('plus')} Check in</button>
              <button type="button" class="seg-btn" data-kind="out" aria-pressed="false" ${product.quantity === 0 ? 'disabled' : ''}>${icon('minus')} Check out</button>
            </div>
            <span class="field-hint">${product.quantity === 0 ? 'Nothing in stock yet — check in first.' : `${product.quantity} ${esc(unit)} currently on hand`}</span>
          </div>
          <label class="field">Quantity
            <div class="stepper">
              <button type="button" class="stepper-btn" data-qty-step="-1" aria-label="Decrease quantity">${icon('minus')}</button>
              <input name="quantity" type="number" inputmode="numeric" min="1" max="99999" step="1" value="1" required>
              <button type="button" class="stepper-btn" data-qty-step="1" aria-label="Increase quantity">${icon('plus')}</button>
            </div>
          </label>
        </div>
        <label class="field">Note <span class="optional">(optional)</span>
          <input name="note" type="text" maxlength="300" placeholder="e.g. Fridge, weekly shop">
        </label>
      </fieldset>

      <p class="form-error" hidden role="alert"></p>
      <div class="dialog-actions">
        <button type="button" class="btn btn-soft" data-close-dialog>Cancel</button>
        <button type="submit" class="btn btn-primary" id="scan-action-submit">Check in 1 ${esc(unit)}</button>
      </div>
    </form>
  </div>`);

  const form = $('#scan-action-form');
  const qtyInput = form.elements.quantity;
  const submit = $('#scan-action-submit');
  let currentKind = 'in';

  const updateLabel = () => {
    const raw = Number.parseInt(qtyInput.value, 10);
    const shown = Number.isFinite(raw) && raw > 0 ? raw : 1;
    submit.textContent = `${currentKind === 'in' ? 'Check in' : 'Check out'} ${shown} ${unit}`;
  };

  wireKindButtons(form, 'in', (kind) => {
    currentKind = kind;
    updateLabel();
  });
  wireQtyStepper(form, qtyInput, { min: 1 });
  qtyInput.addEventListener('input', updateLabel);
  updateLabel();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const quantity = safeInt(qtyInput.value, { min: 1, max: 99999 });
    if (quantity === null) {
      setFormError(form, 'Enter a whole number of at least 1.');
      return;
    }
    if (currentKind === 'out' && quantity > product.quantity) {
      setFormError(form, `Only ${product.quantity} ${unit} in stock.`);
      return;
    }
    const note = String(form.elements.note.value || '').trim();
    setBusy(submit, true, currentKind === 'in' ? 'Checking in…' : 'Checking out…');

    try {
      const data = await api('/scan', {
        method: 'POST',
        body: {
          barcode: scannedCode || product.barcode,
          action: currentKind,
          quantity,
          note
        }
      });
      showScanSuccess({ product: data.product, kind: currentKind, quantity, created: false });
      loadScanStats();
    } catch (err) {
      if (err.status === 401) return;
      setBusy(submit, false);
      updateLabel();
      setFormError(form, err.message);
      if (err.code === 'INSUFFICIENT_STOCK') {
        qtyInput.focus();
        qtyInput.select && qtyInput.select();
      }
    }
  });
}

function openArchivedScanDialog(product, scannedCode = product.barcode) {
  openDialog(`<div class="dialog-card">
    <div class="dialog-head">
      <div><p class="eyebrow">Archived product</p><h2>${esc(product.name)}</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>
    <div class="code-panel"><span class="code-caption">Barcode / QR</span><code>${esc(scannedCode || product.barcode || 'No barcode')}</code></div>
    <div class="notice notice-warning">${icon('archive')}<span>This product is archived, so its stock is locked. Restore it to check things in or out again.</span></div>
    <div class="dialog-actions">
      <button type="button" class="btn btn-soft" data-close-dialog>Close</button>
      <button type="button" class="btn btn-primary" id="restore-scan-product">${icon('restore')} Restore &amp; continue</button>
    </div>
  </div>`);

  const button = $('#restore-scan-product');
  if (button) {
    button.addEventListener('click', async () => {
      setBusy(button, true, 'Restoring…');
      try {
        const data = await api(`/products/${product.id}`, { method: 'PATCH', body: { archived: false } });
        loadScanStats();
        showToast(`Restored “${data.product.name}”.`);
        openScanActionDialog(data.product, scannedCode);
      } catch (err) {
        if (err.status === 401) return;
        setBusy(button, false);
        showToast(err.message, 'error');
      }
    });
  }
}

function showScanSuccess({ product, kind, quantity, created, linked = false }) {
  const label = kind === 'out'
    ? linked
      ? 'Linked & checked out'
      : 'Checked out'
    : linked
      ? 'Linked & checked in'
      : created
        ? 'Product added'
        : 'Checked in';
  const signed = kind === 'in' ? `+${quantity}` : `−${quantity}`;
  const unit = product.unit;

  openDialog(`<div class="dialog-card dialog-success">
    <div class="success-mark" aria-hidden="true">${icon('check')}</div>
    <p class="eyebrow">${esc(label)}</p>
    <h2>${esc(product.name)}</h2>
    <div class="success-summary">
      <span class="success-delta ${kind === 'in' ? 'is-in' : 'is-out'}">${esc(signed)} ${esc(unit)}</span>
      <span>Now <strong>${product.quantity} ${esc(unit)}</strong> in stock</span>
    </div>
    <div class="dialog-actions">
      <button type="button" class="btn btn-soft" data-close-dialog>Done</button>
      <button type="button" class="btn btn-primary" id="scan-next-btn" autofocus>${icon('camera')} Scan next</button>
    </div>
  </div>`);

  const next = $('#scan-next-btn');
  if (next) {
    next.addEventListener('click', async () => {
      closeDialog();
      if (state.route === 'scan') await startCamera();
    });
  }
}
