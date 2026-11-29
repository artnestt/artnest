/* ============================================================
   ARTNEST — Cloud Sync Layer (offline-first)
   ------------------------------------------------------------
   Bridges the existing localStorage-based platform to the
   ARTNEST API so that:
     • accounts & logins work from ANY device
     • every student's au_* state is mirrored to the server
     • public profiles (name/photo) are shared platform-wide
   If the API is unreachable the platform keeps working exactly
   as before (pure localStorage). Nothing here is required for
   the UI to render.
   ============================================================ */
(function () {
  'use strict';
  if (window.__ARTNEST_SYNC_LOADED) return;
  window.__ARTNEST_SYNC_LOADED = true;

  var API = (window.ARTNEST_API_BASE || '').replace(/\/$/, '');
  var TOKEN_KEY = 'artnest_api_token';
  var ACC_KEY = 'artnest_accounts_v1';
  var SESSION_KEY = 'artnest_session';
  var SHARED = { artnest_gallery_meta_v1: 1, artnest_settings_v1: 1, fanoon_platform_settings_v1: 1 };
  var AU_RE = /^au_[a-z0-9_]+$/i;

  var online = false;          // API reachable?
  var hydrating = false;       // suppress echo while pulling server state
  var pending = {};            // keys waiting to be pushed
  var timer = null;
  var booted = false;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function jget(k, d) { try { var v = JSON.parse(lsGet(k)); return v == null ? d : v; } catch (e) { return d; } }

  function token() { return lsGet(TOKEN_KEY) || ''; }
  function setToken(t) { if (t) lsSet(TOKEN_KEY, t); else lsDel(TOKEN_KEY); }

  /* A 401 only means "your token is dead" when the request actually carried
     one. NO_TOKEN means the call went out with no Authorization header at
     all (a boot race, an offline retry, a tab restoring mid-write) — in that
     case the stored token is still perfectly good and must be kept.
     SESSION_KICKED is handled separately by handleKicked(). */
  function tokenDead(e) {
    if (!e || e.status !== 401) return false;
    var code = e.data && e.data.code;
    return code !== 'NO_TOKEN' && code !== 'SESSION_KICKED';
  }

  /* ---------- device identity (single active session) ---------- */
  /* A stable per-browser id. Sent on login/register so the server can
     bind the account to this device and revoke every other one. */
  function deviceId() {
    var id = lsGet('artnest_device_id');
    if (!id) {
      id = 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      lsSet('artnest_device_id', id);
    }
    return id;
  }
  window.__ARTNEST_DEVICE_ID = deviceId;

  /* Called when the server says this token is dead because another
     device logged in. Clears everything and bounces to the landing
     page with the "kicked" notice. */
  var kickedHandled = false;
  function handleKicked(msg) {
    if (kickedHandled) return;
    kickedHandled = true;
    try {
      lsDel(TOKEN_KEY);
      lsDel(SESSION_KEY);
      lsDel('artnest_active_session');
      lsSet('artnest_kicked_msg', msg || 'تم تسجيل الدخول لحسابك من جهاز آخر، فتم إنهاء الجلسة على هذا الجهاز.');
    } catch (e) {}
    try {
      var here = location.pathname.split('/').pop() || 'index.html';
      if (here === 'platform.html') {
        location.replace('index.html?kicked=1');
      } else if (!/[?&]kicked=1/.test(location.search)) {
        /* إحنا أصلاً على صفحة الهبوط — منعيدش تحميلها، بنعرض التنبيه بس */
        location.replace('index.html?kicked=1');
      }
    } catch (e) {}
  }
  window.__ARTNEST_HANDLE_KICKED = handleKicked;

  function api(path, opts) {
    opts = opts || {};
    var headers = opts.headers || {};
    headers['Content-Type'] = 'application/json';
    var t = token();
    /* Admin calls use the admin token; everything else uses the student one.
       Publishing shared content (PUT /api/content) is an admin-only action,
       so it must carry the admin token too — otherwise the server rejects it
       with 403 and the admin dashboard silently never reaches the students. */
    if (opts.admin || String(path).indexOf('/api/admin/') === 0) {
      t = lsGet('artnest_admin_token') || '';
    } else if (opts.as === 'lecturer') {
      t = lsGet('artnest_lecturer_token') || '';
    } else if (opts.as === 'admin') {
      t = lsGet('artnest_admin_token') || '';
    } else if (opts.as === 'auto') {
      /* anyAuth endpoints (posts/likes/comments/notifications) accept a
         student, admin or lecturer token. Pick whichever identity this
         browser currently holds, admin first so staff actions are
         attributed to the staff account. */
      t = lsGet('artnest_admin_token') || lsGet('artnest_lecturer_token') || token();
    }
    if (t) headers['Authorization'] = 'Bearer ' + t;
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store'
    }).then(function (r) {
      return r.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = { raw: txt }; }
        if (!r.ok) {
          /* Any authenticated call can reveal that we were kicked. */
          if (r.status === 401 && data && data.code === 'SESSION_KICKED') {
            handleKicked(data.error);
          }
          var err = new Error((data && (data.error || data.message)) || ('HTTP ' + r.status));
          err.status = r.status; err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  /* ---------- public profile directory (for avatars everywhere) ---------- */
  function mergePublicAccounts(list) {
    if (!Array.isArray(list) || !list.length) return 0;
    var accs = jget(ACC_KEY, []);
    if (!Array.isArray(accs)) accs = [];
    var byEmail = {};
    accs.forEach(function (a) { if (a && a.email) byEmail[String(a.email).toLowerCase()] = a; });
    var changed = 0;
    list.forEach(function (p) {
      if (!p || !p.email) return;
      var key = String(p.email).toLowerCase();
      var a = byEmail[key];
      if (!a) {
        a = { id: 'srv_' + key, name: p.name || 'طالب', email: p.email, phone: p.phone || '',
              gov: p.gov || '', pass: '', email2: p.backup || '', backup: p.backup || '',
              sid: p.sid || '', photo: p.photo || '', level: p.level || '',
              createdAt: new Date().toISOString(), _remote: true };
        accs.push(a); byEmail[key] = a; changed++;
      } else {
        var dirty = false;
        ['name', 'photo', 'sid', 'gov', 'level', 'backup'].forEach(function (f) {
          if (p[f] && a[f] !== p[f]) { a[f] = p[f]; dirty = true; }
        });
        if (dirty) changed++;
      }
    });
    if (changed) {
      lsSet(ACC_KEY, JSON.stringify(accs));
      try { window.__syncAvatarEverywhere && window.__syncAvatarEverywhere(); } catch (e) {}
    }
    return changed;
  }

  function refreshDirectory() {
    return api('/api/accounts/public').then(function (d) {
      return mergePublicAccounts(d && d.accounts);
    }).catch(function () { return 0; });
  }

  /* ---------- shared reviews (visible on every device) ---------- */
  var REV_KEY = 'artnest_reviews_v1';
  var REV_SYNCED = 'artnest_reviews_synced_v1';
  var pullingReviews = false;
  var revTimer = null;

  function syncedSet() {
    var a = jget(REV_SYNCED, []);
    return Array.isArray(a) ? a : [];
  }
  function markSynced(key) {
    var a = syncedSet();
    if (a.indexOf(key) === -1) { a.push(key); if (a.length > 4000) a = a.slice(-4000); lsSet(REV_SYNCED, JSON.stringify(a)); }
  }
  function revKey(r) {
    return String((r && (r.email || r.sid)) || '').toLowerCase() + '|' + String((r && r.text) || '').trim().slice(0, 60);
  }

  function renderReviews() {
    /* Rebuild the landing carousel source first (maps reviews -> voice cards
       with photos), then let each renderer repaint from that source. */
    try { window.__ARTNEST_PUBLISH_EXTRA_REVIEWS && window.__ARTNEST_PUBLISH_EXTRA_REVIEWS(); } catch (e) {}
    try { window.__ARTNEST_RENDER_LANDING_REVIEWS && window.__ARTNEST_RENDER_LANDING_REVIEWS(); } catch (e) {}
    try { window.__stuRenderReviews && window.__stuRenderReviews(); } catch (e) {}
    try { window.__ARTNEST_REFRESH_REVIEWS && window.__ARTNEST_REFRESH_REVIEWS(); } catch (e) {}
    try { window.startFooterReviewStrip && window.startFooterReviewStrip(); } catch (e) {}
    try { window.__syncAvatarEverywhere && window.__syncAvatarEverywhere(); } catch (e) {}
  }

  /* Who is signed in on this browser? Email first, student number as backup. */
  function currentIdentity() {
    var s = jget(SESSION_KEY, null) || {};
    var p = jget('au_profile', null) || {};
    return {
      email: String(s.email || p.email || '').toLowerCase(),
      sid: String(s.sid || p.sid || '')
    };
  }

  // Push any locally-created review that hasn't reached the server yet.
  function syncOutgoingReviews(raw) {
    if (!online || !token()) return;
    var list;
    try { list = JSON.parse(raw); } catch (e) { return; }
    if (!Array.isArray(list)) return;
    var done = syncedSet();
    var me = currentIdentity();
    list.forEach(function (r) {
      if (!r || r.approved === false) return;
      var re = String(r.email || '').toLowerCase();
      var rs = String(r.sid || '');
      var mine = (me.email && re === me.email) || (me.sid && rs === me.sid);
      if (!mine) return;                          // never push someone else's review
      var k = revKey(r);
      if (done.indexOf(k) !== -1) return;
      var stars = Math.max(1, Math.min(5, Number(r.stars) || 5));
      api('/api/reviews', { method: 'POST', body: { text: String(r.text || ''), stars: stars, role: r.role || 'طالب في ARTNEST' } })
        .then(function () { markSynced(k); })
        .catch(function () {});
    });
  }

  function pullReviews() {
    if (!online || pullingReviews) return Promise.resolve();
    pullingReviews = true;
    return api('/api/reviews?limit=200').then(function (d) {
      var server = (d && d.reviews) || [];
      if (!server.length) { pullingReviews = false; return; }
      var list = jget(REV_KEY, []);
      if (!Array.isArray(list)) list = [];
      var have = {};
      list.forEach(function (r) { if (r) have[revKey(r)] = 1; });
      var added = 0;
      server.forEach(function (r) {
        var k = revKey(r);
        markSynced(k);
        if (have[k]) return;
        list.push({
          id: r.id, name: r.name, email: r.email || '', sid: r.sid || '',
          role: r.role || 'طالب في ARTNEST', photo: r.photo || '', text: r.text,
          stars: r.stars, approved: true, featured: !!r.featured, at: r.at || Date.now()
        });
        have[k] = 1; added++;
      });
      pullingReviews = false;
      if (added) lsSet(REV_KEY, JSON.stringify(list));
      renderReviews();
    }).catch(function () { pullingReviews = false; });
  }

  /* ---------- state mirror ---------- */
  /* A key may arrive already namespaced per-account (au_wallet__u1abc2).
     We always sync the BASE key so the server keeps one row per account,
     and we write back through the namespacing layer locally. */
  function baseKey(k) {
    if (typeof k !== 'string') return k;
    var i = k.indexOf('__u');
    return i > 0 ? k.slice(0, i) : k;
  }

  function isSyncKey(k) {
    if (typeof k !== 'string') return false;
    if (k.indexOf('artnest_conflict_backup_') === 0) return false;
    var b = baseKey(k);
    return AU_RE.test(b) || SHARED[b] === 1;
  }

  /* The server may hand back either a raw string (the normal case, because
     /api/state stores what localStorage held) or a parsed object (wallet
     credit writes a wallet object directly). Normalise both to the exact
     string localStorage expects, and never let a null wipe real data. */
  function toLocalString(v) {
    if (v == null) return null;
    if (typeof v === 'string') return v === 'null' ? null : v;
    try { return JSON.stringify(v); } catch (e) { return null; }
  }

  function queuePush(k, v) {
    if (!online || hydrating || !token()) return;
    if (!isSyncKey(k)) return;
    pending[baseKey(k)] = v;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 900);
  }

  function flush() {
    timer = null;
    if (!online || !token()) return;
    var items = pending; pending = {};
    var keys = Object.keys(items);
    if (!keys.length) return;
    api('/api/state', { method: 'PUT', body: { items: items } }).catch(function (e) {
      keys.forEach(function (k) { if (!(k in pending)) pending[k] = items[k]; });
      if (tokenDead(e)) setToken('');
    });
  }

  function hydrateState() {
    if (!online || !token()) return Promise.resolve();
    return api('/api/state').then(function (d) {
      var items = (d && d.items) || {};
      hydrating = true;
      var changed = 0;
      Object.keys(items).forEach(function (k) {
        if (!isSyncKey(k)) return;
        var serverVal = toLocalString(items[k]);
        if (serverVal == null) return;               /* never overwrite with null */
        var base = baseKey(k);
        var localVal = lsGet(base);
        if (localVal == null || localVal === 'null') {
          lsSet(base, serverVal); changed++;
        } else if (localVal !== serverVal) {
          try { lsSet('artnest_conflict_backup_' + base + '_' + Date.now(), localVal); } catch (e) {}
          lsSet(base, serverVal); changed++;
        }
      });
      hydrating = false;
      try { window.__syncAvatarEverywhere && window.__syncAvatarEverywhere(); } catch (e) {}
      /* Let the page re-read its in-memory copies (wallet, profile, ...) */
      if (changed) {
        try { window.dispatchEvent(new CustomEvent('artnest:hydrated', { detail: { changed: changed } })); } catch (e) {}
      }
    }).catch(function (e) {
      hydrating = false;
      if (tokenDead(e)) setToken('');
    });
  }

  /* ---------- patch Storage so every au_* write is mirrored ---------- */
  function patchStorage() {
    try {
      if (Storage.prototype.setItem.__artnestSync) return;
      var prevSet = Storage.prototype.setItem;
      var prevRem = Storage.prototype.removeItem;
      Storage.prototype.setItem = function (k, v) {
        var r = prevSet.call(this, k, v);
        try {
          if (this === window.localStorage) {
            if (k === REV_KEY) {
              if (!pullingReviews) {
                if (revTimer) clearTimeout(revTimer);
                revTimer = setTimeout(function () { syncOutgoingReviews(lsGet(REV_KEY)); }, 1200);
              }
            } else {
              queuePush(k, String(v));
            }
          }
        } catch (e) {}
        return r;
      };
      Storage.prototype.setItem.__artnestSync = true;
      Storage.prototype.removeItem = function (k) {
        var r = prevRem.call(this, k);
        try {
          if (this === window.localStorage && isSyncKey(k) && online && token()) {
            api('/api/state/' + encodeURIComponent(baseKey(k)), { method: 'DELETE' }).catch(function () {});
          }
        } catch (e) {}
        return r;
      };
    } catch (e) {}
  }

  /* ---------- local account upsert from an API user ---------- */
  function upsertLocalAccount(user, pass) {
    if (!user || !user.email) return null;
    var accs = jget(ACC_KEY, []);
    if (!Array.isArray(accs)) accs = [];
    var email = String(user.email).toLowerCase();
    var a = null;
    for (var i = 0; i < accs.length; i++) {
      if (accs[i] && String(accs[i].email || '').toLowerCase() === email) { a = accs[i]; break; }
    }
    if (!a) {
      a = { id: user.id || ('srv_' + email), createdAt: new Date().toISOString() };
      accs.push(a);
    }
    a.name = user.name || a.name || 'طالب';
    a.email = user.email;
    a.phone = user.phone || a.phone || '';
    a.gov = user.gov || a.gov || '';
    a.sid = user.sid || a.sid || '';
    a.backup = user.backup || a.backup || '';
    a.photo = user.photo || a.photo || '';
    a.level = user.level || a.level || '';
    if (pass != null) a.pass = pass;
    if (!a.pass) a.pass = '';
    lsSet(ACC_KEY, JSON.stringify(accs));
    return a;
  }

  function startSession(user) {
    lsSet(SESSION_KEY, JSON.stringify({ email: user.email, name: user.name, sid: user.sid, at: Date.now() }));
    try { localStorage.setItem('fanoon_mode', 'student'); localStorage.removeItem('fanoon_admin_session'); } catch (e) {}
  }

  /* Mark this device as the account's current one, locally, so the
     in-page guard in platform.html agrees with the server. */
  function claimLocal(email) {
    try {
      var em = String(email || '').toLowerCase();
      if (!em) return;
      lsSet('artnest_active_session', JSON.stringify({ email: em, deviceId: deviceId(), at: Date.now() }));
    } catch (e) {}
  }

  /* ---------- liveness poll ---------- */
  /* A device that is sitting idle never makes a request, so it would
     never learn it was kicked. A tiny ping every 45s keeps it honest.
     2000 students / 45s ≈ 44 req/s — negligible. */
  var pingTimer = null;
  function startPing() {
    if (pingTimer) return;
    var tick = function () {
      if (!token()) return;
      api('/api/session/ping').catch(function (e) {
        if (e && e.status === 401 && e.data && e.data.code === 'SESSION_KICKED') {
          /* handleKicked already fired inside api() */
        }
      });
    };
    setTimeout(tick, 8000);
    pingTimer = setInterval(tick, 45000);
    try { document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') tick();
    }); } catch (e) {}
  }

  /* ---------- login / register bridge ---------- */
  function apiLogin(email, pass) {
    return api('/api/auth/login', { method: 'POST', body: { email: email, pass: pass, device: deviceId() } })
      .then(function (d) {
        setToken(d.token);
        var a = upsertLocalAccount(d.user, pass);
        startSession(d.user);
        claimLocal(d.user.email);
        startPing();
        setTimeout(function(){ try{ hydrateState(); pullReviews(); }catch(e){} }, 50);
        return a;
      });
  }

  function apiRegister(payload) {
    var body = Object.assign({}, payload, { device: deviceId() });
    return api('/api/auth/register', { method: 'POST', body: body })
      .then(function (d) {
        setToken(d.token);
        var a = upsertLocalAccount(d.user, payload.pass);
        startSession(d.user);
        claimLocal(d.user.email);
        startPing();
        setTimeout(function(){ try{ hydrateState(); pullReviews(); }catch(e){} }, 50);
        return a;
      });
  }

  // Try API login; if the account only exists locally, migrate it to the server.
  function loginOrMigrate(email, pass) {
    return apiLogin(email, pass).catch(function (e) {
      if (e && e.status === 401) {
        var accs = jget(ACC_KEY, []);
        var local = null;
        (Array.isArray(accs) ? accs : []).forEach(function (a) {
          if (a && String(a.email || '').toLowerCase() === String(email).toLowerCase()) local = a;
        });
        if (local && String(local.pass) === String(pass)) {
          return apiRegister({
            name: local.name, email: local.email, phone: local.phone,
            gov: local.gov, pass: pass, backup: local.backup, sid: local.sid
          });
        }
      }
      throw e;
    });
  }

  function showFormError(msg) {
    var el = document.getElementById('loginErr');
    if (el) { el.textContent = msg; el.style.display = 'block'; return; }
    var wz = document.getElementById('wizErr');
    if (wz) { wz.textContent = msg; wz.style.display = 'block'; return; }
    try { if (window.toast) window.toast(msg, 'error'); } catch (e) {}
  }

  function tryAdmin(email, pass) {
    return api('/api/admin/login', { method: 'POST', body: { email: email, pass: pass } })
      .then(function (d) {
        lsSet('artnest_admin_token', d.token);
        lsSet('fanoon_admin_session', email);
        lsSet('fanoon_admin_role', 'owner');
        lsSet('fanoon_admin_name', (d.user && d.user.name) || 'إدارة ARTNEST');
        try { localStorage.removeItem('fanoon_admin_mentor'); localStorage.setItem('fanoon_mode', 'admin'); } catch (e) {}
        return d;
      });
  }

  var ADMIN_EMAILS = ['mohamedaboelezz@artnest.edu', 'rahmaahmed@artnest.edu'];

  function interceptLogin(e) {
    if (!online) return;
    var form = e.target;
    if (!form || form.id !== 'loginForm') return;
    var emailEl = document.getElementById('lEmail');
    var passEl = document.getElementById('lPass');
    var email = String((emailEl && emailEl.value) || '').trim().toLowerCase();
    var pass = String((passEl && passEl.value) || '');
    if (!email || !pass) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var btn = form.querySelector('[type="submit"]');
    if (btn) btn.disabled = true;

    /* Admin accounts go straight to the admin endpoint — the password lives
       only on the server, so there is nothing to check locally. */
    if (ADMIN_EMAILS.indexOf(email) !== -1) {
      tryAdmin(email, pass).then(function () {
        try { if (window.toast) window.toast('أهلاً بيك في لوحة الإدارة — جاري التحويل…'); } catch (x) {}
        setTimeout(function () { location.href = 'platform.html?mode=admin'; }, 500);
      }).catch(function (err) {
        if (btn) btn.disabled = false;
        var st = err && err.status;
        if (st === 401) { showFormError('كلمة مرور الأدمن غلط — جرّب تاني.'); return; }
        if (st === 429) { showFormError('محاولات كتيرة على هذا الحساب — انتظر 15 دقيقة.'); return; }
        showFormError('تعذّر الاتصال بالسيرفر — اتأكد من الإنترنت وجرّب تاني.');
      });
      return;
    }

    /* Lecturers are server accounts too. Try them first: if the e-mail is a
       lecturer the request succeeds and we open the lecturer dashboard; if
       not, we fall through to the normal student login. This is what lets a
       lecturer sign in on a device that has never seen the admin dashboard. */
    function studentLogin() {
      loginOrMigrate(email, pass).then(function () {
        try { if (window.toast) window.toast('\u062a\u0645 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062f\u062e\u0648\u0644 \u2014 \u062c\u0627\u0631\u064a \u0627\u0644\u062a\u062d\u0648\u064a\u0644\u2026'); } catch (x) {}
        setTimeout(function () { location.href = 'platform.html'; }, 500);
      }).catch(function (err) {
        if (btn) btn.disabled = false;
        var st = err && err.status;
        if (st === 401) { showFormError('\u0627\u0644\u0628\u0631\u064a\u062f \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063a\u0644\u0637 \u2014 \u062c\u0631\u0651\u0628 \u062a\u0627\u0646\u064a.'); return; }
        if (st === 429) { showFormError('\u0645\u062d\u0627\u0648\u0644\u0627\u062a \u0643\u062a\u064a\u0631\u0629 \u0639\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u062d\u0633\u0627\u0628 \u2014 \u0627\u0646\u062a\u0638\u0631 15 \u062f\u0642\u064a\u0642\u0629.'); return; }
        showFormError((err && err.message) || '\u062a\u0639\u0630\u0651\u0631 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062f\u062e\u0648\u0644 \u2014 \u062a\u062d\u0642\u0642 \u0645\u0646 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a.');
      });
    }

    lecturerLogin(email, pass).then(function (d) {
      var u = (d && d.user) || {};
      try {
        lsSet('fanoon_admin_session', email);
        lsSet('fanoon_admin_role', 'lecturer');
        lsSet('fanoon_admin_mentor', u.id || '');
        lsSet('fanoon_admin_name', u.name || '\u0645\u062d\u0627\u0636\u0631');
        lsSet('fanoon_mode', 'admin');
        lsSet('artnest_admin_login', '1');
      } catch (x) {}
      try { if (window.toast) window.toast('\u0623\u0647\u0644\u0627\u064b ' + (u.name || '') + ' \u2014 \u062c\u0627\u0631\u064a \u062a\u062d\u0648\u064a\u0644\u0643 \u0644\u0644\u0648\u062d\u0629\u2026'); } catch (x) {}
      setTimeout(function () { location.href = 'platform.html?mode=admin'; }, 500);
    }).catch(function () {
      if (btn) btn.disabled = false;
      studentLogin();
    });
  }

  function interceptRegister(e) {
    if (!online) return;
    var form = e.target;
    if (!form || form.id !== 'joinForm') return;
    function val(id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; }
    var name = val('wzName'), phone = val('wzPhone'), gov = val('wzGov');
    var pass = val('wzPass'), email = val('wzEmail').toLowerCase(), backup = val('wzBackup');
    if (!name || !phone || !pass || !email) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var btn = document.getElementById('wizNext');
    if (btn) btn.disabled = true;
    apiRegister({ name: name, email: email, phone: phone, gov: gov, pass: pass, backup: backup })
      .then(function () {
        try { if (window.toast) window.toast('تم إنشاء حسابك — جاري الدخول…'); } catch (x) {}
        setTimeout(function () { location.href = 'platform.html'; }, 600);
      })
      .catch(function (err) {
        if (btn) btn.disabled = false;
        showFormError((err && err.message) || 'تعذّر إنشاء الحساب.');
      });
  }

  /* ---------- boot ---------- */
  /* صفحة الهبوط (index.html) مش محتاجة أي إدارة جلسة: لو شغّلنا فحص
     /api/me هناك، أي جهاز مطرود هيفضل يعيد تحميل الصفحة في حلقة لا تنتهي
     قبل ما رسالة "تم الدخول من جهاز آخر" تظهر. الجلسة بتُدار في platform.html فقط. */
  function isPlatformPage() {
    try { return /platform\.html$/.test(location.pathname) || /platform\.html/.test(location.pathname); } catch (e) { return true; }
  }

  function boot() {
    if (booted) return; booted = true;
    patchStorage();
    document.addEventListener('submit', interceptLogin, true);
    document.addEventListener('submit', interceptRegister, true);

    api('/api/health').then(function () {
      online = true;
      window.ARTNEST_ONLINE = true;
      if (!isPlatformPage()) {
        /* على صفحة الهبوط: حدّث دليل الحسابات والآراء فقط، بدون أي فحص جلسة */
        refreshDirectory();
        pullReviews().then(renderReviews);
        setTimeout(renderReviews, 1500);
        setInterval(refreshDirectory, 5 * 60 * 1000);
        setInterval(pullReviews, 2 * 60 * 1000);
        return;
      }
      var bootTok = token();
      if (bootTok) {
        api('/api/me').then(function (d) {
          if (d && d.user) { upsertLocalAccount(d.user, null); claimLocal(d.user.email); }
          return hydrateState();
        }).catch(function (e) {
          /* 401 SESSION_KICKED is handled inside api().
             A plain 401 means the token is stale — but ONLY clear it when
             this very request actually carried one and it is still the same
             token. A NO_TOKEN reply means the request went out without an
             Authorization header (e.g. a re-seed/race on boot), and must
             never delete a perfectly good token. */
          if (tokenDead(e) && bootTok && token() === bootTok) setToken('');
        });
        startPing();
      }
      refreshDirectory();
      pullReviews().then(renderReviews);
      setTimeout(renderReviews, 1500);
      setInterval(refreshDirectory, 5 * 60 * 1000);
      setInterval(pullReviews, 2 * 60 * 1000);
    }).catch(function () {
      online = false;
      window.ARTNEST_ONLINE = false;
    });
  }

  /* ---------- admin auth (password lives only on the server) ---------- */
  function adminLogin(email, pass) {
    return api('/api/admin/login', { method: 'POST', body: { email: email, pass: pass } });
  }
  function adminVerify(pass) {
    return api('/api/admin/verify', { method: 'POST', body: { pass: pass } });
  }
  function adminChangePassword(current, next) {
    return api('/api/admin/password', { method: 'POST', body: { current: current, next: next } });
  }

  /* ---------- lecturer accounts (server-backed, any device) ---------- */
  function lecturerLogin(email, pass) {
    return api('/api/auth/lecturer-login', { method: 'POST', body: { email: email, pass: pass } })
      .then(function (d) {
        if (d && d.token) {
          lsSet('artnest_lecturer_token', d.token);
          /* The dashboard publishes through /api/content, which now accepts a
             lecturer token, so the same slot is used for both roles. */
          lsSet('artnest_admin_token', d.token);
        }
        return d;
      });
  }
  function saveLecturer(m) {
    return api('/api/admin/lecturers', { method: 'POST', body: m });
  }
  function listLecturers() {
    return api('/api/admin/lecturers').then(function (d) { return (d && d.lecturers) || []; });
  }
  function deleteLecturer(id) {
    return api('/api/admin/lecturers/' + encodeURIComponent(id), { method: 'DELETE' });
  }
  function lecturerMe() { return api('/api/lecturer/me'); }

  /* ---------- reviews: publish straight to the server ---------- */
  function submitReview(body) {
    return api('/api/reviews', { method: 'POST', body: body });
  }
  function markReviewSynced(r) {
    try { markSynced(revKey(r)); } catch (e) {}
  }

  /* ---------- preview (static-only) admin fallback ----------
     When the site is hosted as pure static files there is no API to check
     the admin password against. So the admin can still sign in from the
     normal login page, we compare a SHA-256 hash of the password — the
     plain password is never stored anywhere. As soon as a real API is
     configured, the server path takes over and this is never used. */
  var PREVIEW_DEFAULT = String(window.ARTNEST_PREVIEW_HASH || '').trim();
  function previewHashKey() { return 'artnest_admin_preview_hash'; }

  function mkErr(status, code) {
    var e = new Error(code || ('HTTP ' + status));
    e.status = status;
    e.data = { code: code };
    return e;
  }

  function sha256(s) {
    if (!(window.crypto && window.crypto.subtle && window.TextEncoder)) {
      return Promise.reject(new Error('no-crypto'));
    }
    var buf = new TextEncoder().encode('artnest::' + String(s || ''));
    return window.crypto.subtle.digest('SHA-256', buf).then(function (d) {
      var b = new Uint8Array(d), out = '';
      for (var i = 0; i < b.length; i++) out += ('0' + b[i].toString(16)).slice(-2);
      return out;
    });
  }

  function previewCheck(pass) {
    return sha256(pass).then(function (h) {
      var stored = lsGet(previewHashKey()) || PREVIEW_DEFAULT;
      if (!stored) return Promise.reject(mkErr(401, 'no-preview-hash'));
      if (h === stored) return { ok: true, preview: true };
      return Promise.reject(mkErr(401, 'bad-pass'));
    });
  }

  function previewSet(pass) {
    return sha256(pass).then(function (h) {
      lsSet(previewHashKey(), h);
      return { ok: true, preview: true };
    });
  }

  /* ---------- shared platform content (admin-published data) ---------- */
  function getContent() {
    return api('/api/content').then(function (d) {
      return d || { rev: 0, db: null };
    });
  }
  function putContent(db, rev) {
    return api('/api/content', { method: 'PUT', body: { db: db, rev: rev }, admin: true });
  }
  function getAdminContent() {
    return api('/api/admin/content').then(function (d) { return d || { rev: 0, db: null }; });
  }
  /* ---------- per-student inbox ---------- */
  function getMessages() { return api('/api/messages').then(function (d) { return (d && d.messages) || []; }); }
  function sendMessage(to, title, body) {
    return api('/api/admin/messages', { method: 'POST', body: { to: to, title: title, body: body } });
  }
  function markMessageRead(id) { return api('/api/messages/' + encodeURIComponent(id) + '/read', { method: 'POST' }); }

  function adminSession() {
    return api('/api/admin/session');
  }

  /* ---------- gallery posts (server-backed, shared across devices) ---------- */
  /* Every like / comment / upload lives in SQLite, so the same post looks
     identical on the student's phone, the lecturer's laptop and the admin
     dashboard. The client keeps its localStorage cache for instant paint,
     but the server is the source of truth. */
  function listPosts(opts) {
    opts = opts || {};
    var q = [];
    if (opts.scope) q.push('scope=' + encodeURIComponent(opts.scope));
    if (opts.limit) q.push('limit=' + encodeURIComponent(opts.limit));
    var qs = q.length ? ('?' + q.join('&')) : '';
    return api('/api/posts' + qs, { as: 'auto' }).then(function (d) { return (d && d.posts) || []; });
  }
  function createPost(body) {
    return api('/api/posts', { method: 'POST', body: body, as: 'auto' });
  }
  function deletePost(id) {
    return api('/api/posts/' + encodeURIComponent(id), { method: 'DELETE', as: 'auto' });
  }
  function likePost(id) {
    return api('/api/posts/' + encodeURIComponent(id) + '/like', { method: 'POST', as: 'auto' });
  }
  function getComments(id) {
    return api('/api/posts/' + encodeURIComponent(id) + '/comments', { as: 'auto' })
      .then(function (d) { return (d && d.comments) || []; });
  }
  function addComment(id, text) {
    return api('/api/posts/' + encodeURIComponent(id) + '/comments', {
      method: 'POST', body: { text: text }, as: 'auto'
    });
  }
  function deleteComment(postId, commentId) {
    return api('/api/posts/' + encodeURIComponent(postId) + '/comments/' + encodeURIComponent(commentId),
      { method: 'DELETE', as: 'auto' });
  }
  function adminPosts(scope) {
    var qs = scope ? ('?scope=' + encodeURIComponent(scope)) : '';
    return api('/api/admin/posts' + qs).then(function (d) { return (d && d.posts) || []; });
  }
  function approvePost(id) {
    return api('/api/admin/posts/' + encodeURIComponent(id) + '/approve', { method: 'POST' });
  }
  function rejectPost(id, reason) {
    return api('/api/admin/posts/' + encodeURIComponent(id) + '/reject', { method: 'POST', body: { reason: reason } });
  }

  /* ---------- notifications (single server-persisted source) ---------- */
  function getNotifications() {
    return api('/api/notifications', { as: 'auto' }).then(function (d) {
      return { notifications: (d && d.notifications) || [], unread: (d && d.unread) || 0 };
    });
  }
  function markNotificationsRead(payload) {
    return api('/api/notifications/read', { method: 'POST', body: payload || { all: true }, as: 'auto' });
  }
  function deleteNotification(id) {
    return api('/api/notifications/' + encodeURIComponent(id), { method: 'DELETE', as: 'auto' });
  }

  /* ---------- admin: student state + wallet ---------- */
  function getAudit() {
    return api('/api/admin/audit').then(function (d) { return (d && d.audit) || []; });
  }

  function adminStudentState(id) {
    return api('/api/admin/student/' + encodeURIComponent(id) + '/state')
      .then(function (d) { return (d && d.items) || {}; });
  }
  function adminCreditWallet(body) {
    return api('/api/admin/wallet/credit', { method: 'POST', body: body });
  }
  function adminStudents(q) {
    var qs = q ? ('?q=' + encodeURIComponent(q)) : '';
    return api('/api/admin/students' + qs).then(function (d) { return (d && d.students) || []; });
  }

  /* ---------- purchases (skills lectures / workshops / products) ---------- */
  function recordPurchase(body) {
    return api('/api/purchases', { method: 'POST', body: body || {} });
  }
  function myPurchases() {
    return api('/api/my/purchases').then(function (d) { return (d && d.purchases) || []; });
  }
  function adminPurchases(kind) {
    var qs = kind ? ('?kind=' + encodeURIComponent(kind)) : '';
    return api('/api/admin/purchases' + qs).then(function (d) { return (d && d.purchases) || []; });
  }

  /* ---------- wallet recharge requests (cross-device) ---------- */
  function listWalletRequests() {
    return api('/api/wallet/requests', { as: 'auto' }).then(function (d) { return (d && d.requests) || []; });
  }
  function createWalletRequest(body) {
    return api('/api/wallet/requests', { method: 'POST', body: body, as: 'auto' });
  }
  function adminWalletSeen(id) {
    return api('/api/admin/wallet/requests/' + encodeURIComponent(id) + '/seen', { method: 'POST' });
  }
  function adminWalletReply(id, body) {
    return api('/api/admin/wallet/requests/' + encodeURIComponent(id) + '/reply', { method: 'POST', body: body });
  }

  window.ARTNEST_SYNC = {
    get online() { return online; },
    listPosts: listPosts,
    createPost: createPost,
    deletePost: deletePost,
    likePost: likePost,
    getComments: getComments,
    addComment: addComment,
    deleteComment: deleteComment,
    adminPosts: adminPosts,
    approvePost: approvePost,
    rejectPost: rejectPost,
    getNotifications: getNotifications,
    markNotificationsRead: markNotificationsRead,
    deleteNotification: deleteNotification,
    getAudit: getAudit,
    adminStudentState: adminStudentState,
    adminCreditWallet: adminCreditWallet,
    adminStudents: adminStudents,
    recordPurchase: recordPurchase,
    myPurchases: myPurchases,
    adminPurchases: adminPurchases,
    listWalletRequests: listWalletRequests,
    createWalletRequest: createWalletRequest,
    adminWalletSeen: adminWalletSeen,
    adminWalletReply: adminWalletReply,
    getContent: getContent,
    getAdminContent: getAdminContent,
    getMessages: getMessages,
    sendMessage: sendMessage,
    markMessageRead: markMessageRead,
    putContent: putContent,
    adminSession: adminSession,
    login: loginOrMigrate,
    register: apiRegister,
    hydrate: hydrateState,
    refreshDirectory: refreshDirectory,
    pullReviews: pullReviews,
    flush: flush,
    adminLogin: adminLogin,
    lecturerLogin: lecturerLogin,
    saveLecturer: saveLecturer,
    listLecturers: listLecturers,
    deleteLecturer: deleteLecturer,
    lecturerMe: lecturerMe,
    previewCheck: previewCheck,
    previewSet: previewSet,
    apiConfigured: !!API,
    adminVerify: adminVerify,
    adminChangePassword: adminChangePassword,
    submitReview: submitReview,
    markReviewSynced: markReviewSynced,
    logout: function () {
      /* Best-effort server release, then clear locally. */
      try {
        if (token()) api('/api/session/logout', { method: 'POST' }).catch(function () {});
      } catch (e) {}
      setToken('');
      try { localStorage.removeItem('artnest_active_session'); } catch (e) {}
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
