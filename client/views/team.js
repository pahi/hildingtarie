import {
  $,
  state,
  esc,
  icon,
  initials,
  avatarTone,
  monthYearLabel,
  loadingMarkup,
  emptyState,
  showToast,
  api,
  openDialog,
  closeDialog,
  setFormError,
  setBusy
} from '../core.js';

const USERNAME_PATTERN = '[A-Za-z0-9][A-Za-z0-9_.\\-]{2,31}';

function memberRowMarkup(user, isAdmin) {
  const isSelf = user.id === state.user.id;
  const actions = [];
  if (isAdmin) {
    actions.push(
      `<button type="button" class="btn btn-soft btn-sm" data-team-action="reset-password" data-user-id="${user.id}">Reset password</button>`
    );
    if (!isSelf) {
      actions.push(
        `<button type="button" class="btn btn-soft btn-sm" data-team-action="toggle-role" data-user-id="${user.id}">${user.role === 'admin' ? 'Make member' : 'Make admin'}</button>`
      );
    }
  }
  return `<li class="member-row">
    <span class="avatar ${avatarTone(user.id)}" aria-hidden="true">${esc(initials(user.displayName))}</span>
    <div class="member-info">
      <div class="member-name">${esc(user.displayName)}${user.role === 'admin' ? '<span class="badge badge-admin">Admin</span>' : ''}${isSelf ? '<span class="badge badge-you">You</span>' : ''}</div>
      <div class="member-meta">@${esc(user.username)} · with Hildingtarie since ${esc(monthYearLabel(user.createdAt))}</div>
    </div>
    ${actions.length ? `<div class="member-actions">${actions.join('')}</div>` : ''}
  </li>`;
}

export function renderTeamView() {
  const view = $('#view');
  view.innerHTML = `
    <div class="page-head">
      <div>
        <h1>Team</h1>
        <p class="lede">Everyone here can scan and update stock. Each movement is recorded against the signed-in user.</p>
      </div>
    </div>

    <div class="team-layout">
      <div class="team-main">
        <section class="card team-card">
          <div class="card-head">
            <h2>People with access</h2>
            <span id="team-count" class="badge badge-muted"></span>
          </div>
          <div id="team-list">${loadingMarkup('Loading your team…')}</div>
        </section>

        <section class="card account-card">
          <div class="account-copy">
            <h2>This device</h2>
            <p id="account-text" class="lede small"></p>
          </div>
          <button type="button" class="btn btn-soft" data-action="logout">${icon('logout')}<span>Sign out</span></button>
        </section>
      </div>

      <aside class="team-side">
        <div id="admin-panel"></div>
      </aside>
    </div>`;

  updateAccountText();
  renderAdminPanel();

  $('#team-list').addEventListener('click', handleTeamListClick);
  loadUsers();
}

function updateAccountText() {
  const el = $('#account-text');
  if (!el || !state.user) return;
  el.innerHTML = `Signed in as <strong>${esc(state.user.displayName)}</strong> <span class="muted">(@${esc(state.user.username)})</span>`;
}

function renderAdminPanel() {
  const panel = $('#admin-panel');
  if (!panel) return;

  if (state.user.role !== 'admin') {
    panel.innerHTML = `<section class="card note-card">
      <div class="note-mark" aria-hidden="true">${icon('lock')}</div>
      <h2>Admin only</h2>
      <p class="lede small">Only admins can add people or reset passwords. You can still scan and manage every product.</p>
    </section>`;
    return;
  }

  panel.innerHTML = `<section class="card admin-card">
    <div class="card-head"><h2>Add a member</h2></div>
    <p class="lede small">Create an account for someone in your household. They can sign in straight away with this temporary password.</p>
    <form id="add-member-form" class="form-stack">
      <label class="field">Display name
        <input name="displayName" type="text" required maxlength="60" autocomplete="off">
      </label>
      <label class="field">Username
        <input name="username" type="text" required minlength="3" maxlength="32" pattern="${USERNAME_PATTERN}" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="e.g. sam">
      </label>
      <label class="field">Password <span class="optional">8+ characters</span>
        <input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password">
      </label>
      <label class="field">Role
        <select name="role">
          <option value="member">Member — scan &amp; manage stock</option>
          <option value="admin">Admin — also manage the team</option>
        </select>
      </label>
      <p class="form-error" hidden role="alert"></p>
      <button type="submit" class="btn btn-primary btn-block">${icon('plus')}<span>Add member</span></button>
    </form>
  </section>`;

  const form = $('#add-member-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const fd = new FormData(form);
    const displayName = String(fd.get('displayName') || '').trim();
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    const role = fd.get('role') === 'admin' ? 'admin' : 'member';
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
    const button = form.querySelector('button[type="submit"]');
    setBusy(button, true, 'Adding member…');
    try {
      const data = await api('/users', {
        method: 'POST',
        body: { displayName, username, password, role }
      });
      form.reset();
      setBusy(button, false);
      showToast(`${data.user.displayName} can now sign in as @${data.user.username}.`);
      await loadUsers();
    } catch (err) {
      if (err.status === 401) return;
      setBusy(button, false);
      setFormError(
        form,
        err.code === 'USERNAME_TAKEN' ? 'That username is already taken. Choose another.' : err.message
      );
      if (err.code === 'USERNAME_TAKEN') form.elements.username.focus();
    }
  });
}

