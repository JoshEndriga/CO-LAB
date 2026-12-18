(() => {
  const TOKEN_KEY = 'colab_token_v1';
  const THEME_KEY = 'colab_theme_v1';
  const DEFAULT_THEME = { bg: '#080b11', border: '#232d42' };

  function shiftHex(hex, amount) {
    const clean = (hex || '').replace('#', '');
    if (clean.length !== 6) return hex;
    const clamp = (n) => Math.max(0, Math.min(255, n));
    const r = clamp(parseInt(clean.slice(0, 2), 16) + amount);
    const g = clamp(parseInt(clean.slice(2, 4), 16) + amount);
    const b = clamp(parseInt(clean.slice(4, 6), 16) + amount);
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }

  function loadSavedTheme() {
    try {
      const parsed = JSON.parse(localStorage.getItem(THEME_KEY) || '{}');
      return {
        bg: /^#[0-9a-fA-F]{6}$/.test(parsed.bg || '') ? parsed.bg : DEFAULT_THEME.bg,
        border: /^#[0-9a-fA-F]{6}$/.test(parsed.border || '') ? parsed.border : DEFAULT_THEME.border,
      };
    } catch {
      return { ...DEFAULT_THEME };
    }
  }

  function applyTheme(theme) {
    const root = document.documentElement.style;
    root.setProperty('--bg', theme.bg);
    root.setProperty('--surface', shiftHex(theme.bg, 8));
    root.setProperty('--card', shiftHex(theme.bg, 15));
    root.setProperty('--card-hover', shiftHex(theme.bg, 22));
    root.setProperty('--border', theme.border);
    localStorage.setItem(THEME_KEY, JSON.stringify(theme));
  }

  applyTheme(loadSavedTheme());
  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    user: null,
    users: [],
    projects: [],
    tags: [],
    notes: [],
    rooms: [],
    activeView: 'projects',
    projectFilter: 'all',
    projectSearch: '',
    noteFilter: 'all',
    noteSearch: '',
    activeRoomId: null,
    messages: [],
    chatPollTimer: null,
  };

  const $ = (id) => document.getElementById(id);

  function esc(str = '') {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 2000);
  }

  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(path, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function compressImageToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file'));
        img.onload = () => {
          const maxDim = 1600;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const scale = maxDim / Math.max(width, height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
          const base64 = dataUrl.split(',')[1] || '';
          resolve({ dataBase64: base64, contentType: 'image/jpeg' });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function uploadImageFile(file, scope) {
    const compressed = await compressImageToBase64(file);
    return api('/api/upload', {
      method: 'POST',
      body: JSON.stringify({ ...compressed, scope }),
    });
  }

  function openImageLightbox(url, dapicCode = null) {
    openModal(
      dapicCode ? `DaPic #${dapicCode}` : 'Image',
      `<div style="text-align:center">
        <img src="${esc(url)}" style="max-width:100%;max-height:70vh;border-radius:10px;border:1px solid var(--border)" />
        <div class="modal-actions" style="justify-content:space-between;margin-top:12px">
          ${dapicCode ? `<button type="button" class="btn btn-ghost btn-sm mono" id="copyCodeLight">Copy Code: ${esc(dapicCode)}</button>` : '<span></span>'}
          <a href="${esc(url)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm" style="text-decoration:none">Open Full</a>
        </div>
      </div>`
    );
    const cp = $('copyCodeLight');
    if (cp && dapicCode) {
      cp.onclick = () => {
        navigator.clipboard?.writeText(dapicCode).catch(() => {});
        showToast(`Copied DaPic code: ${dapicCode}`);
      };
    }
  }

  const EYE_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a21.77 21.77 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 5c6.5 0 10 7 10 7a21.8 21.8 0 0 1-3.17 4.35"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function bindPasswordToggle(btn, inputEl) {
    if (!btn || !inputEl) return;
    btn.innerHTML = inputEl.type === 'text' ? EYE_OFF_SVG : EYE_SVG;
    btn.onclick = () => {
      const showing = inputEl.type === 'text';
      inputEl.type = showing ? 'password' : 'text';
      btn.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
    };
  }

  function clearAuthFields() {
    ['authUsername', 'authNickname', 'authPassword', 'authConfirmPassword', 'authInvite'].forEach((id) => {
      const el = $(id);
      if (el) el.value = '';
    });
    ['authPassword', 'authConfirmPassword'].forEach((id) => {
      const el = $(id);
      if (el) el.type = 'password';
    });
    document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
      btn.innerHTML = EYE_SVG;
    });
  }

  // ==================== AUTH ====================
  let isRegister = false;
  function setAuthMode(reg) {
    isRegister = reg;
    clearAuthFields();
    $('tabLogin').classList.toggle('active', !reg);
    $('tabRegister').classList.toggle('active', reg);
    $('regNicknameGroup').classList.toggle('hidden', !reg);
    $('regConfirmGroup').classList.toggle('hidden', !reg);
    $('regCodeGroup').classList.toggle('hidden', !reg);
    $('authPassword').setAttribute('autocomplete', reg ? 'new-password' : 'current-password');
    $('authSubmitBtn').textContent = reg ? 'Register' : 'Login';
    $('authError').classList.add('hidden');
  }

  document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
    bindPasswordToggle(btn, $(btn.dataset.togglePw));
  });

  $('tabLogin').onclick = () => setAuthMode(false);
  $('tabRegister').onclick = () => setAuthMode(true);

  $('authForm').onsubmit = async (e) => {
    e.preventDefault();
    $('authError').classList.add('hidden');
    const username = $('authUsername').value.trim();
    const password = $('authPassword').value;
    const confirmPassword = $('authConfirmPassword').value;
    const nickname = $('authNickname').value.trim();
    const inviteCode = $('authInvite').value.trim();

    if (isRegister && password !== confirmPassword) {
      $('authPassword').value = '';
      $('authConfirmPassword').value = '';
      $('authError').textContent = 'Passwords do not match.';
      $('authError').classList.remove('hidden');
      return;
    }

    try {
      const data = await api('/api/auth', {
        method: 'POST',
        body: JSON.stringify({
          action: isRegister ? 'register' : 'login',
          username,
          password,
          nickname,
          inviteCode,
        }),
      });
      state.token = data.token;
      localStorage.setItem(TOKEN_KEY, data.token);
      clearAuthFields();
      await bootWorkspace();
    } catch (err) {
      // On failed login/register, keep username/nickname and clear password fields
      $('authPassword').value = '';
      $('authConfirmPassword').value = '';
      $('authError').textContent = err.message;
      $('authError').classList.remove('hidden');
    }
  };

  $('logoutBtn').onclick = () => {
    clearInterval(state.chatPollTimer);
    state.token = '';
    state.user = null;
    state.activeRoomId = null;
    state.projectSearch = '';
    state.noteSearch = '';
    $('projectSearch').value = '';
    $('noteSearch').value = '';
    $('chatInput').value = '';
    clearAuthFields();
    localStorage.removeItem(TOKEN_KEY);
    $('appView').classList.add('hidden');
    $('authView').classList.remove('hidden');
  };

  // ==================== MODAL ====================
  function openModal(title, html) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modalBackdrop').classList.remove('hidden');
  }
  function closeModal() {
    $('modalBackdrop').classList.add('hidden');
    $('modalBody').innerHTML = '';
  }
  $('modalCloseBtn').onclick = closeModal;
  $('modalBackdrop').onclick = (e) => {
    if (e.target === $('modalBackdrop')) closeModal();
  };

  // ==================== NAVIGATION & DRAWER ====================
  function closeDrawer() {
    $('sidebar').classList.remove('open');
    $('drawerBackdrop').classList.remove('open');
  }
  $('menuToggleBtn').onclick = () => {
    $('sidebar').classList.toggle('open');
    $('drawerBackdrop').classList.toggle('open');
  };
  $('drawerBackdrop').onclick = closeDrawer;

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.onclick = () => {
      switchView(btn.dataset.view);
      closeDrawer();
    };
  });

  function switchView(view) {
    state.activeView = view;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $('viewProjects').classList.toggle('hidden', view !== 'projects');
    $('viewPlanning').classList.toggle('hidden', view !== 'planning');
    $('viewChat').classList.toggle('hidden', view !== 'chat');

    const titles = {
      projects: 'Projects',
      planning: 'Notes',
      chat: 'Chat',
    };
    $('viewTitle').textContent = titles[view] || 'CO-LAB-PH';

    if (view === 'projects') loadProjects();
    if (view === 'planning') loadNotes();
    if (view === 'chat') loadRooms();
  }

  $('themeBtn').onclick = () => {
    const cur = loadSavedTheme();
    const presets = [
      { name: 'Lab Dark', bg: '#080b11', border: '#232d42' },
      { name: 'Obsidian Red', bg: '#0a090d', border: '#e11d48' },
      { name: 'Midnight Gold', bg: '#0c0b08', border: '#b8963e' },
      { name: 'Emerald Ops', bg: '#06110d', border: '#10b981' },
      { name: 'Deep Slate', bg: '#0f172a', border: '#38bdf8' },
    ];
    openModal(
      'Customize Theme',
      `<div class="form-group">
        <label class="form-label">Background Color</label>
        <div style="display:flex;gap:10px;align-items:center">
          <input id="bgColorPicker" type="color" value="${cur.bg}" style="width:48px;height:38px;border:none;background:none;cursor:pointer" />
          <input id="bgColorHex" class="input mono" value="${cur.bg}" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Border Color</label>
        <div style="display:flex;gap:10px;align-items:center">
          <input id="borderColorPicker" type="color" value="${cur.border}" style="width:48px;height:38px;border:none;background:none;cursor:pointer" />
          <input id="borderColorHex" class="input mono" value="${cur.border}" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Quick Presets</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${presets
            .map(
              (p) => `<button type="button" class="btn btn-ghost btn-sm" data-preset-bg="${p.bg}" data-preset-border="${p.border}">
                <span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${p.bg};border:2px solid ${p.border}"></span>
                ${p.name}
              </button>`
            )
            .join('')}
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-danger btn-sm" id="resetThemeBtn">Reset Default</button>
        <button type="button" class="btn btn-primary" id="doneThemeBtn">Done</button>
      </div>`
    );

    const syncTheme = (bg, border) => {
      if (/^#[0-9a-fA-F]{6}$/.test(bg) && /^#[0-9a-fA-F]{6}$/.test(border)) {
        $('bgColorPicker').value = bg;
        $('bgColorHex').value = bg;
        $('borderColorPicker').value = border;
        $('borderColorHex').value = border;
        applyTheme({ bg, border });
      }
    };

    $('bgColorPicker').oninput = (e) => syncTheme(e.target.value, $('borderColorPicker').value);
    $('borderColorPicker').oninput = (e) => syncTheme($('bgColorPicker').value, e.target.value);
    $('bgColorHex').oninput = (e) => syncTheme(e.target.value.trim(), $('borderColorHex').value.trim());
    $('borderColorHex').oninput = (e) => syncTheme($('bgColorHex').value.trim(), e.target.value.trim());

    $('modalBody')
      .querySelectorAll('[data-preset-bg]')
      .forEach((btn) => {
        btn.onclick = () => syncTheme(btn.dataset.presetBg, btn.dataset.presetBorder);
      });

    $('resetThemeBtn').onclick = () => {
      syncTheme(DEFAULT_THEME.bg, DEFAULT_THEME.border);
      showToast('Theme reset to default');
    };
    $('doneThemeBtn').onclick = () => {
      closeModal();
      showToast('Theme saved!');
    };
  };

  $('editAccountBtn').onclick = () => {
    openModal(
      'Edit Account',
      `<form id="accountForm">
        <div class="form-group">
          <label class="form-label">Username</label>
          <input id="accUsername" class="input" value="${esc(state.user?.username || '')}" placeholder="Username" required />
        </div>
        <div class="form-group">
          <label class="form-label">Nickname</label>
          <input id="accNickname" class="input" value="${esc(state.user?.nickname || '')}" placeholder="Nickname" required />
        </div>
        <div style="border-top:1px solid var(--border);margin:14px 0 12px;padding-top:12px">
          <div class="form-label" style="color:var(--accent);margin-bottom:8px">Change Password (Optional)</div>
          <div class="form-group">
            <label class="form-label">Current Password</label>
            <div class="pw-wrap">
              <input id="accCurPw" class="input" type="password" placeholder="Current Password" />
              <button type="button" class="pw-toggle" data-modal-pw="accCurPw"></button>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">New Password</label>
            <div class="pw-wrap">
              <input id="accNewPw" class="input" type="password" placeholder="New Password" />
              <button type="button" class="pw-toggle" data-modal-pw="accNewPw"></button>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Confirm New Password</label>
            <div class="pw-wrap">
              <input id="accConfPw" class="input" type="password" placeholder="Confirm New Password" />
              <button type="button" class="pw-toggle" data-modal-pw="accConfPw"></button>
            </div>
          </div>
        </div>
        <div id="accErr" class="error-banner hidden"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="cancelAcc">Cancel</button>
          <button type="submit" class="btn btn-primary">Save</button>
        </div>
      </form>
      <div style="border-top:1px solid var(--border);margin-top:18px;padding-top:14px">
        <div class="form-label" style="color:var(--rose);margin-bottom:8px">Danger Zone</div>
        <button type="button" class="btn btn-danger btn-sm" id="startDeleteAccBtn" style="width:100%">Delete Account</button>
        <form id="delAccForm" class="hidden" style="margin-top:10px">
          <div class="form-group">
            <label class="form-label">Confirm Password to Delete</label>
            <div class="pw-wrap">
              <input id="delAccPw" class="input" type="password" placeholder="Password" required />
              <button type="button" class="pw-toggle" data-modal-pw="delAccPw"></button>
            </div>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button type="button" class="btn btn-ghost btn-sm" id="cancelDelAcc">Cancel</button>
            <button type="submit" class="btn btn-danger btn-sm">Confirm Delete</button>
          </div>
        </form>
      </div>`
    );

    $('modalBody')
      .querySelectorAll('[data-modal-pw]')
      .forEach((btn) => {
        bindPasswordToggle(btn, $(btn.dataset.modalPw));
      });

    $('cancelAcc').onclick = closeModal;
    $('startDeleteAccBtn').onclick = () => {
      $('delAccForm').classList.remove('hidden');
      $('startDeleteAccBtn').classList.add('hidden');
    };
    $('cancelDelAcc').onclick = () => {
      $('delAccForm').classList.add('hidden');
      $('startDeleteAccBtn').classList.remove('hidden');
    };
    $('delAccForm').onsubmit = async (e) => {
      e.preventDefault();
      $('accErr').classList.add('hidden');
      if (!confirm('Permanently delete your account and all your projects, notes & messages?')) return;
      try {
        await api('/api/auth', {
          method: 'DELETE',
          body: JSON.stringify({ password: $('delAccPw').value }),
        });
        closeModal();
        $('logoutBtn').click();
        showToast('Account deleted');
      } catch (err) {
        $('accErr').textContent = err.message;
        $('accErr').classList.remove('hidden');
      }
    };
    $('accountForm').onsubmit = async (e) => {
      e.preventDefault();
      $('accErr').classList.add('hidden');
      const username = $('accUsername').value.trim();
      const nickname = $('accNickname').value.trim();
      const currentPassword = $('accCurPw').value;
      const newPassword = $('accNewPw').value;
      const confirmPassword = $('accConfPw').value;

      if (newPassword && newPassword !== confirmPassword) {
        $('accErr').textContent = 'New passwords do not match.';
        $('accErr').classList.remove('hidden');
        return;
      }

      try {
        const res = await api('/api/auth', {
          method: 'PUT',
          body: JSON.stringify({ username, nickname, currentPassword, newPassword }),
        });
        state.user = res.user;
        if (res.token) {
          state.token = res.token;
          localStorage.setItem(TOKEN_KEY, res.token);
        }
        renderUserChip();
        closeModal();
        showToast('Account updated!');
        loadProjects();
      } catch (err) {
        $('accErr').textContent = err.message;
        $('accErr').classList.remove('hidden');
      }
    };
  };

  function renderUserChip() {
    $('meNickname').textContent = state.user?.nickname || '';
    $('meUsername').textContent = `@${state.user?.username || ''}`;
  }

  // ==================== PROJECT BOARD & GLOBAL TAGS ====================
  async function loadTags() {
    try {
      const data = await api('/api/tags');
      state.tags = data.tags || [];
    } catch (err) {
      console.error(err);
    }
  }

  async function loadProjects() {
    try {
      const [pData] = await Promise.all([api('/api/projects'), loadTags()]);
      state.projects = pData.projects || [];
      renderProjects();
    } catch (err) {
      console.error(err);
    }
  }

  function openManageTagsModal() {
    const renderTagList = () => {
      const listEl = $('tagManageList');
      if (!listEl) return;
      if (!state.tags.length) {
        listEl.innerHTML = `<div class="empty-state" style="padding:14px">No global tags yet.</div>`;
        return;
      }
      listEl.innerHTML = state.tags
        .map(
          (t) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:var(--bg);border:1px solid var(--border);border-radius:8px;margin-bottom:6px">
            <span style="font-size:13px;font-weight:700">${esc(t.name)}</span>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn btn-ghost btn-sm" data-tedit="${esc(t.id)}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm" data-tdel="${esc(t.id)}">Remove</button>
            </div>
          </div>`
        )
        .join('');

      listEl.querySelectorAll('[data-tedit]').forEach((btn) => {
        btn.onclick = async () => {
          const cur = state.tags.find((x) => x.id === btn.dataset.tedit);
          if (!cur) return;
          const nextName = prompt('Rename tag:', cur.name);
          if (nextName === null) return;
          const clean = nextName.trim();
          if (!clean || clean === cur.name) return;
          try {
            await api('/api/tags', { method: 'PUT', body: JSON.stringify({ id: cur.id, name: clean }) });
            await loadTags();
            renderTagList();
            showToast('Tag updated');
          } catch (err) {
            alert(err.message);
          }
        };
      });

      listEl.querySelectorAll('[data-tdel]').forEach((btn) => {
        btn.onclick = async () => {
          const cur = state.tags.find((x) => x.id === btn.dataset.tdel);
          if (!cur) return;
          if (!confirm(`Remove global tag "${cur.name}"?`)) return;
          try {
            await api(`/api/tags?id=${encodeURIComponent(cur.id)}`, { method: 'DELETE' });
            await loadTags();
            renderTagList();
            showToast('Tag removed');
          } catch (err) {
            alert(err.message);
          }
        };
      });
    };

    openModal(
      'Global Tags',
      `<form id="addTagForm" style="display:flex;gap:8px;margin-bottom:14px">
        <input id="newTagInput" class="input" placeholder="New tag name" required />
        <button type="submit" class="btn btn-primary">Add</button>
      </form>
      <div id="tagManageList" style="max-height:280px;overflow-y:auto"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" id="closeTagsBtn">Done</button>
      </div>`
    );

    renderTagList();
    $('closeTagsBtn').onclick = closeModal;
    $('addTagForm').onsubmit = async (e) => {
      e.preventDefault();
      const name = $('newTagInput').value.trim();
      if (!name) return;
      try {
        await api('/api/tags', { method: 'POST', body: JSON.stringify({ name }) });
        $('newTagInput').value = '';
        await loadTags();
        renderTagList();
        showToast('Tag added');
      } catch (err) {
        alert(err.message);
      }
    };
  }
  $('manageTagsBtn').onclick = openManageTagsModal;

  $('projectSearch').oninput = (e) => {
    state.projectSearch = e.target.value.trim().toLowerCase();
    renderProjects();
  };
  document.querySelectorAll('[data-pfilter]').forEach((btn) => {
    btn.onclick = () => {
      state.projectFilter = btn.dataset.pfilter;
      document.querySelectorAll('[data-pfilter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderProjects();
    };
  });

  function renderProjects() {
    const q = state.projectSearch;
    const filtered = state.projects.filter((p) => {
      if (state.projectFilter === 'mine' && p.owner_id !== state.user?.id) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.toLowerCase().includes(q) ||
        p.owner_nickname.toLowerCase().includes(q)
      );
    });

    const groups = { planned: [], wip: [], done: [] };
    for (const p of filtered) {
      (groups[p.status] || groups.planned).push(p);
    }

    $('countPlanned').textContent = groups.planned.length;
    $('countWip').textContent = groups.wip.length;
    $('countDone').textContent = groups.done.length;

    const renderCol = (elId, items) => {
      const el = $(elId);
      if (!items.length) {
        el.innerHTML = `<div class="empty-state" style="padding:18px 8px;font-size:12px">No projects here yet.</div>`;
        return;
      }
      el.innerHTML = items
        .map((p) => {
          const isMine = p.owner_id === state.user?.id;
          const tags = (p.tags || '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean);
          return `<div class="project-card">
            <div class="project-title">${esc(p.title)}</div>
            <div class="project-owner">by ${esc(p.owner_nickname)}</div>
            ${p.description ? `<div class="project-desc">${esc(p.description)}</div>` : ''}
            ${tags.length ? `<div class="tag-row">${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
            <div class="card-actions">
              <span class="status-badge status-${esc(p.status)}">${p.status === 'wip' ? 'In Progress' : esc(p.status)}</span>
              ${
                isMine
                  ? `<div style="display:flex;gap:5px">
                      <select class="select mono" style="padding:4px 6px;font-size:11px;width:auto" data-move="${esc(p.id)}">
                        <option value="planned" ${p.status === 'planned' ? 'selected' : ''}>Planned</option>
                        <option value="wip" ${p.status === 'wip' ? 'selected' : ''}>WIP</option>
                        <option value="done" ${p.status === 'done' ? 'selected' : ''}>Done</option>
                      </select>
                      <button class="btn btn-ghost btn-sm" data-pedit="${esc(p.id)}">Edit</button>
                      <button class="btn btn-danger btn-sm" data-pdel="${esc(p.id)}">✕</button>
                    </div>`
                  : ''
              }
            </div>
          </div>`;
        })
        .join('');

      el.querySelectorAll('[data-move]').forEach((sel) => {
        sel.onchange = async () => {
          await api('/api/projects', {
            method: 'PUT',
            body: JSON.stringify({ id: sel.dataset.move, status: sel.value }),
          });
          showToast('Status updated!');
          loadProjects();
        };
      });
      el.querySelectorAll('[data-pedit]').forEach((btn) => {
        btn.onclick = () => {
          const proj = state.projects.find((x) => x.id === btn.dataset.pedit);
          if (proj) openProjectModal(proj);
        };
      });
      el.querySelectorAll('[data-pdel]').forEach((btn) => {
        btn.onclick = async () => {
          if (!confirm('Delete this project?')) return;
          await api(`/api/projects?id=${encodeURIComponent(btn.dataset.pdel)}`, { method: 'DELETE' });
          showToast('Project deleted');
          loadProjects();
        };
      });
    };

    renderCol('colPlanned', groups.planned);
    renderCol('colWip', groups.wip);
    renderCol('colDone', groups.done);
  }

  // Stop words ignored when comparing project similarity so generic terms don't cause false matches
  const SIM_STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'our', 'into', 'over',
    'app', 'apps', 'web', 'website', 'site', 'system', 'project', 'tool', 'tools',
    'platform', 'portal', 'hub', 'smart', 'online', 'digital', 'mobile', 'desktop',
    'management', 'manager', 'tracker', 'tracking', 'helper', 'assistant', 'based',
    'using', 'simple', 'modern', 'new', 'pro', 'lite', 'auto', 'automated', 'service',
  ]);

  function tokenizeMeaningful(text) {
    return new Set(
      (text || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !SIM_STOP_WORDS.has(w))
    );
  }

  function parseTagSet(tagStr) {
    return new Set(
      (tagStr || '')
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
    );
  }

  function findSimilarProjects(titleText, tagList, excludeId = null) {
    const cleanTitle = (titleText || '').trim().toLowerCase();
    const qTokens = tokenizeMeaningful(titleText);
    const qTags = new Set((tagList || []).map((t) => t.trim().toLowerCase()).filter(Boolean));
    if (!qTokens.size && cleanTitle.length < 4) return [];

    const scored = [];
    for (const p of state.projects) {
      if (excludeId && p.id === excludeId) continue;

      const pTitleLower = (p.title || '').trim().toLowerCase();
      // Exact title match
      if (cleanTitle.length >= 3 && pTitleLower === cleanTitle) {
        scored.push({ project: p, score: 100, shared: [p.title] });
        continue;
      }

      const pTokens = tokenizeMeaningful(p.title);
      const sharedTitle = [...qTokens].filter((w) => pTokens.has(w));
      if (!sharedTitle.length) continue;

      const pTags = parseTagSet(p.tags);
      const sharedTags = [...qTags].filter((t) => pTags.has(t));

      // Dice similarity on meaningful title tokens
      const titleSim = (2 * sharedTitle.length) / (qTokens.size + pTokens.size);
      const hasStrongSingleWord = sharedTitle.some((w) => w.length >= 5) && sharedTags.length >= 1;
      const isStrongMatch = sharedTitle.length >= 2 || titleSim >= 0.45 || hasStrongSingleWord;

      if (isStrongMatch) {
        const pct = Math.min(99, Math.round(titleSim * 80 + Math.min(20, sharedTags.length * 10)));
        scored.push({
          project: p,
          score: pct,
          shared: [...sharedTitle, ...sharedTags.map((t) => `#${t}`)],
        });
      }
    }

    return scored.sort((a, b) => b.score - a.score);
  }

  function openProjectModal(existing = null) {
    const selectedTags = new Set(
      (existing?.tags || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    );

    openModal(
      existing ? 'Edit Project' : 'New Project',
      `<form id="projForm">
        <div class="form-group">
          <label class="form-label">Title</label>
          <input id="pTitle" class="input" value="${esc(existing?.title || '')}" placeholder="Title" required />
          <div id="simBox" class="sim-box hidden"></div>
        </div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <select id="pStatus" class="select">
            <option value="planned" ${(existing?.status || 'planned') === 'planned' ? 'selected' : ''}>Planned</option>
            <option value="wip" ${existing?.status === 'wip' ? 'selected' : ''}>In Progress</option>
            <option value="done" ${existing?.status === 'done' ? 'selected' : ''}>Done</option>
          </select>
        </div>
        <div class="form-group">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
            <label class="form-label" style="margin:0">Tags</label>
            <button type="button" class="btn btn-ghost btn-sm" id="quickAddTagBtn" style="padding:3px 8px;font-size:11px">+ New Tag</button>
          </div>
          <div id="pTagPicker" class="tag-picker"></div>
        </div>
        <div class="form-group">
          <label class="form-label">Description</label>
          <textarea id="pDesc" class="textarea" placeholder="Description">${esc(existing?.description || '')}</textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="pCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Save' : 'Create'}</button>
        </div>
      </form>`
    );

    const checkSim = () => {
      const matches = findSimilarProjects($('pTitle').value, [...selectedTags], existing?.id);
      const box = $('simBox');
      if (!matches.length) {
        box.classList.add('hidden');
        return;
      }
      box.classList.remove('hidden');
      box.innerHTML = `<div class="sim-title">Similar projects</div>
        ${matches
          .slice(0, 4)
          .map(
            (m) =>
              `<div class="sim-item">• <strong>${esc(m.project.title)}</strong> — ${esc(m.project.owner_nickname)} (${m.score}% • ${esc(m.shared.join(', '))})</div>`
          )
          .join('')}`;
    };

    const renderPicker = () => {
      const picker = $('pTagPicker');
      const allNames = [...new Set([...state.tags.map((t) => t.name), ...selectedTags])];
      if (!allNames.length) {
        picker.innerHTML = `<span style="font-size:12px;color:var(--dim)">No tags yet — click + New Tag</span>`;
        return;
      }
      picker.innerHTML = allNames
        .map(
          (name) => `<button type="button" class="tag-chip ${selectedTags.has(name) ? 'selected' : ''}" data-pick-tag="${esc(name)}">${esc(name)}</button>`
        )
        .join('');
      picker.querySelectorAll('[data-pick-tag]').forEach((btn) => {
        btn.onclick = () => {
          const n = btn.dataset.pickTag;
          if (selectedTags.has(n)) selectedTags.delete(n);
          else selectedTags.add(n);
          renderPicker();
          checkSim();
        };
      });
    };

    renderPicker();

    $('quickAddTagBtn').onclick = async () => {
      const name = prompt('New global tag name:');
      if (!name || !name.trim()) return;
      try {
        await api('/api/tags', { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
        await loadTags();
        selectedTags.add(name.trim());
        renderPicker();
        checkSim();
        showToast('Tag added');
      } catch (err) {
        alert(err.message);
      }
    };

    $('pTitle').oninput = checkSim;
    $('pCancel').onclick = closeModal;

    $('projForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/projects', {
          method: existing ? 'PUT' : 'POST',
          body: JSON.stringify({
            id: existing?.id,
            title: $('pTitle').value.trim(),
            status: $('pStatus').value,
            tags: [...selectedTags].join(', '),
            description: $('pDesc').value.trim(),
          }),
        });
        closeModal();
        showToast(existing ? 'Project updated!' : 'Project added!');
        loadProjects();
      } catch (err) {
        alert(err.message);
      }
    };
  }
  $('newProjectBtn').onclick = () => openProjectModal(null);

  // ==================== PLANNING VAULT (COPY-PASTE) ====================
  async function loadNotes() {
    try {
      const data = await api('/api/notes');
      state.notes = data.notes || [];
      renderNotes();
    } catch (err) {
      console.error(err);
    }
  }

  $('noteSearch').oninput = (e) => {
    state.noteSearch = e.target.value.trim().toLowerCase();
    renderNotes();
  };
  document.querySelectorAll('[data-nfilter]').forEach((btn) => {
    btn.onclick = () => {
      state.noteFilter = btn.dataset.nfilter;
      document.querySelectorAll('[data-nfilter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderNotes();
    };
  });

  function renderNotes() {
    const q = state.noteSearch;
    const items = state.notes.filter((n) => {
      if (state.noteFilter === 'mine' && n.owner_id !== state.user?.id) return false;
      if (state.noteFilter === 'shared' && !n.is_shared) return false;
      if (!q) return true;
      return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
    });

    const el = $('notesGrid');
    if (!items.length) {
      el.innerHTML = `<div class="empty-state" style="grid-column:1/-1">No notes yet.</div>`;
      return;
    }

    el.innerHTML = items
      .map((n) => {
        const isMine = n.owner_id === state.user?.id;
        return `<div class="note-card">
          <div class="note-head">
            <div>
              <div class="note-title">${esc(n.title)}</div>
              <div class="note-meta">${esc(n.owner_nickname)} • ${n.is_shared ? 'Shared' : 'Private'}</div>
            </div>
            <button class="btn btn-primary btn-sm" data-ncopy="${esc(n.id)}">Copy</button>
          </div>
          ${n.image_url ? `<img class="note-img" src="${esc(n.image_url)}" data-zoom-img="${esc(n.image_url)}" alt="" />` : ''}
          ${n.content ? `<pre class="note-pre mono">${esc(n.content)}</pre>` : ''}
          ${
            isMine
              ? `<div style="display:flex;justify-content:flex-end;gap:6px">
                  <button class="btn btn-ghost btn-sm" data-nedit="${esc(n.id)}">Edit</button>
                  <button class="btn btn-danger btn-sm" data-ndel="${esc(n.id)}">Delete</button>
                </div>`
              : ''
          }
        </div>`;
      })
      .join('');

    el.querySelectorAll('[data-zoom-img]').forEach((img) => {
      img.onclick = () => openImageLightbox(img.dataset.zoomImg);
    });

    el.querySelectorAll('[data-ncopy]').forEach((btn) => {
      btn.onclick = async () => {
        const note = state.notes.find((x) => x.id === btn.dataset.ncopy);
        if (!note) return;
        try {
          await navigator.clipboard.writeText(note.content);
          showToast('Copied to clipboard!');
        } catch {
          const ta = document.createElement('textarea');
          ta.value = note.content;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          showToast('Copied to clipboard!');
        }
      };
    });
    el.querySelectorAll('[data-nedit]').forEach((btn) => {
      btn.onclick = () => {
        const note = state.notes.find((x) => x.id === btn.dataset.nedit);
        if (note) openNoteModal(note);
      };
    });
    el.querySelectorAll('[data-ndel]').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm('Delete this saved plan/prompt?')) return;
        await api(`/api/notes?id=${encodeURIComponent(btn.dataset.ndel)}`, { method: 'DELETE' });
        showToast('Deleted');
        loadNotes();
      };
    });
  }

  function openNoteModal(existing = null) {
    let noteImageUrl = existing?.image_url || '';

    openModal(
      existing ? 'Edit Note' : 'New Note',
      `<form id="noteForm">
        <div class="form-group">
          <label class="form-label">Title</label>
          <input id="nTitle" class="input" value="${esc(existing?.title || '')}" placeholder="Title" required />
        </div>
        <div class="form-group">
          <label class="form-label">Content</label>
          <textarea id="nContent" class="textarea mono" style="min-height:150px" placeholder="Content">${esc(existing?.content || '')}</textarea>
        </div>
        <div class="form-group">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <label class="form-label" style="margin:0">Image (Optional)</label>
            <div style="display:flex;gap:6px">
              <input id="nImgInput" type="file" accept="image/*" class="hidden" />
              <button type="button" class="btn btn-ghost btn-sm" id="nPickImgBtn">📷 Attach</button>
              <button type="button" class="btn btn-danger btn-sm ${noteImageUrl ? '' : 'hidden'}" id="nRemImgBtn">Remove</button>
            </div>
          </div>
          <div id="nImgPreviewWrap">${noteImageUrl ? `<img class="note-img" src="${esc(noteImageUrl)}" alt="" />` : ''}</div>
        </div>
        <label class="member-pick" style="margin-top:6px">
          <input id="nShared" type="checkbox" ${existing?.is_shared ? 'checked' : ''} />
          <span>Share with team</span>
        </label>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="nCancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="nSaveBtn">Save</button>
        </div>
      </form>`
    );

    $('nPickImgBtn').onclick = () => $('nImgInput').click();
    $('nRemImgBtn').onclick = () => {
      noteImageUrl = '';
      $('nImgPreviewWrap').innerHTML = '';
      $('nRemImgBtn').classList.add('hidden');
    };
    $('nImgInput').onchange = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      $('nPickImgBtn').textContent = 'Uploading...';
      $('nPickImgBtn').disabled = true;
      try {
        const uploaded = await uploadImageFile(file, 'note');
        noteImageUrl = uploaded.url;
        $('nImgPreviewWrap').innerHTML = `<img class="note-img" src="${esc(noteImageUrl)}" alt="" />`;
        $('nRemImgBtn').classList.remove('hidden');
        showToast('Image attached');
      } catch (err) {
        alert(err.message);
      } finally {
        $('nPickImgBtn').textContent = '📷 Attach';
        $('nPickImgBtn').disabled = false;
      }
    };

    $('nCancel').onclick = closeModal;
    $('noteForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/notes', {
          method: existing ? 'PUT' : 'POST',
          body: JSON.stringify({
            id: existing?.id,
            title: $('nTitle').value.trim(),
            content: $('nContent').value,
            imageUrl: noteImageUrl,
            isShared: $('nShared').checked,
          }),
        });
        closeModal();
        showToast('Note saved!');
        loadNotes();
      } catch (err) {
        alert(err.message);
      }
    };
  }
  $('newNoteBtn').onclick = () => openNoteModal(null);

  // ==================== TEAM CHAT (DIRECT & GROUP) ====================
  function getRoomDisplayTitle(room) {
    if (room.is_group) return `# ${room.name}`;
    const other = (room.members || []).find((m) => m.id !== state.user?.id);
    return other ? other.nickname : 'Direct Chat';
  }

  async function loadRooms() {
    try {
      const data = await api('/api/rooms');
      state.rooms = data.rooms || [];
      renderRooms();
      if (state.activeRoomId) {
        const cur = state.rooms.find((r) => r.id === state.activeRoomId);
        if (cur) renderChatHeader(cur);
      }
    } catch (err) {
      console.error(err);
    }
  }

  function renderRooms() {
    const groups = state.rooms.filter((r) => r.is_group);
    const dms = state.rooms.filter((r) => !r.is_group);

    const renderGroupList = (label, list) => {
      if (!list.length) return '';
      return `<div class="room-section-label">${label}</div>` +
        list
          .map(
            (r) => `<button class="room-item ${r.id === state.activeRoomId ? 'active' : ''}" data-room="${esc(r.id)}">
              <div class="room-name">${esc(getRoomDisplayTitle(r))}</div>
              <div class="room-preview">${esc(r.last_message || 'No messages yet')}</div>
            </button>`
          )
          .join('');
    };

    const html = renderGroupList('Group Chats', groups) + renderGroupList('Direct Messages', dms);
    $('roomList').innerHTML = html || `<div class="empty-state" style="font-size:12px">No chats yet.<br/>Click + Group or + Direct.</div>`;

    $('roomList').querySelectorAll('[data-room]').forEach((btn) => {
      btn.onclick = () => selectRoom(btn.dataset.room);
    });
  }

  function renderChatHeader(room) {
    $('chatRoomTitle').textContent = getRoomDisplayTitle(room);
    const memberNames = (room.members || []).map((m) => m.nickname).join(', ');
    $('chatMembersSub').textContent = room.is_group
      ? `${room.members.length} members: ${memberNames}`
      : 'Direct Message';
    $('groupActions').classList.toggle('hidden', !room.is_group);
  }

  async function selectRoom(roomId) {
    state.activeRoomId = roomId;
    $('chatInput').value = '';
    const room = state.rooms.find((r) => r.id === roomId);
    $('viewChat').classList.add('room-selected');
    $('chatEmptyState').classList.add('hidden');
    $('chatActiveWrap').classList.remove('hidden');
    if (room) renderChatHeader(room);
    renderRooms();
    await loadMessages(true);
  }

  $('mobileBackBtn').onclick = () => {
    $('viewChat').classList.remove('room-selected');
  };

  async function loadMessages(scrollToBottom = false) {
    if (!state.activeRoomId) return;
    try {
      const data = await api(`/api/messages?roomId=${encodeURIComponent(state.activeRoomId)}`);
      const next = data.messages || [];
      const changed = next.length !== state.messages.length || next[next.length - 1]?.id !== state.messages[state.messages.length - 1]?.id;
      state.messages = next;
      if (changed || scrollToBottom) {
        renderMessages(scrollToBottom || changed);
      }
    } catch (err) {
      console.error(err);
    }
  }

  function formatRemainingTtl(createdAtIso, expiresAtIso) {
    const expMs = expiresAtIso
      ? Date.parse(expiresAtIso)
      : Date.parse(createdAtIso) + 7 * 24 * 3600 * 1000;
    const diffMs = expMs - Date.now();
    if (diffMs <= 0) return 'Expired';
    const totalMins = Math.ceil(diffMs / 60000);
    const days = Math.floor(totalMins / (60 * 24));
    const hours = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    if (days >= 1) return `${days}d ${hours}h`;
    if (hours >= 1) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function renderMessages(scrollBottom) {
    const feed = $('chatFeed');
    if (!state.messages.length) {
      feed.innerHTML = `<div class="empty-state">No messages</div>`;
      return;
    }
    feed.innerHTML = state.messages
      .map((m) => {
        const mine = m.sender_id === state.user?.id;
        const time = new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const ttl = formatRemainingTtl(m.created_at, m.expires_at);
        return `<div class="msg-bubble ${mine ? 'mine' : ''}">
          <div class="msg-meta">
            <span class="msg-sender">${esc(m.sender_nickname)}</span>
            <span class="msg-time mono">${esc(time)}</span>
            <span class="msg-ttl mono" title="Expires 7 days after sent">${esc(ttl)}</span>
          </div>
          ${m.body ? `<div class="msg-body">${esc(m.body)}</div>` : ''}
          ${m.image_url ? `<img class="chat-img" src="${esc(m.image_url)}" data-zoom-chat="${esc(m.image_url)}" data-zoom-code="${esc(m.dapic_code || '')}" alt="" />` : ''}
          ${m.dapic_code ? `<button type="button" class="dapic-badge mono" data-copy-dapic="${esc(m.dapic_code)}">DaPic #${esc(m.dapic_code)} • Copy</button>` : ''}
        </div>`;
      })
      .join('');

    feed.querySelectorAll('[data-zoom-chat]').forEach((img) => {
      img.onclick = () => openImageLightbox(img.dataset.zoomChat, img.dataset.zoomCode || null);
    });
    feed.querySelectorAll('[data-copy-dapic]').forEach((btn) => {
      btn.onclick = () => {
        const code = btn.dataset.copyDapic;
        navigator.clipboard?.writeText(code).catch(() => {});
        showToast(`Copied DaPic code: ${code}`);
      };
    });

    if (scrollBottom) feed.scrollTop = feed.scrollHeight;
  }

  $('chatAttachBtn').onclick = () => {
    if (!state.activeRoomId) return;
    $('chatImageInput').click();
  };

  $('chatImageInput').onchange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !state.activeRoomId) return;
    const caption = $('chatInput').value.trim();
    $('chatAttachBtn').disabled = true;
    $('chatSendBtn').disabled = true;
    $('chatAttachBtn').textContent = '...';
    try {
      const uploaded = await uploadImageFile(file, 'chat');
      $('chatInput').value = '';
      await api('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          roomId: state.activeRoomId,
          body: caption,
          imageUrl: uploaded.url,
          dapicCode: uploaded.dapicCode,
        }),
      });
      await loadMessages(true);
      loadRooms();
      showToast(uploaded.dapicCode ? `Sent! DaPic #${uploaded.dapicCode}` : 'Image sent!');
    } catch (err) {
      alert(err.message);
    } finally {
      $('chatAttachBtn').disabled = false;
      $('chatSendBtn').disabled = false;
      $('chatAttachBtn').textContent = '📷';
    }
  };

  $('chatComposer').onsubmit = async (e) => {
    e.preventDefault();
    const body = $('chatInput').value.trim();
    if (!body || !state.activeRoomId) return;
    $('chatInput').value = '';
    try {
      await api('/api/messages', {
        method: 'POST',
        body: JSON.stringify({ roomId: state.activeRoomId, body }),
      });
      await loadMessages(true);
      loadRooms();
    } catch (err) {
      alert(err.message);
    }
  };

  // New Direct Message
  $('newDmBtn').onclick = () => {
    const others = state.users.filter((u) => u.id !== state.user?.id);
    if (!others.length) {
      alert('No other registered members yet.');
      return;
    }
    openModal(
      'Start Direct Chat',
      `<div class="member-pick-list">
        ${others
          .map(
            (u) => `<button class="btn btn-ghost" style="justify-content:space-between" data-dm-uid="${esc(u.id)}">
              <span>${esc(u.nickname)}</span>
              <span class="mono" style="font-size:11px;color:var(--muted)">@${esc(u.username)}</span>
            </button>`
          )
          .join('')}
      </div>`
    );
    $('modalBody')
      .querySelectorAll('[data-dm-uid]')
      .forEach((btn) => {
        btn.onclick = async () => {
          try {
            const res = await api('/api/rooms', {
              method: 'POST',
              body: JSON.stringify({ isGroup: false, targetUserId: btn.dataset.dmUid }),
            });
            closeModal();
            await loadRooms();
            selectRoom(res.roomId);
          } catch (err) {
            alert(err.message);
          }
        };
      });
  };

  // New Group Chat
  $('newGroupBtn').onclick = () => {
    const others = state.users.filter((u) => u.id !== state.user?.id);
    openModal(
      'Create Group Chat',
      `<form id="grpForm">
        <div class="form-group">
          <label class="form-label">Group Chat Name</label>
          <input id="gName" class="input" placeholder="e.g. Capstone Squad / Group 3" required />
        </div>
        <div class="form-group">
          <label class="form-label">Add Members</label>
          <div class="member-pick-list">
            ${
              others.length
                ? others
                    .map(
                      (u) => `<label class="member-pick">
                        <input type="checkbox" value="${esc(u.id)}" />
                        <span>${esc(u.nickname)} <span class="mono" style="color:var(--dim);font-size:11px">@${esc(u.username)}</span></span>
                      </label>`
                    )
                    .join('')
                : '<span style="font-size:12px;color:var(--muted)">You can add members later as they join.</span>'
            }
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="gCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Group</button>
        </div>
      </form>`
    );
    $('gCancel').onclick = closeModal;
    $('grpForm').onsubmit = async (e) => {
      e.preventDefault();
      const memberIds = [...$('grpForm').querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value);
      try {
        const res = await api('/api/rooms', {
          method: 'POST',
          body: JSON.stringify({ isGroup: true, name: $('gName').value.trim(), memberIds }),
        });
        closeModal();
        showToast('Group chat created!');
        await loadRooms();
        selectRoom(res.roomId);
      } catch (err) {
        alert(err.message);
      }
    };
  };

  // Rename Group Chat
  $('renameGroupBtn').onclick = () => {
    const room = state.rooms.find((r) => r.id === state.activeRoomId);
    if (!room || !room.is_group) return;
    openModal(
      'Rename Group Chat',
      `<form id="renameForm">
        <div class="form-group">
          <label class="form-label">New Group Name</label>
          <input id="rNameInput" class="input" value="${esc(room.name)}" required />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="rCancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Rename</button>
        </div>
      </form>`
    );
    $('rCancel').onclick = closeModal;
    $('renameForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api('/api/rooms', {
          method: 'PUT',
          body: JSON.stringify({ roomId: room.id, name: $('rNameInput').value.trim() }),
        });
        closeModal();
        showToast('Group renamed!');
        await loadRooms();
      } catch (err) {
        alert(err.message);
      }
    };
  };

  // Add Member to Group Chat
  $('addMemberBtn').onclick = () => {
    const room = state.rooms.find((r) => r.id === state.activeRoomId);
    if (!room || !room.is_group) return;
    const existingIds = new Set((room.members || []).map((m) => m.id));
    const candidates = state.users.filter((u) => !existingIds.has(u.id));
    if (!candidates.length) {
      showToast('All registered users are already in this group!');
      return;
    }
    openModal(
      `Add Member to #${room.name}`,
      `<div class="member-pick-list">
        ${candidates
          .map(
            (u) => `<button class="btn btn-ghost" style="justify-content:space-between" data-add-uid="${esc(u.id)}">
              <span>${esc(u.nickname)}</span>
              <span class="mono" style="font-size:11px;color:var(--muted)">+ Add</span>
            </button>`
          )
          .join('')}
      </div>`
    );
    $('modalBody')
      .querySelectorAll('[data-add-uid]')
      .forEach((btn) => {
        btn.onclick = async () => {
          try {
            await api('/api/rooms', {
              method: 'PUT',
              body: JSON.stringify({ roomId: room.id, addUserId: btn.dataset.addUid }),
            });
            closeModal();
            showToast('Member added to group!');
            await loadRooms();
          } catch (err) {
            alert(err.message);
          }
        };
      });
  };

  // ==================== BOOT ====================
  async function bootWorkspace() {
    try {
      const data = await api('/api/auth');
      state.user = data.user;
      state.users = data.users || [];
      renderUserChip();
      $('authView').classList.add('hidden');
      $('appView').classList.remove('hidden');
      switchView('projects');

      clearInterval(state.chatPollTimer);
      state.chatPollTimer = setInterval(() => {
        if (!document.hidden && state.activeView === 'chat') {
          loadRooms();
          if (state.activeRoomId) loadMessages(false);
        }
      }, 2800);
    } catch {
      state.token = '';
      localStorage.removeItem(TOKEN_KEY);
      $('appView').classList.add('hidden');
      $('authView').classList.remove('hidden');
    }
  }

  if (state.token) {
    bootWorkspace();
  }
})();
