(function () {
  'use strict';

  const API_BASE = '../api/v1';
  const $ = (id) => document.getElementById(id);

  const state = {
    user: null,
    csrfToken: null,
    users: [],
    packs: [],
    sessions: [],
    audit: []
  };

  function toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'ok' ? ' ok' : (kind === 'err' ? ' err' : ''));
    el.textContent = msg;
    $('toastStack').appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function api(route, opts) {
    const o = Object.assign({ method: 'GET', credentials: 'same-origin', headers: {} }, opts || {});
    if (o.body && typeof o.body !== 'string') {
      o.headers['Content-Type'] = 'application/json';
      o.body = JSON.stringify(o.body);
    }
    if (o.method !== 'GET' && state.csrfToken) {
      o.headers['X-CSRF-Token'] = state.csrfToken;
    }
    const resp = await fetch(API_BASE + route, o);
    const data = await resp.json().catch(() => ({ ok: false, error: 'Invalid server response.' }));
    if (!resp.ok || !data.ok) {
      throw new Error((data && data.error) || ('Request failed (' + resp.status + ')'));
    }
    return data;
  }

  function showAuthError(msg) {
    const el = $('authError');
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
    } else {
      el.style.display = 'block';
      el.textContent = msg;
    }
  }

  function showGate(mode, extra) {
    $('dashboardApp').style.display = 'none';
    $('authGate').style.display = 'flex';
    $('ownerSetupForm').style.display = mode === 'setup' ? 'flex' : 'none';
    $('ownerLoginForm').style.display = mode === 'login' ? 'flex' : 'none';
    $('notOwnerBox').style.display = mode === 'not-owner' ? 'block' : 'none';
    showAuthError('');

    if (mode === 'setup') {
      $('authTitle').textContent = 'Create Platform Owner Account';
      $('authSubtitle').textContent = 'First-time setup: the very first account created becomes the platform Owner with full administrative access.';
    } else if (mode === 'login') {
      $('authTitle').textContent = 'Bingo Studio Owner Admin';
      $('authSubtitle').textContent = 'Sign in with your Owner account to manage Studio users, quotas, and live sessions.';
    } else if (mode === 'not-owner') {
      $('authTitle').textContent = 'Owner Access Required';
      $('authSubtitle').textContent = '';
      $('notOwnerUser').textContent = extra || 'user';
    }
  }

  async function loadDashboardData() {
    const [ov, us, cp, se, au] = await Promise.all([
      api('/admin/overview'),
      api('/admin/users'),
      api('/catalog'),
      api('/admin/sessions'),
      api('/admin/audit?limit=100')
    ]);

    const o = ov.overview || {};
    $('statUsers').textContent = String(o.usersTotal || 0);
    $('statUsersSub').textContent = (o.usersActive || 0) + ' active · ' + (o.usersPro || 0) + ' Pro · ' + (o.usersSuspended || 0) + ' suspended';
    $('statLibraries').textContent = String(o.librariesTotal || 0);
    $('statPacks').textContent = String(o.catalogPacksTotal || 0);
    $('statPacksSub').textContent = (o.catalogPacksPublished || 0) + ' published';
    $('statSessions').textContent = String(o.activeSessionsTotal || 0);
    $('statTokensSub').textContent = (o.activeApiTokens || 0) + ' Android tokens active';

    state.users = us.users || [];
    state.packs = cp.packs || [];
    state.sessions = se.sessions || [];
    state.audit = au.audit || [];

    renderUsersTable();
    renderCatalogTable();
    renderSessionsTable();
    renderAuditTable();
  }

  function renderCatalogTable() {
    const tbody = $('catalogTableBody');
    if (state.packs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">No shared catalog packs yet. Click "Seed 3 Starter Packs" or build one in Studio → 📚 Catalogs.</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    state.packs.forEach((p) => {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><strong>' + esc(p.name) + '</strong><div class="muted" style="font-size:12px;">' + esc(p.description || '') + '</div></td>' +
        '<td><span class="pill ' + (p.isPublished ? 'pill-active' : 'pill-suspended') + '">' + (p.isPublished ? 'Published' : 'Draft') + '</span></td>' +
        '<td>' + p.itemCount + '</td>' +
        '<td>' + (p.importCount || 0) + '</td>' +
        '<td style="font-size:12px; color:var(--muted);">' + esc(p.updatedAt || '') + '</td>' +
        '<td><button class="btn btn-sm btn-danger btn-del-pack" type="button">Delete</button></td>';
      tr.querySelector('.btn-del-pack').addEventListener('click', async () => {
        if (!window.confirm('Delete Shared Catalog pack "' + p.name + '"? Existing user libraries imported from it will NOT be affected.')) return;
        try {
          await api('/catalog/delete', { method: 'POST', body: { packId: p.id } });
          toast('Deleted catalog pack ' + p.name, 'ok');
          await loadDashboardData();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
      tbody.appendChild(tr);
    });
  }

  function renderUsersTable() {
    const q = ($('userSearchInput').value || '').trim().toLowerCase();
    const list = state.users.filter((u) => {
      if (!q) return true;
      return u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
    });
    const tbody = $('usersTableBody');
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">No matching users.</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    list.forEach((u) => {
      const tr = document.createElement('tr');
      const isSelf = state.user && u.id === state.user.id;
      const isOwner = u.role === 'owner';
      const isPro = isOwner || u.plan === 'pro';

      tr.innerHTML =
        '<td><strong>' + esc(u.username) + '</strong><div class="muted" style="font-size:12px;">' + esc(u.email) + '</div></td>' +
        '<td><div style="display:flex; gap:6px; flex-wrap:wrap;">' +
          '<span class="pill ' + (isOwner ? 'pill-owner' : 'pill-user') + '">' + esc(u.role) + '</span>' +
          '<span class="pill ' + (isPro ? 'pill-pro' : 'pill-free') + '">' + (isPro ? '⭐ Pro' : 'Free') + '</span>' +
          '<span class="pill ' + (u.status === 'active' ? 'pill-active' : 'pill-suspended') + '">' + esc(u.status) + '</span>' +
        '</div></td>' +
        '<td>' + u.libraryCount + '</td>' +
        '<td><div class="row-actions">' +
          '<input class="quota-input" type="number" min="1" max="1000" value="' + u.maxLibraries + '" />' +
          '<button class="btn btn-sm btn-save-quota" type="button">Save</button>' +
        '</div></td>' +
        '<td>' + u.activeSessionCount + ' live · ' + u.activeTokenCount + ' Android</td>' +
        '<td style="font-size:12px; color:var(--muted);">' + esc(u.lastLoginAt || 'Never') + '</td>' +
        '<td><div class="row-actions actions-slot"></div></td>';

      const qInput = tr.querySelector('.quota-input');
      tr.querySelector('.btn-save-quota').addEventListener('click', async () => {
        try {
          await api('/admin/users/update', {
            method: 'POST',
            body: { userId: u.id, maxLibraries: parseInt(qInput.value, 10) }
          });
          toast('Updated library quota for ' + u.username, 'ok');
          await loadDashboardData();
        } catch (err) {
          toast(err.message, 'err');
        }
      });

      const slot = tr.querySelector('.actions-slot');
      if (!isOwner && !isSelf) {
        const btnPlan = document.createElement('button');
        btnPlan.type = 'button';
        btnPlan.className = 'btn btn-sm ' + (isPro ? '' : 'btn-primary');
        btnPlan.textContent = isPro ? 'Set Free' : 'Grant Pro';
        btnPlan.addEventListener('click', async () => {
          const nextPlan = isPro ? 'free' : 'pro';
          try {
            await api('/admin/users/update', { method: 'POST', body: { userId: u.id, plan: nextPlan } });
            toast((nextPlan === 'pro' ? 'Granted Lifetime Pro to ' : 'Switched to Free: ') + u.username, 'ok');
            await loadDashboardData();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
        slot.appendChild(btnPlan);

        const btnToggle = document.createElement('button');
        btnToggle.type = 'button';
        btnToggle.className = 'btn btn-sm ' + (u.status === 'active' ? 'btn-danger' : 'btn-success');
        btnToggle.textContent = u.status === 'active' ? 'Suspend' : 'Reactivate';
        btnToggle.addEventListener('click', async () => {
          const nextStatus = u.status === 'active' ? 'suspended' : 'active';
          if (nextStatus === 'suspended' && !window.confirm('Suspend ' + u.username + '? Their active web sessions and Android tokens will be revoked immediately.')) return;
          try {
            await api('/admin/users/update', { method: 'POST', body: { userId: u.id, status: nextStatus } });
            toast((nextStatus === 'suspended' ? 'Suspended ' : 'Reactivated ') + u.username, 'ok');
            await loadDashboardData();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
        slot.appendChild(btnToggle);

        const btnReset = document.createElement('button');
        btnReset.type = 'button';
        btnReset.className = 'btn btn-sm';
        btnReset.textContent = 'Reset PW';
        btnReset.addEventListener('click', () => {
          $('resetPwUserId').value = String(u.id);
          $('resetPwTargetName').textContent = u.username;
          $('resetPwValue').value = '';
          $('resetPwModal').style.display = 'flex';
          $('resetPwValue').focus();
        });
        slot.appendChild(btnReset);

        const btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn btn-sm btn-danger';
        btnDel.textContent = 'Delete';
        btnDel.addEventListener('click', async () => {
          if (!window.confirm('Permanently delete user "' + u.username + '" and ALL of their libraries and sessions? This cannot be undone.')) return;
          try {
            await api('/admin/users/delete', { method: 'POST', body: { userId: u.id } });
            toast('Deleted user ' + u.username, 'ok');
            await loadDashboardData();
          } catch (err) {
            toast(err.message, 'err');
          }
        });
        slot.appendChild(btnDel);
      } else {
        slot.innerHTML = '<span class="muted" style="font-size:12px;">Owner account</span>';
      }

      tbody.appendChild(tr);
    });
  }

  function renderSessionsTable() {
    const tbody = $('sessionsTableBody');
    if (state.sessions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">No active game sessions right now.</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    state.sessions.forEach((s) => {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><span class="code-pill">' + esc(s.code) + '</span></td>' +
        '<td>' + esc(s.hostUsername) + '</td>' +
        '<td>' + esc(s.libraryName) + '</td>' +
        '<td>' + (s.started ? (s.drawnCount + ' drawn') : 'Waiting to start') + '</td>' +
        '<td>' + s.mobileCards + ' phone · ' + s.paperCards + ' paper</td>' +
        '<td style="font-size:12px; color:var(--muted);">' + esc(s.updatedAt) + '</td>' +
        '<td><button class="btn btn-sm btn-danger btn-end-sess" type="button">Force End</button></td>';
      tr.querySelector('.btn-end-sess').addEventListener('click', async () => {
        if (!window.confirm('Force-end live session ' + s.code + ' (host: ' + s.hostUsername + ')?')) return;
        try {
          await api('/admin/sessions/end', { method: 'POST', body: { code: s.code } });
          toast('Ended session ' + s.code, 'ok');
          await loadDashboardData();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
      tbody.appendChild(tr);
    });
  }

  function renderAuditTable() {
    const tbody = $('auditTableBody');
    if (state.audit.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No audit events recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    state.audit.forEach((a) => {
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td style="font-size:12px; color:var(--muted);">' + esc(a.createdAt) + '</td>' +
        '<td>' + esc(a.adminUsername) + '</td>' +
        '<td><code>' + esc(a.action) + '</code></td>' +
        '<td>' + esc(a.targetUsername || '—') + '</td>' +
        '<td style="font-size:12px; color:var(--muted);"><code>' + esc(a.detail ? JSON.stringify(a.detail) : '—') + '</code></td>';
      tbody.appendChild(tr);
    });
  }

  async function enterDashboard() {
    $('authGate').style.display = 'none';
    $('dashboardApp').style.display = 'block';
    $('ownerBadge').textContent = '👑 ' + state.user.username;
    await loadDashboardData();
  }

  async function boot() {
    try {
      const me = await api('/auth/me');
      state.csrfToken = me.csrfToken || null;
      if (me.authenticated && me.user) {
        state.user = me.user;
        if (me.user.role === 'owner') {
          await enterDashboard();
        } else {
          showGate('not-owner', me.user.username);
        }
      } else if (me.needsOwnerSetup) {
        showGate('setup');
      } else {
        showGate('login');
      }
    } catch (err) {
      showGate('login');
      showAuthError(err.message);
    }
  }

  // Event bindings
  $('ownerSetupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    const pw = $('setupPassword').value;
    if (pw !== $('setupPasswordConfirm').value) {
      showAuthError('Passwords do not match.');
      return;
    }
    const btn = $('btnSetupSubmit');
    btn.disabled = true;
    try {
      const res = await api('/auth/register', {
        method: 'POST',
        body: {
          email: $('setupEmail').value.trim(),
          username: $('setupUsername').value.trim(),
          password: pw
        }
      });
      state.user = res.user;
      state.csrfToken = res.csrfToken || null;
      toast('Owner account created!', 'ok');
      await enterDashboard();
    } catch (err) {
      showAuthError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('ownerLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    const btn = $('btnLoginSubmit');
    btn.disabled = true;
    try {
      const res = await api('/auth/login', {
        method: 'POST',
        body: {
          login: $('loginIdentifier').value.trim(),
          password: $('loginPassword').value
        }
      });
      state.user = res.user;
      state.csrfToken = res.csrfToken || null;
      $('loginPassword').value = '';
      if (res.user.role !== 'owner') {
        showGate('not-owner', res.user.username);
        return;
      }
      await enterDashboard();
    } catch (err) {
      showAuthError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  async function doLogout() {
    try { await api('/auth/logout', { method: 'POST' }); } catch (e) {}
    state.user = null;
    await boot();
  }
  $('btnSignOut').addEventListener('click', doLogout);
  $('btnNotOwnerLogout').addEventListener('click', doLogout);

  $('btnRefreshAll').addEventListener('click', async () => {
    try {
      await loadDashboardData();
      toast('Refreshed dashboard', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnSeedStarters').addEventListener('click', async () => {
    const btn = $('btnSeedStarters');
    btn.disabled = true;
    try {
      const res = await api('/catalog/seed-starters', { method: 'POST', body: {} });
      const created = res.created || [];
      toast(created.length > 0 ? ('Seeded ' + created.length + ' starter pack(s)!') : 'All 3 starter packs already exist.', 'ok');
      await loadDashboardData();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('userSearchInput').addEventListener('input', renderUsersTable);

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab').forEach((b) => {
        const on = b.dataset.tab === target;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      document.querySelectorAll('.panel').forEach((p) => {
        p.classList.toggle('active', p.id === 'tab-' + target);
      });
    });
  });

  // Reset Password Modal
  const closeResetPw = () => { $('resetPwModal').style.display = 'none'; };
  $('btnCloseResetPw').addEventListener('click', closeResetPw);
  $('btnCancelResetPw').addEventListener('click', closeResetPw);
  $('resetPwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/admin/users/update', {
        method: 'POST',
        body: {
          userId: parseInt($('resetPwUserId').value, 10),
          resetPassword: $('resetPwValue').value
        }
      });
      closeResetPw();
      toast('Password reset & API tokens revoked.', 'ok');
      await loadDashboardData();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Change Owner Password Modal
  const closeChangePw = () => {
    $('changePwModal').style.display = 'none';
    $('curPw').value = '';
    $('newPw').value = '';
    $('confirmPw').value = '';
  };
  $('btnOpenChangePw').addEventListener('click', () => { $('changePwModal').style.display = 'flex'; $('curPw').focus(); });
  $('btnCloseChangePw').addEventListener('click', closeChangePw);
  $('btnCancelChangePw').addEventListener('click', closeChangePw);
  $('changePwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('newPw').value !== $('confirmPw').value) {
      toast('New passwords do not match.', 'err');
      return;
    }
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: $('curPw').value, newPassword: $('newPw').value }
      });
      closeChangePw();
      toast('Owner password updated!', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  boot();
})();