async function loadUsers() {
  if (state.route !== 'team') return;
  const list = $('#team-list');
  try {
    const data = await api('/users');
    if (state.route !== 'team') return;
    state.users = data.users;
    renderTeamList();
  } catch (err) {
    if (err.status === 401 || state.route !== 'team') return;
    if (list) {
      list.innerHTML = emptyState(
        'alert',
        'Could not load your team',
        err.message,
        '<button type="button" class="btn btn-soft" data-action="retry-team">Try again</button>',
        'error'
      );
    }
  }
}

function renderTeamList() {
  const list = $('#team-list');
  if (!list) return;
  const users = state.users;
  const countEl = $('#team-count');
  if (countEl) countEl.textContent = `${users.length} ${users.length === 1 ? 'person' : 'people'}`;
  if (!users.length) {
    list.innerHTML = emptyState('team', 'No accounts yet', 'Add the first member from the form.');
    return;
  }
  const isAdmin = state.user.role === 'admin';
  list.innerHTML = `<ul class="member-list">${users.map((user) => memberRowMarkup(user, isAdmin)).join('')}</ul>`;
}

async function handleTeamListClick(event) {
  const retry = event.target.closest('[data-action="retry-team"]');
  if (retry) {
    const list = $('#team-list');
    if (list) list.innerHTML = loadingMarkup('Loading your team…');
    loadUsers();
    return;
  }

  const trigger = event.target.closest('[data-team-action]');
  if (!trigger) return;
  const action = trigger.dataset.teamAction;
  const id = Number(trigger.dataset.userId);
  const user = state.users.find((item) => item.id === id);
  if (!user) return;

  if (action === 'reset-password') {
    openResetPasswordDialog(user);
    return;
  }

  if (action === 'toggle-role') {
    const newRole = user.role === 'admin' ? 'member' : 'admin';
    if (newRole === 'member' && state.users.filter((item) => item.role === 'admin').length <= 1) {
      showToast('At least one admin must remain.', 'error');
      return;
    }
    setBusy(trigger, true, 'Updating…');
    try {
      await api(`/users/${id}`, { method: 'PATCH', body: { role: newRole } });
      showToast(`${user.displayName} is now ${newRole === 'admin' ? 'an admin' : 'a member'}.`);
      await loadUsers();
    } catch (err) {
      if (err.status === 401) return;
      setBusy(trigger, false);
      showToast(err.message, 'error');
    }
  }
}

function openResetPasswordDialog(user) {
  openDialog(`<div class="dialog-card dialog-small">
    <div class="dialog-head">
      <div><p class="eyebrow">Team</p><h2>Reset password</h2></div>
      <button type="button" class="icon-btn" data-close-dialog aria-label="Close">${icon('x')}</button>
    </div>
    <p class="lede">Set a new password for <strong>${esc(user.displayName)}</strong> <span class="muted">(@${esc(user.username)})</span>.</p>
    <form id="reset-password-form" class="form-stack">
      <label class="field">New password <span class="optional">8+ characters</span>
        <input name="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" autofocus>
      </label>
      <p class="field-hint">${user.id === state.user.id ? 'Your other signed-in sessions will be signed out.' : 'Their existing sessions will be signed out.'}</p>
      <p class="form-error" hidden role="alert"></p>
      <div class="dialog-actions">
        <button type="button" class="btn btn-soft" data-close-dialog>Cancel</button>
        <button type="submit" class="btn btn-primary">Update password</button>
      </div>
    </form>
  </div>`);

  const form = $('#reset-password-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const password = String(new FormData(form).get('password') || '');
    if (password.length < 8) {
      setFormError(form, 'Password must be at least 8 characters.');
      form.elements.password.focus();
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    setBusy(button, true, 'Updating…');
    try {
      await api(`/users/${user.id}`, { method: 'PATCH', body: { password } });
      closeDialog();
      showToast(
        user.id === state.user.id
          ? 'Your password has been updated. Other sessions were signed out.'
          : 'Password updated. Their existing sessions were signed out.'
      );
    } catch (err) {
      if (err.status === 401) return;
      setBusy(button, false);
      setFormError(form, err.message);
    }
  });
}
