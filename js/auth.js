/* ============================================================
   Dowtube Authentication & Role Manager (Dual-Mode)
   - Server Mode: FastAPI + SQLite + HS256 Signed Bearer Tokens
   - Browser Mode: Local salted SHA-256 fallback (no server needed)
   ============================================================ */

window.DowtubeAuth = (() => {
  'use strict';

  const KEYS = {
    USERS: 'dowtube_users_v1',
    SESSION: 'dowtube_session_v1',
    SERVER_TOKEN: 'dowtube_server_token_v1',
    SERVER_USER: 'dowtube_server_user_v1'
  };

  let backendUrl = '';
  let serverHasAdminCache = null;

  function setBackend(url) {
    backendUrl = String(url || '').trim().replace(/\/+$/, '');
    serverHasAdminCache = null;
  }

  function isBackendMode() {
    return Boolean(backendUrl);
  }

  function getAuthModeLabel() {
    return isBackendMode() ? 'SQLite Server Auth' : 'Local Browser Auth';
  }

  /* ------------------------------------------------------------
     Cryptographic Helpers (Local Mode fallback)
     ------------------------------------------------------------ */
  function randomSalt(length = 16) {
    const arr = new Uint8Array(length);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < length; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
  }

  function fallbackSha256(ascii) {
    const rightRotate = (v, n) => (v >>> n) | (v << (32 - n));
    const maxWord = Math.pow(2, 32);
    const words = [];
    const lenBits = ascii.length * 8;
    const hash = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    const k = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (let i = 0; i < ascii.length; i++) {
      words[i >> 2] |= ascii.charCodeAt(i) << ((3 - i) % 4) * 8;
    }
    words[words.length] = (lenBits / maxWord) | 0;
    words[words.length] = lenBits;
    for (let j = 0; j < words.length;) {
      const w = words.slice(j, j += 16);
      const oldHash = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        if (i >= 16) {
          const w15 = w[i - 15], w2 = w[i - 2];
          w[i] = (w[i - 16] +
            (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
            w[i - 7] +
            (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) | 0;
        }
        const a = hash[0], e = hash[4];
        const t1 = (hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] + w[i]) | 0;
        const t2 = ((rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]))) | 0;
        hash.unshift((t1 + t2) | 0);
        hash[4] = (hash[4] + t1) | 0;
        hash.pop();
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    return hash.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  }

  async function hashPassword(password, salt) {
    const input = `${salt}:${password}:dowtube-auth`;
    if (window.crypto && window.crypto.subtle) {
      try {
        const bytes = new TextEncoder().encode(input);
        const buf = await window.crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
      } catch (_) {
        // fallback below
      }
    }
    return fallbackSha256(unescape(encodeURIComponent(input)));
  }

  /* ------------------------------------------------------------
     Storage & Server Request Helpers
     ------------------------------------------------------------ */
  function readUsers() {
    try {
      const list = JSON.parse(localStorage.getItem(KEYS.USERS) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function writeUsers(users) {
    localStorage.setItem(KEYS.USERS, JSON.stringify(users));
  }

  function readSessionRecord() {
    try {
      const fromLocal = localStorage.getItem(KEYS.SESSION);
      if (fromLocal) return JSON.parse(fromLocal);
      const fromSession = sessionStorage.getItem(KEYS.SESSION);
      if (fromSession) return JSON.parse(fromSession);
      return null;
    } catch (_) {
      return null;
    }
  }

  function writeSessionRecord(record, remember) {
    localStorage.removeItem(KEYS.SESSION);
    sessionStorage.removeItem(KEYS.SESSION);
    if (!record) return;
    const raw = JSON.stringify(record);
    if (remember) localStorage.setItem(KEYS.SESSION, raw);
    else sessionStorage.setItem(KEYS.SESSION, raw);
  }

  function getServerToken() {
    return localStorage.getItem(KEYS.SERVER_TOKEN) || sessionStorage.getItem(KEYS.SERVER_TOKEN) || '';
  }

  function getServerUserCache() {
    try {
      const raw = localStorage.getItem(KEYS.SERVER_USER) || sessionStorage.getItem(KEYS.SERVER_USER);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveServerAuth(token, user, remember = true) {
    clearServerAuth();
    if (!token || !user) return;
    const store = remember ? localStorage : sessionStorage;
    store.setItem(KEYS.SERVER_TOKEN, token);
    store.setItem(KEYS.SERVER_USER, JSON.stringify(user));
  }

  function clearServerAuth() {
    localStorage.removeItem(KEYS.SERVER_TOKEN);
    sessionStorage.removeItem(KEYS.SERVER_TOKEN);
    localStorage.removeItem(KEYS.SERVER_USER);
    sessionStorage.removeItem(KEYS.SERVER_USER);
  }

  async function apiRequest(path, options = {}) {
    if (!backendUrl) throw new Error('Backend server is not connected.');
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    const token = getServerToken();
    if (token && !options.skipAuth) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(`${backendUrl}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      data = {};
    }
    if (!res.ok) {
      const msg = data.detail || data.message || `Server error (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function sanitizeUser(u) {
    if (!u) return null;
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role === 'admin' ? 'admin' : 'user',
      status: u.status === 'suspended' ? 'suspended' : 'active',
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt || u.createdAt
    };
  }

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  }

  function formatTimestamp(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '—';
    const datePart = d.toLocaleDateString(undefined, {
      day: '2-digit', month: 'short', year: 'numeric'
    });
    const timePart = d.toLocaleTimeString(undefined, {
      hour: '2-digit', minute: '2-digit', hour12: true
    });
    return `${datePart} • ${timePart}`;
  }

  /* ------------------------------------------------------------
     Public Auth Operations (Dual-Mode)
     ------------------------------------------------------------ */
  function hasAdminAccount() {
    if (isBackendMode()) {
      return serverHasAdminCache === true;
    }
    return readUsers().some(u => u.role === 'admin');
  }

  async function hasAdminAccountAsync() {
    if (!isBackendMode()) return hasAdminAccount();
    try {
      const status = await apiRequest('/api/auth/status', { skipAuth: true });
      serverHasAdminCache = Boolean(status.hasAdmin);
      return serverHasAdminCache;
    } catch (_) {
      return Boolean(serverHasAdminCache);
    }
  }

  function getCurrentUser() {
    if (isBackendMode()) {
      const token = getServerToken();
      const cached = getServerUserCache();
      return token && cached ? sanitizeUser(cached) : null;
    }
    const sess = readSessionRecord();
    if (!sess || !sess.userId) return null;
    const found = readUsers().find(u => u.id === sess.userId);
    if (!found || found.status === 'suspended') {
      writeSessionRecord(null, false);
      return null;
    }
    return sanitizeUser(found);
  }

  async function refreshCurrentUser() {
    if (!isBackendMode()) return getCurrentUser();
    const token = getServerToken();
    if (!token) return null;
    try {
      const data = await apiRequest('/api/auth/me');
      const remember = Boolean(localStorage.getItem(KEYS.SERVER_TOKEN));
      saveServerAuth(token, data.user, remember);
      return sanitizeUser(data.user);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        clearServerAuth();
      }
      return null;
    }
  }

  function listUsers() {
    return readUsers().map(sanitizeUser);
  }

  async function listUsersWithStatsAsync() {
    if (isBackendMode()) {
      const data = await apiRequest('/api/admin/users');
      return { users: (data.users || []).map(sanitizeUser), stats: data.stats || getStats() };
    }
    return { users: listUsers(), stats: getStats() };
  }

  function getStats() {
    const users = readUsers();
    return {
      total: users.length,
      active: users.filter(u => u.status !== 'suspended').length,
      suspended: users.filter(u => u.status === 'suspended').length,
      admins: users.filter(u => u.role === 'admin').length
    };
  }

  function evaluatePasswordStrength(pw) {
    const s = String(pw || '');
    let score = 0;
    if (s.length >= 6) score++;
    if (s.length >= 10) score++;
    if (/[A-Z]/.test(s) && /[a-z]/.test(s)) score++;
    if (/\d/.test(s)) score++;
    if (/[^A-Za-z0-9]/.test(s)) score++;
    if (score <= 1) return { level: 'weak', label: 'Weak', pct: 25 };
    if (score <= 3) return { level: 'fair', label: 'Fair', pct: 60 };
    return { level: 'strong', label: 'Strong', pct: 100 };
  }

  async function registerUser({ name, email, password, confirmPassword, role = 'user', remember = true, autoLogin = true }) {
    const cleanName = String(name || '').trim();
    const cleanEmail = normalizeEmail(email);
    const pw = String(password || '');
    const cpw = String(confirmPassword !== undefined ? confirmPassword : password);

    if (cleanName.length < 2) throw new Error('Please enter your full name (at least 2 characters).');
    if (!isValidEmail(cleanEmail)) throw new Error('Please enter a valid email address.');
    if (pw.length < 6) throw new Error('Password must be at least 6 characters long.');
    if (pw !== cpw) throw new Error('Passwords do not match.');

    if (isBackendMode()) {
      const data = await apiRequest('/api/auth/register', {
        method: 'POST',
        body: { name: cleanName, email: cleanEmail, password: pw, role, remember, autoLogin }
      });
      if (role === 'admin') serverHasAdminCache = true;
      if (autoLogin && data.token) saveServerAuth(data.token, data.user, remember);
      return sanitizeUser(data.user);
    }

    const users = readUsers();
    if (users.some(u => u.email === cleanEmail)) {
      throw new Error('An account with this email already exists.');
    }

    const active = getCurrentUser();
    let finalRole = 'user';
    if (role === 'admin') {
      if (!hasAdminAccount() || (active && active.role === 'admin')) {
        finalRole = 'admin';
      } else {
        throw new Error('Only an existing admin can create another admin account.');
      }
    }

    const salt = randomSalt();
    const passwordHash = await hashPassword(pw, salt);
    const nowIso = new Date().toISOString();

    const newUser = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      email: cleanEmail,
      role: finalRole,
      status: 'active',
      salt,
      passwordHash,
      createdAt: nowIso,
      lastLoginAt: nowIso
    };

    users.unshift(newUser);
    writeUsers(users);
    if (autoLogin) {
      writeSessionRecord({ userId: newUser.id, role: newUser.role, loginAt: nowIso }, remember);
    }
    return sanitizeUser(newUser);
  }

  async function login({ email, password, expectedRole = null, remember = true }) {
    const cleanEmail = normalizeEmail(email);
    const pw = String(password || '');

    if (!isValidEmail(cleanEmail)) throw new Error('Please enter a valid email address.');
    if (!pw) throw new Error('Please enter your password.');

    if (isBackendMode()) {
      const data = await apiRequest('/api/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: { email: cleanEmail, password: pw, expectedRole, remember }
      });
      saveServerAuth(data.token, data.user, remember);
      return sanitizeUser(data.user);
    }

    const users = readUsers();
    const idx = users.findIndex(u => u.email === cleanEmail);
    if (idx === -1) throw new Error('Invalid email or password.');

    const user = users[idx];
    const attemptHash = await hashPassword(pw, user.salt);
    if (attemptHash !== user.passwordHash) {
      throw new Error('Invalid email or password.');
    }
    if (expectedRole === 'admin' && user.role !== 'admin') {
      throw new Error('This account does not have Administrator privileges. Please use User Login.');
    }
    if (user.status === 'suspended') {
      throw new Error('This account has been suspended by an administrator.');
    }

    user.lastLoginAt = new Date().toISOString();
    users[idx] = user;
    writeUsers(users);
    writeSessionRecord({ userId: user.id, role: user.role, loginAt: user.lastLoginAt }, remember);
    return sanitizeUser(user);
  }

  function logout() {
    if (isBackendMode()) clearServerAuth();
    else writeSessionRecord(null, false);
  }

  async function updateProfileName(newName) {
    const clean = String(newName || '').trim();
    if (clean.length < 2) throw new Error('Display name must be at least 2 characters.');

    if (isBackendMode()) {
      const data = await apiRequest('/api/auth/me', {
        method: 'PATCH',
        body: { name: clean }
      });
      const remember = Boolean(localStorage.getItem(KEYS.SERVER_TOKEN));
      saveServerAuth(getServerToken(), data.user, remember);
      return sanitizeUser(data.user);
    }

    const cur = getCurrentUser();
    if (!cur) throw new Error('Please sign in first.');
    const users = readUsers();
    const idx = users.findIndex(u => u.id === cur.id);
    if (idx === -1) throw new Error('Account not found.');
    users[idx].name = clean;
    writeUsers(users);
    return sanitizeUser(users[idx]);
  }

  async function changePassword({ currentPassword, newPassword, confirmPassword }) {
    const curPw = String(currentPassword || '');
    const newPw = String(newPassword || '');
    const confPw = String(confirmPassword || '');
    if (!curPw) throw new Error('Please enter your current password.');
    if (newPw.length < 6) throw new Error('New password must be at least 6 characters.');
    if (newPw !== confPw) throw new Error('New passwords do not match.');

    if (isBackendMode()) {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: curPw, newPassword: newPw }
      });
      return true;
    }

    const cur = getCurrentUser();
    if (!cur) throw new Error('Please sign in first.');
    const users = readUsers();
    const idx = users.findIndex(u => u.id === cur.id);
    if (idx === -1) throw new Error('Account not found.');
    const checkHash = await hashPassword(curPw, users[idx].salt);
    if (checkHash !== users[idx].passwordHash) {
      throw new Error('Current password is incorrect.');
    }
    const newSalt = randomSalt();
    users[idx].salt = newSalt;
    users[idx].passwordHash = await hashPassword(newPw, newSalt);
    writeUsers(users);
    return true;
  }

  /* ------------------------------------------------------------
     Admin Management Operations (Dual-Mode)
     ------------------------------------------------------------ */
  function requireAdminLocal() {
    const cur = getCurrentUser();
    if (!cur || cur.role !== 'admin') throw new Error('Administrator sign-in required.');
    return cur;
  }

  async function toggleUserStatus(userId, currentStatus) {
    if (isBackendMode()) {
      const nextStatus = currentStatus === 'suspended' ? 'active' : 'suspended';
      const data = await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: { status: nextStatus }
      });
      return sanitizeUser(data.user);
    }
    const admin = requireAdminLocal();
    if (admin.id === userId) throw new Error('You cannot suspend your own admin account.');
    const users = readUsers();
    const target = users.find(u => u.id === userId);
    if (!target) throw new Error('User not found.');
    target.status = target.status === 'suspended' ? 'active' : 'suspended';
    writeUsers(users);
    return sanitizeUser(target);
  }

  async function toggleUserRole(userId, currentRole) {
    if (isBackendMode()) {
      const nextRole = currentRole === 'admin' ? 'user' : 'admin';
      const data = await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: { role: nextRole }
      });
      return sanitizeUser(data.user);
    }
    const admin = requireAdminLocal();
    if (admin.id === userId) throw new Error('You cannot remove your own admin role.');
    const users = readUsers();
    const target = users.find(u => u.id === userId);
    if (!target) throw new Error('User not found.');
    target.role = target.role === 'admin' ? 'user' : 'admin';
    writeUsers(users);
    return sanitizeUser(target);
  }

  async function deleteUser(userId) {
    if (isBackendMode()) {
      await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
      return true;
    }
    const admin = requireAdminLocal();
    if (admin.id === userId) throw new Error('You cannot delete your own active admin account.');
    const users = readUsers();
    const next = users.filter(u => u.id !== userId);
    if (next.length === users.length) throw new Error('User not found.');
    writeUsers(next);
    return true;
  }

  /* ------------------------------------------------------------
     Server History Sync Helpers (only active in Server Mode)
     ------------------------------------------------------------ */
  async function fetchServerHistory() {
    if (!isBackendMode() || !getServerToken()) return null;
    const data = await apiRequest('/api/history');
    return Array.isArray(data.items) ? data.items : [];
  }

  async function pushServerHistory(item) {
    if (!isBackendMode() || !getServerToken()) return null;
    const data = await apiRequest('/api/history', {
      method: 'POST',
      body: {
        title: item.title,
        category: item.category,
        source: item.source,
        format: item.format,
        sizeText: item.sizeText,
        url: item.url || '',
        timestampText: item.timestampText || ''
      }
    });
    return data.item || null;
  }

  async function bulkDeleteServerHistory(ids) {
    if (!isBackendMode() || !getServerToken() || !ids.length) return;
    await apiRequest('/api/history/bulk-delete', {
      method: 'POST',
      body: { ids }
    });
  }

  return {
    setBackend,
    isBackendMode,
    getAuthModeLabel,
    hasAdminAccount,
    hasAdminAccountAsync,
    getCurrentUser,
    refreshCurrentUser,
    listUsers,
    listUsersWithStatsAsync,
    getStats,
    evaluatePasswordStrength,
    registerUser,
    login,
    logout,
    updateProfileName,
    changePassword,
    toggleUserStatus,
    toggleUserRole,
    deleteUser,
    fetchServerHistory,
    pushServerHistory,
    bulkDeleteServerHistory,
    formatTimestamp
  };
})();
