/* ============================================================
   ARTNEST — Landing auth / registration wizard / password reset
   / reviews bridge.  Shared storage with platform.html
   ============================================================ */
(function () {
  'use strict';

  var ACCOUNTS_KEY = 'artnest_accounts_v1';
  var SESSION_KEY = 'artnest_session';
  var REVIEWS_KEY = 'artnest_reviews_v1';
  var SETTINGS_KEY = 'artnest_settings_v1';
  var ADMIN_DB_KEY = 'fanoon_admin_db_v3';
  var ADMIN_EMAILS = ['mohamedaboelezz@artnest.edu', 'rahmaahmed@artnest.edu'];
  /* SECURITY: no admin password is shipped in client code. Admin sign-in
     goes through the server (/api/admin/login) where the bcrypt hash lives. */
  var ADMIN_RESET_EMAIL = 'aboelezzm478@gmail.com';
  var DOMAIN = '@artnest.edu';

  var PASS_REQUESTS_KEY = 'artnest_pass_requests_v1';

  var GOVERNORATES = ['القاهرة','الجيزة','الإسكندرية','الدقهلية','الشرقية','المنوفية','القليوبية','البحيرة','الغربية','بورسعيد','دمياط','الإسماعيلية','السويس','كفر الشيخ','الفيوم','بني سويف','المنيا','أسيوط','سوهاج','قنا','الأقصر','أسوان','البحر الأحمر','الوادي الجديد','مطروح','شمال سيناء','جنوب سيناء'];

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function read(key, fallback) { try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; } }
  function write(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; } }
  function uid(p) { return (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  /* one active device per account: claim on every successful login */
  function claimActiveDevice(email) {
    try {
      var em = String(email || '').toLowerCase();
      if (!em) return;
      var did = localStorage.getItem('artnest_device_id');
      if (!did) { did = 'dev_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); localStorage.setItem('artnest_device_id', did); }
      localStorage.setItem('artnest_active_session', JSON.stringify({ email: em, deviceId: did, at: Date.now() }));
      var devs = read('artnest_devices_v1', []);
      if (!Array.isArray(devs)) devs = [];
      devs.forEach(function (d) {
        if (d && String(d.email || '').toLowerCase() === em) { d.current = (d.id === did); d.revoked = (d.id !== did); }
      });
      write('artnest_devices_v1', devs);
    } catch (e) {}
  }
  function toast(msg, kind) {
    var t = document.getElementById('toast');
    if (!t) { try { console.log(msg); } catch (e) {} return; }
    t.textContent = msg;
    t.classList.toggle('is-error', kind === 'error');
    t.classList.add('is-visible');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('is-visible'); }, 3600);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------------- accounts ---------------- */
  function accounts() { var a = read(ACCOUNTS_KEY, []); return Array.isArray(a) ? a : []; }
  function saveAccounts(a) { write(ACCOUNTS_KEY, a); }
  function findAccount(email) {
    email = String(email || '').trim().toLowerCase();
    return accounts().filter(function (x) { return String(x.email || '').toLowerCase() === email; })[0] || null;
  }
  function genStudentNo() {
    // ARTNEST + random digits, unique per student.
    var used = {};
    accounts().forEach(function (a) { if (a && a.sid) used[String(a.sid)] = 1; });
    try {
      var db = adminDB();
      if (db && Array.isArray(db.students)) db.students.forEach(function (s) { if (s && s.sid) used[String(s.sid)] = 1; });
    } catch (e) {}
    var n, guard = 0;
    do {
      n = 'ARTNEST' + String(Math.floor(100000 + Math.random() * 900000));
      guard++;
    } while (used[n] && guard < 500);
    return n;
  }

  /* ---------------- admin DB sync ---------------- */
  function adminDB() {
    var db = read(ADMIN_DB_KEY, null);
    if (!db || typeof db !== 'object') return null;
    return db;
  }
  function syncStudentToAdmin(acc) {
    try {
      var db = adminDB();
      if (!db) return false; // platform seeds its own DB on first open
      if (!Array.isArray(db.students)) db.students = [];
      var rec = db.students.filter(function (s) {
        return (s.email && String(s.email).toLowerCase() === acc.email.toLowerCase()) || (s.sid && s.sid === acc.sid);
      })[0];
      var payload = {
        id: rec && rec.id ? rec.id : uid('stu'),
        name: acc.name,
        init: (acc.name || 'ط').trim().charAt(0),
        level: 'إعدادي · الفرقة الأولى',
        email: acc.email,
        backup: acc.backup || '',
        phone: acc.phone || '',
        gov: acc.gov || '',
        sid: acc.sid,
        works: rec ? (rec.works || 0) : 0,
        likes: rec ? (rec.likes || 0) : 0,
        balance: rec ? (rec.balance || 0) : 0,
        status: rec ? (rec.status || 'نشط') : 'نشط',
        joined: rec ? (rec.joined || String(new Date().getFullYear())) : String(new Date().getFullYear()),
        notes: rec ? (rec.notes || '') : 'حساب جديد من صفحة الانضمام',
        password: acc.pass,
        photo: acc.photo || (rec && rec.photo) || ''
      };
      if (rec) { Object.keys(payload).forEach(function (k) { rec[k] = payload[k]; }); }
      else db.students.push(payload);
      write(ADMIN_DB_KEY, db);
      return true;
    } catch (e) { return false; }
  }
  function syncPasswordToAdmin(acc) {
    try {
      var db = adminDB(); if (!db || !Array.isArray(db.students)) return;
      var rec = db.students.filter(function (s) { return s.email && String(s.email).toLowerCase() === acc.email.toLowerCase(); })[0];
      if (rec) { rec.password = acc.pass; write(ADMIN_DB_KEY, db); }
    } catch (e) {}
  }

  /* ---------------- profile bridge ---------------- */
  function auSid(email) {
    var e = String(email || '').toLowerCase(), h = 0;
    for (var i = 0; i < e.length; i++) { h = (h * 31 + e.charCodeAt(i)) | 0; }
    return 'u' + Math.abs(h).toString(36);
  }
  /* تصفير كامل لبيانات الحساب الجديد — كل حاجة تبدأ من الصفر
     ومفصولة تمامًا عن أي حساب تاني على نفس المتصفح */
  function resetAccountData(email) {
    var suf = '__' + auSid(email);
    var KEYS = ['au_profile','au_orders','au_wallet','au_lecture_buys','au_results','au_notifs','au_notif','au_uploads','au_tasks','au_purchase_ledger','au_privacy','au_exam_results','au_exam_opened','au_skills_owned','au_msgcards_seen','au_exam_inprogress','au_cart_v1','au_bookings'];
    try { KEYS.forEach(function (k) { localStorage.removeItem(k + suf); }); } catch (e) {}
    /* امسح أي بقايا غير معزولة ممكن تتسرّب للحساب الجديد */
    try { KEYS.forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {}
    try { sessionStorage.removeItem('fanoon_imp_snap'); sessionStorage.removeItem('fanoon_imp_name'); } catch (e) {}
  }
  function pushProfile(acc) {
    /* write to this account's private namespace so profiles never mix */
    var pkey = 'au_profile__' + auSid(acc.email);
    var p = read(pkey, null);
    /* حساب جديد أو ملف مش موجود: نبدأ من الصفر — ممنوع نرث بيانات حساب تاني */
    if (!p || typeof p !== 'object') { p = {}; }
    try { localStorage.removeItem('au_profile'); } catch (e) {}
    p.name = acc.name; p.email = acc.email; p.phone = acc.phone || ''; p.sid = acc.sid;
    p.gov = acc.gov || ''; p.backup = acc.backup || ''; p.level = p.level || 'إعدادي · الفرقة الأولى';
    p.photo = acc.photo || p.photo || '';
    if (!p.secret) p.secret = 'SK' + Math.random().toString(36).slice(2, 8).toUpperCase();
    write(pkey, p);
    /* propagate the photo to every surface that already rendered */
    try { setTimeout(function () { window.__syncAvatarEverywhere && window.__syncAvatarEverywhere(); }, 0); } catch (e) {}
  }

  /* ---------------- validation ---------------- */
  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }
  function normPhone(v) { return String(v || '').replace(/[^\d]/g, ''); }
  function phoneTaken(phone) {
    var p = normPhone(phone);
    if (!p) return false;
    return accounts().some(function (a) { return normPhone(a && a.phone) === p; });
  }
  var RESERVED_EMAILS = ['mohamedaboelezz@artnest.edu', 'rahmaahmed@artnest.edu'];
  function emailTaken(email) {
    var e = String(email || '').trim().toLowerCase();
    if (!e) return false;
    /* Reserved admin accounts can never be used by a student. */
    if (RESERVED_EMAILS.indexOf(e) !== -1) return true;
    /* V18: username/email must be unique across ALL roles (students + lecturers) */
    if (accounts().some(function (a) { return String(a && a.email || '').toLowerCase() === e; })) return true;
    try {
      var db = read(ADMIN_DB_KEY, null);
      var mentors = (db && Array.isArray(db.mentors)) ? db.mentors : [];
      if (mentors.some(function (m) { return String(m && m.email || '').trim().toLowerCase() === e; })) return true;
    } catch (x) {}
    return false;
  }
  function artnestLocalOk(email) {
    var e = String(email || '').trim();
    if (e.slice(-DOMAIN.length).toLowerCase() !== DOMAIN) return true;
    var local = e.slice(0, e.length - DOMAIN.length);
    return /^[a-z]+$/.test(local);
  }
  function setErr(input, msg) {
    var f = input && input.closest ? input.closest('.field') : null;
    if (f) { f.classList.toggle('has-error', !!msg); var e = f.querySelector('.field-error'); if (e) e.textContent = msg || ''; }
    if (input && input.id) {
      var e2 = document.querySelector('[data-error-for="' + input.id + '"]');
      if (e2) e2.textContent = msg || '';
    }
  }
  function clearErrs(scope) { if (!scope) return; $$('.field-error', scope).forEach(function (e) { e.textContent = ''; }); $$('.field.has-error', scope).forEach(function (f) { f.classList.remove('has-error'); }); }

  /* ============================================================
     REGISTRATION WIZARD
     ============================================================ */
  var wiz = { step: 0, total: 6, data: {} };
  var FIELDS = [
    { id: 'wzName', key: 'name' },
    { id: 'wzPhone', key: 'phone' },
    { id: 'wzGov', key: 'gov' },
    { id: 'wzPass', key: 'pass' },
    { id: 'wzEmail', key: 'email' },
    { id: 'wzBackup', key: 'backup' }
  ];

  function resetWizard() {
    wiz.step = 0; wiz.data = {};
    var form = $('#joinForm'); if (form) { form.hidden = false; form.reset(); clearErrs(form); }
    var suc = $('#joinSuccess'); if (suc) suc.hidden = true;
    var err = $('#wizErr'); if (err) err.textContent = '';
    var top = $('#wizTop'); if (top) top.hidden = true;
    renderWizard();
  }

  function renderWizard() {
    $$('.wiz-pane').forEach(function (p) { p.classList.toggle('is-active', Number(p.dataset.step) === wiz.step); });
    var back = $('#wizBack'), next = $('#wizNext'), submit = $('#wizSubmit');
    if (back) back.hidden = wiz.step === 0;
    if (next) next.hidden = wiz.step === wiz.total - 1;
    if (submit) submit.hidden = wiz.step !== wiz.total - 1;
    var bar = $('#wizBar'); if (bar) bar.style.width = Math.round(((wiz.step + 1) / wiz.total) * 100) + '%';
    var stepEl = $('#wizStep'); if (stepEl) stepEl.textContent = (wiz.step + 1) + ' / ' + wiz.total;
    var top = $('#wizTop');
    if (top) {
      top.hidden = !wiz.data.name;
      var av = $('#wizAv'); if (av) av.textContent = (wiz.data.name || '؟').trim().charAt(0);
      var nm = $('#wizName'); if (nm) nm.textContent = wiz.data.name || '—';
      var num = $('#wizNum'); if (num) num.textContent = 'رقم الطالب: ' + (wiz.data.sid || '—');
    }
    var inp = $('#' + FIELDS[wiz.step].id);
    if (inp) setTimeout(function () { try { inp.focus({ preventScroll: true }); } catch (e) {} }, 60);
  }

  function readField(i) {
    var f = FIELDS[i]; var el = $('#' + f.id); if (!el) return '';
    return String(el.value || '').trim();
  }

  function validateStep(i) {
    var f = FIELDS[i]; var el = $('#' + f.id); var v = readField(i); var msg = '';

    if (f.key === 'name') {
      var words = v.split(/\s+/).filter(function (w) { return w.length > 0; });
      if (!v) msg = 'اكتب اسمك الكامل — الخانة فاضية.';
      else if (words.length < 3) msg = 'اكتب الاسم الثلاثي على الأقل — ٣ كلمات.';
      else if (!/^[\u0600-\u06FF\s]+$/.test(v)) msg = 'الاسم لازم يكون بالحروف العربية بس — من غير أرقام أو حروف إنجليزية أو رموز.';

    } else if (f.key === 'phone') {
      var digits = normPhone(v);
      if (!digits) msg = 'اكتب رقم الموبايل — الخانة فاضية.';
      else if (!/^01[0-9]{9}$/.test(digits)) msg = 'رقم مصري صحيح من ١١ رقم يبدأ بـ 01 — راجع الرقم.';
      else if (phoneTaken(digits)) msg = 'الرقم دا مستخدم قبل كدي — جرّب رقم تاني.';

    } else if (f.key === 'gov') {
      if (!v) msg = 'اختار المحافظة من القائمة.';

    } else if (f.key === 'pass') {
      var p2 = String(($('#wzPass2') || {}).value || '').trim();
      if (!v) msg = 'اكتب كلمة المرور — الخانة فاضية.';
      else if (v.length < 6) msg = 'كلمة المرور لازم ٦ أحرف على الأقل.';
      else if (!p2) msg = 'أعد كتابة كلمة المرور للتأكيد.';
      else if (v !== p2) msg = 'كلمتين المرور مش متطابقين — اكتبهم تاني بنفس الشكل.';

    } else if (f.key === 'email') {
      var vRaw = v;
      v = v.toLowerCase();
      if (!v) msg = 'اكتب بريدك الجامعي — الخانة فاضية.';
      else if (!validEmail(v)) msg = 'اكتب بريدًا صحيحًا بالشكل name@artnest.edu.';
      else if (v.slice(-DOMAIN.length) !== DOMAIN) msg = 'البريد لازم ينتهي بـ @artnest.edu.';
      else if (!artnestLocalOk(vRaw)) msg = 'بريد @artnest.edu لازم يكون حروف إنجليزية صغيرة بس (a-z) قبل @ — من غير أرقام أو رموز أو حروف كبيرة.';
      else if (emailTaken(v)) msg = 'اليوزر ده مستخدم بالفعل — استخدم واحد تاني دا حد استخدمه؟';

    } else if (f.key === 'backup') {
      if (!v) msg = 'اكتب البريد الاحتياطي — الخانة فاضية.';
      else if (!validEmail(v)) msg = 'اكتب بريدًا احتياطيًا صحيحًا بالشكل you@example.com.';
      else if (v.toLowerCase() === String(wiz.data.email || '').toLowerCase()) msg = 'البريد الاحتياطي لازم يكون مختلف عن الجامعي.';
    }

    if (msg) { setErr(el, msg); return false; }
    setErr(el, '');
    wiz.data[f.key] = f.key === 'email' ? v.toLowerCase() : (f.key === 'phone' ? normPhone(v) : v);
    return true;
  }

  function nextStep() {
    if (!validateStep(wiz.step)) return;
    if (wiz.step === 0 && !wiz.data.sid) wiz.data.sid = genStudentNo();
    if (wiz.step < wiz.total - 1) { wiz.step++; renderWizard(); }
  }
  function prevStep() { if (wiz.step > 0) { wiz.step--; renderWizard(); } }

  function submitWizard(e) {
    if (e) e.preventDefault();
    if (!validateStep(wiz.total - 1)) return;
    var d = wiz.data;
    if (emailTaken(d.email)) {
      wiz.step = 4; renderWizard();
      setErr($('#wzEmail'), 'اليوزر ده مستخدم بالفعل — استخدم واحد تاني دا حد استخدمه؟');
      toast('اليوزر ده مستخدم بالفعل — استخدم واحد تاني', 'error'); return;
    }
    if (phoneTaken(d.phone)) {
      wiz.step = 1; renderWizard();
      setErr($('#wzPhone'), 'الرقم دا مستخدم قبل كدي — جرّب رقم تاني.');
      toast('الرقم مستخدم قبل كدي', 'error'); return;
    }
    var acc = {
      id: uid('acc'), name: d.name, phone: d.phone, gov: d.gov, pass: d.pass,
      email: d.email, backup: d.backup, sid: d.sid || genStudentNo(),
      photo: '', createdAt: new Date().toISOString()
    };
    var list = accounts(); list.push(acc); saveAccounts(list);
    syncStudentToAdmin(acc);
    resetAccountData(acc.email);
    pushProfile(acc);

    // Sign the new student in and go straight into the platform.
    write(SESSION_KEY, { email: acc.email, name: acc.name, sid: acc.sid, at: Date.now() });
    claimActiveDevice(acc.email);
    try { localStorage.setItem('fanoon_mode', 'student'); localStorage.removeItem('fanoon_admin_session'); } catch (e) {}
    toast('تم إنشاء حسابك — جاري الدخول للمنصة…');
    setTimeout(function () { location.href = 'platform.html'; }, 700);
  }

  /* ============================================================
     LOGIN
     ============================================================ */
  function doLogin(e) {
    if (e) e.preventDefault();
    var emailEl = $('#lEmail'), passEl = $('#lPass');
    var emailRaw = String(emailEl && emailEl.value || '').trim();
    var email = emailRaw.toLowerCase();
    var pass = String(passEl && passEl.value || '');
    var errEl = $('#loginErr'); if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
    clearErrs($('#loginForm'));

    function fail(input, msg) {
      if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; }
      setErr(input, msg);
      if (input && input.focus) input.focus();
    }

    if (!email && !pass) { fail(emailEl, 'اكتب البريد الجامعي وكلمة المرور الأول.'); return; }
    if (!email) { fail(emailEl, 'اكتب البريد الجامعي — الخانة فاضية.'); return; }
    if (!validEmail(email)) { fail(emailEl, 'البريد مش مكتوب صح — اكتبه بالشكل name@artnest.edu.'); return; }
    if (email.slice(-DOMAIN.length) !== DOMAIN) { fail(emailEl, 'البريد لازم ينتهي بـ ' + DOMAIN + ' — اتأكد إنك كتبته صح.'); return; }
    if (!artnestLocalOk(emailRaw)) { fail(emailEl, 'البريد لازم يكون حروف إنجليزية صغيرة فقط قبل @artnest.edu — ممنوع حروف كبيرة.'); return; }
    if (!pass) { fail(passEl, 'اكتب كلمة المرور — الخانة فاضية.'); return; }

    if (ADMIN_EMAILS.indexOf(email) !== -1) {
      /* The admin password lives ONLY on the server (bcrypt hash in the DB).
         If this copy of the site is a static preview with no API attached,
         we fall back to comparing a SHA-256 hash in the browser so the admin
         can still sign in from this very page. */
      var SY = window.ARTNEST_SYNC;
      var sub = $('#loginSubmit') || $('#loginForm button[type=submit]');
      if (errEl) { errEl.textContent = '\u062c\u0627\u0631\u064d \u0627\u0644\u062a\u062d\u0642\u0642\u2026'; errEl.style.display = 'block'; }
      if (sub) { sub.disabled = true; }

      function adminOk(d) {
        try {
          localStorage.setItem('fanoon_admin_session', email);
          localStorage.setItem('fanoon_admin_role', 'owner');
          localStorage.removeItem('fanoon_admin_mentor');
          localStorage.setItem('fanoon_admin_name', email === ADMIN_EMAILS[0] ? '\u0645\u062d\u0645\u062f \u0623\u0628\u0648\u0627\u0644\u0639\u0632' : '\u0631\u062d\u0645\u0629 \u0623\u062d\u0645\u062f');
          localStorage.setItem('fanoon_mode', 'admin');
          localStorage.setItem('artnest_admin_login', '1');
          if (d && d.token) localStorage.setItem('artnest_admin_token', d.token);
          else localStorage.removeItem('artnest_admin_token');
        } catch (e2) {}
        toast('\u0623\u0647\u0644\u0627\u064b \u0628\u064a\u0643 \u0641\u064a \u0644\u0648\u062d\u0629 \u0627\u0644\u0625\u062f\u0627\u0631\u0629 \u2014 \u062c\u0627\u0631\u064a \u0627\u0644\u062a\u062d\u0648\u064a\u0644\u2026');
        setTimeout(function () { location.href = 'platform.html?mode=admin'; }, 600);
      }
      function adminBad(msg) {
        if (sub) { sub.disabled = false; }
        fail(passEl, msg);
      }
      function tryPreview() {
        if (!SY || typeof SY.previewCheck !== 'function') {
          adminBad('\u0627\u0644\u0645\u0648\u0642\u0639 \u062f\u0647 \u0646\u0633\u062e\u0629 \u0645\u0639\u0627\u064a\u0646\u0629 \u0648\u0627\u0644\u0633\u064a\u0631\u0641\u0631 \u0645\u0634 \u0645\u0631\u0628\u0648\u0637.');
          return;
        }
        SY.previewCheck(pass).then(function () { adminOk(null); })
          .catch(function () { adminBad('\u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u0627\u0644\u0623\u062f\u0645\u0646 \u063a\u0644\u0637 \u2014 \u062c\u0631\u0651\u0628 \u062a\u0627\u0646\u064a.'); });
      }
      if (!SY || typeof SY.adminLogin !== 'function') { tryPreview(); return; }
      SY.adminLogin(email, pass).then(adminOk).catch(function (e) {
        var st = e && e.status;
        if (st === 401) { adminBad('\u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u0627\u0644\u0623\u062f\u0645\u0646 \u063a\u0644\u0637 \u2014 \u062c\u0631\u0651\u0628 \u062a\u0627\u0646\u064a.'); return; }
        if (st === 429) { adminBad('\u0645\u062d\u0627\u0648\u0644\u0627\u062a \u0643\u062a\u064a\u0631\u0629 \u2014 \u0627\u0646\u062a\u0638\u0631 \u0634\u0648\u064a\u0629 \u0648\u062c\u0631\u0651\u0628 \u062a\u0627\u0646\u064a.'); return; }
        tryPreview();   /* no API attached -> preview hash check */
      });
      return;
    }

    /* ============================================================
       LECTURERS — server-backed so the same account opens on any device
       ============================================================ */
    var _mentor = null;
    try {
      var _mdb = read(ADMIN_DB_KEY, {}) || {};
      _mentor = (_mdb.mentors || []).filter(function (x) { return x && String(x.email || '').trim().toLowerCase() === email; })[0] || null;
    } catch (e) {}

    function lecturerOk(id, name, emailAddr) {
      try {
        localStorage.setItem('fanoon_admin_session', emailAddr || email);
        localStorage.setItem('fanoon_admin_role', 'lecturer');
        localStorage.setItem('fanoon_admin_mentor', id || '');
        localStorage.setItem('fanoon_admin_name', name || 'محاضر');
        localStorage.setItem('fanoon_mode', 'admin');
        localStorage.setItem('artnest_admin_login', '1');
      } catch (e3) {}
      toast('أهلاً ' + (name || '') + ' — جاري تحويلك للوحة…');
      setTimeout(function () { location.href = 'platform.html?mode=admin'; }, 700);
    }

    /* 1) If this device already has the mentor locally and the password
          matches, sign in immediately (works fully offline). */
    if (_mentor) {
      var _mp = String(_mentor.password || _mentor.pass || '');
      if (_mp && _mp === pass) { lecturerOk(_mentor.id, _mentor.name, email); return; }
    }

    /* 2) Otherwise ask the server. This is what makes a lecturer account
          open on a brand-new device: credentials live in the DB, not in
          this browser's localStorage. */
    var SYL = window.ARTNEST_SYNC;
    var subL = $('#loginSubmit') || $('#loginForm button[type=submit]');
    if (SYL && typeof SYL.lecturerLogin === 'function' && SYL.online) {
      if (errEl) { errEl.textContent = 'جارٍ التحقق…'; errEl.style.display = 'block'; }
      if (subL) subL.disabled = true;
      SYL.lecturerLogin(email, pass).then(function (d) {
        if (subL) subL.disabled = false;
        var u = (d && d.user) || {};
        lecturerOk(u.id || (_mentor && _mentor.id), u.name || (_mentor && _mentor.name), email);
      }).catch(function (e) {
        if (subL) subL.disabled = false;
        if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
        /* Not a lecturer — fall through to the student path. */
        if (_mentor) { fail(passEl, 'كلمة المرور غلط — جرّب تاني.'); return; }
        studentPath();
      });
      return;
    }

    if (_mentor) { fail(passEl, 'كلمة المرور غلط — جرّب تاني.'); return; }

    studentPath();
    return;

    /* ============================================================
       STUDENTS
       ============================================================ */
    function studentPath() {
    var acc = findAccount(email);

    function enter(a) {
      a = a || findAccount(email) || { email: email, name: '', sid: '' };
      write(SESSION_KEY, { email: a.email, name: a.name, sid: a.sid, at: Date.now() });
      claimActiveDevice(a.email);
      pushProfile(a);
      try {
        localStorage.setItem('fanoon_mode', 'student');
        localStorage.removeItem('artnest_admin_login');
        localStorage.removeItem('fanoon_admin_session');
        localStorage.removeItem('fanoon_admin_role');
        localStorage.removeItem('fanoon_admin_name');
      } catch (e) {}
      toast('تم تسجيل الدخول — جاري تحويلك للمنصة…');
      setTimeout(function () { location.href = 'platform.html'; }, 700);
    }

    /* Fast path: the account already lives on this device and the password
       matches — no network needed. */
    if (acc && String(acc.pass) === pass) { enter(acc); return; }

    /* Otherwise the account may simply belong to another device (or the
       password was changed elsewhere). Ask the server before telling the
       student that the account does not exist. This is what makes the same
       account open on any device with all of its data. */
    var SY = window.ARTNEST_SYNC;
    if (SY && typeof SY.login === 'function') {
      var sub = $('#loginSubmit') || $('#loginForm button[type=submit]');
      if (errEl) { errEl.textContent = 'جارٍ التحقق من السيرفر…'; errEl.style.display = 'block'; }
      if (sub) sub.disabled = true;
      SY.login(email, pass).then(function () {
        if (sub) sub.disabled = false;
        if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
        enter(findAccount(email));
      }).catch(function (e) {
        if (sub) sub.disabled = false;
        if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
        var st = e && e.status;
        if (st === 401) {
          fail(passEl, 'البريد أو كلمة المرور غلط — جرّب تاني، أو استخدم «نسيت كلمة المرور؟».');
          return;
        }
        if (st === 429) {
          fail(passEl, 'محاولات كتير على هذا الحساب — انتظر 15 دقيقة وجرّب تاني.');
          return;
        }
        /* Server unreachable: be honest about why the account is missing. */
        if (!acc) {
          fail(emailEl, 'الحساب ده مش موجود على الجهاز ده، والمنصة مش متصلة بالسيرفر دلوقتي. اتصل بالإنترنت (أو اربط السيرفر من زر «ربط السيرفر») وجرّب تاني — بياناتك محفوظة على السيرفر وهتظهر زي ما هي.');
          return;
        }
        fail(passEl, 'كلمة المرور غلط — جرّب تاني.');
      });
      return;
    }

    if (!acc) {
      fail(emailEl, 'مفيش حساب بالبريد ده — البريد غلط أو الحساب مش موجود. سجّل حساب جديد أو راجع البريد.');
      return;
    }
    fail(passEl, 'كلمة المرور غلط — جرّب تاني، أو استخدم «نسيت كلمة المرور؟» عشان تطلب تغييرها من الدعم.');
    }
  }

  /* ============================================================
     PASSWORD RESET  ->  SUPPORT REQUEST (no email codes)
     ============================================================ */
  function passRequests() {
    var a = read(PASS_REQUESTS_KEY, []);
    return Array.isArray(a) ? a : [];
  }
  function savePassRequests(a) { write(PASS_REQUESTS_KEY, a); }
  function fgPane(n) {
    $$('.fg-pane').forEach(function (p) { p.classList.toggle('is-active', Number(p.dataset.fg) === n); });
  }
  function fgAlert(msg) {
    var e = $('#fgAlert');
    if (e) { e.textContent = msg || ''; e.style.display = msg ? 'block' : 'none'; }
  }

  function submitPassRequest() {
    var nameEl = $('#fgName'), phoneEl = $('#fgPhone'), emailEl = $('#fgEmail'), noteEl = $('#fgNote');
    var name = String(nameEl && nameEl.value || '').trim();
    var phone = normPhone(phoneEl && phoneEl.value);
    var emailRaw = String(emailEl && emailEl.value || '').trim();
    var email = emailRaw.toLowerCase();
    var note = String(noteEl && noteEl.value || '').trim();
    var newPassEl = $('#fgNewPass'), newPass2El = $('#fgNewPass2');
    var newPass = String(newPassEl && newPassEl.value || '');
    var newPass2 = String(newPass2El && newPass2El.value || '');
    fgAlert('');
    clearErrs($('#forgotForm'));

    // Name: at least 3 words (Arabic or Latin letters).
    var words = name.split(/\s+/).filter(function (w) { return w.length > 1; });
    if (words.length < 3) {
      fgAlert('اكتب اسمك الثلاثي كامل (٣ كلمات على الأقل).');
      setErr(nameEl, 'الاسم لازم يكون ٣ كلمات على الأقل.'); nameEl && nameEl.focus(); return;
    }
    // Phone: Egyptian mobile 01xxxxxxxxx — required.
    if (!/^01[0-9]{9}$/.test(phone)) {
      fgAlert('رقم الموبايل لازم يكون ١١ رقم ويبدأ بـ 01 — ده الرقم اللي هنتواصل معاك عليه.');
      setErr(phoneEl, 'رقم غير صحيح — اكتب 01xxxxxxxxx.'); phoneEl && phoneEl.focus(); return;
    }
    // New password: mandatory — the student must say exactly what password they want.
    if (newPass.length < 6) {
      fgAlert('لازم تكتب كلمة المرور الجديدة اللي عايزها — 6 أحرف على الأقل.');
      setErr(newPassEl, 'كلمة المرور الجديدة مطلوبة.'); newPassEl && newPassEl.focus(); return;
    }
    if (newPass !== newPass2) {
      fgAlert('كلمتي المرور مش متطابقين — اكتبهم تاني.');
      setErr(newPass2El, 'التأكيد مش مطابق.'); newPass2El && newPass2El.focus(); return;
    }

    // Email: optional, but if typed must be a valid lowercase @artnest.edu.
    if (email) {
      if (email.slice(-DOMAIN.length) !== DOMAIN) {
        fgAlert('البريد الجامعي لازم ينتهي بـ @artnest.edu (أو سيبه فاضي لو مش فاكره).');
        setErr(emailEl, 'لازم ينتهي بـ @artnest.edu.'); emailEl && emailEl.focus(); return;
      }
      if (!artnestLocalOk(emailRaw)) {
        fgAlert('البريد الجامعي لازم يكون حروف إنجليزية صغيرة فقط قبل @artnest.edu — ممنوع حروف كبيرة.');
        setErr(emailEl, 'حروف إنجليزية صغيرة فقط.'); emailEl && emailEl.focus(); return;
      }
    }

    var list = passRequests();
    // Avoid duplicate spam: same phone within 10 minutes.
    var now = Date.now();
    var recent = list.some(function (r) {
      return normPhone(r.phone) === phone && (now - new Date(r.at).getTime()) < 10 * 60 * 1000;
    });
    if (recent) {
      fgAlert('وصلنا طلبك بالفعل — هنرجعلك في أقرب وقت. متبعتش تاني بسرعة.');
      return;
    }

    var rec = {
      id: 'pr_' + now + Math.floor(Math.random() * 900 + 100),
      name: name, phone: phone, email: email, note: note,
      at: new Date().toISOString(), status: 'new',
      oldPass: '', newPass: newPass, handledAt: ''
    };
    list.unshift(rec);
    savePassRequests(list);

    var sum = $('#fgDoneName');
    if (sum) sum.textContent = name;
    fgPane(1);
    toast('تم إرسال طلبك للدعم — هنرجعلك قريب إن شاء الله.');
  }

  /* ============================================================
     REVIEWS
     ============================================================ */
  function reviews() { var a = read(REVIEWS_KEY, []); return Array.isArray(a) ? a : []; }
  function saveReviews(a) { write(REVIEWS_KEY, a); }
  function starHtml(n) { var s = ''; for (var i = 0; i < 5; i++) s += '<svg class="ico' + (i < n ? ' on' : '') + '"><use href="#i-star"/></svg>'; return s; }
  function toVoice(r) { return { q: r.text, n: r.name, r: r.role || 'طالب في ARTNEST', s: Number(r.stars) || 5, photo: r.photo || '' }; }

  /* Resolve the newest photo for a review from its account record. */
  function freshPhoto(r) {
    if (!r) return '';
    var accs = accounts();
    var e = String(r.email || '').toLowerCase();
    var nm = String(r.name || '').trim();
    for (var i = 0; i < accs.length; i++) {
      var a = accs[i] || {};
      if ((e && String(a.email || '').toLowerCase() === e) || (nm && String(a.name || '').trim() === nm)) {
        if (a.photo) return a.photo;
      }
    }
    return r.photo || '';
  }

  function publishExtraReviews() {
    var list = reviews().filter(function (r) { return r.approved !== false; });
    list.forEach(function (r) { r.photo = freshPhoto(r); });
    window.__ARTNEST_EXTRA_REVIEWS = list.map(toVoice);
    if (window.__ARTNEST_REFRESH_REVIEWS) window.__ARTNEST_REFRESH_REVIEWS();
  }

  try { window.__ARTNEST_PUBLISH_EXTRA_REVIEWS = publishExtraReviews; } catch (e) {}
  try { window.__ARTNEST_RENDER_LANDING_REVIEWS = renderAllReviews; } catch (e) {}
  /* On boot, publish whatever reviews are already cached so the landing
     carousel is never empty just because nobody submitted this session. */
  try { setTimeout(function () { try { publishExtraReviews(); } catch (e) {} }, 0); } catch (e) {}
  function renderAllReviews() {
    var box = $('#reviewsList'); if (!box) return;
    var list = reviews().filter(function (r) { return r.approved !== false; });
    if (!list.length) { box.innerHTML = '<p class="reviews-empty">لسه مفيش آراء — كن أول من يشارك تجربته.</p>'; return; }
    list.sort(function (a, b) { return (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (b.at || 0) - (a.at || 0); });
    list.forEach(function (r) { r.photo = freshPhoto(r); });
    box.innerHTML = list.map(function (r) {
      return '<article class="review-item' + (r.featured ? ' is-featured' : '') + '">' +
        '<div class="review-head"><span class="voice-avatar"' + (r.photo ? ' style="background-image:url(' + "'" + r.photo + "'" + ');background-size:cover;background-position:center;color:transparent"' : '') + '>' + esc((r.name || 'ط').charAt(0)) + '</span>' +
        '<div><b>' + esc(r.name) + '</b><span>' + esc(r.role || 'طالب في ARTNEST') + '</span></div>' +
        '<span class="voice-stars">' + starHtml(Number(r.stars) || 5) + '</span></div>' +
        '<p>' + esc(r.text) + '</p></article>';
    }).join('');
  }

  var pickedStars = 5;
  function initStarPicker() {
    var sp = $('#starPicker'); if (!sp) return;
    function paint(n) { $$('button', sp).forEach(function (b) { b.classList.toggle('on', Number(b.dataset.star) <= n); }); }
    paint(pickedStars);
    sp.addEventListener('click', function (e) {
      var b = e.target.closest('[data-star]'); if (!b) return;
      pickedStars = Number(b.dataset.star); paint(pickedStars);
    });
  }

  function submitReview(e) {
    if (e) e.preventDefault();
    // Only a logged-in account holder may add a review.
    var sess = read(SESSION_KEY, null);
    var acc = sess && sess.email ? findAccount(sess.email) : null;
    if (!acc) {
      var err0 = $('#rvErr'); if (err0) err0.textContent = 'لازم تسجل دخول الأول — الآراء بتتضاف من داخل حسابك في المنصة.';
      toast('سجّل دخول الأول عشان تضيف رأيك', 'error');
      return;
    }
    var textEl = $('#rvText');
    var text = String(textEl && textEl.value || '').trim();
    var err = $('#rvErr'); if (err) err.textContent = '';
    clearErrs($('#reviewForm'));
    if (text.length < 10) { setErr(textEl, 'اكتب رأياً من ١٠ أحرف على الأقل.'); return; }
    var list = reviews();
    list.push({ id: uid('rv'), name: acc.name, email: acc.email || '', sid: acc.sid || '', role: 'طالب في ARTNEST', photo: acc.photo || '', text: text, stars: pickedStars, approved: true, featured: false, at: Date.now() });
    saveReviews(list);
    publishExtraReviews();
    renderAllReviews();
    var form = $('#reviewForm'); if (form) form.reset();
    pickedStars = 5; initStarPicker();
    toast('تم نشر رأيك — شكراً لمشاركتك 🎉');
    closeModal('#addReviewModal');
    setTimeout(function () { openModal('#allReviewsModal'); }, 250);
  }

  /* ============================================================
     SETTINGS / SOCIALS
     ============================================================ */
  function settings() {
    var s = read(SETTINGS_KEY, null);
    if (s && typeof s === 'object') return s;
    /* fallback: إعدادات منصة الطالب (fanoon_platform_settings_v1) */
    var plat = read('fanoon_platform_settings_v1', null);
    if (plat && typeof plat === 'object') return plat;
    var db = adminDB();
    if (db && db.settings && typeof db.settings === 'object') return db.settings;
    return {};
  }
  function applySocials() {
    var s = settings();
    var socials = s.socials || {};
    /* خرائط: مفاتيح لوحة الإدارة (fb/insta/wa/tiktok) ← مفاتيح الصفحة */
    var MAP = { facebook: 'fb', instagram: 'insta', whatsapp: 'wa', tiktok: 'tiktok', youtube: 'yt' };
    $$('[data-social]').forEach(function (a) {
      var key = a.getAttribute('data-social');
      var alt = MAP[key] || key;
      var url = socials[key] || socials[alt] || s[key] || s[alt] || s[key + 'Url'] || '';
      if (key === 'youtube' && !url) url = s.yt || s.youtube || '';
      if (url) { a.href = url; a.removeAttribute('data-toast'); }
      else { a.href = '#'; }
    });
    var contact = s.contact || {};
    if (contact.email) $$('[data-contact="email"]').forEach(function (a) { a.href = 'mailto:' + contact.email; a.textContent = contact.email; });
    if (contact.phone) $$('[data-contact="phone"]').forEach(function (a) { a.href = 'tel:' + contact.phone; a.textContent = contact.phone; });
  }

  /* ============================================================
     MODAL HELPERS
     ============================================================ */
  function openModal(sel) {
    var m = $(sel); if (!m) return;
    m.classList.add('is-open'); m.setAttribute('aria-hidden', 'false');
    document.documentElement.classList.add('modal-open');
    document.body.style.overflow = 'hidden';
  }
  function closeModal(sel) {
    var m = $(sel); if (!m) return;
    m.classList.remove('is-open'); m.setAttribute('aria-hidden', 'true');
    var still = document.querySelector('.modal.is-open, .palette.is-open, .lightbox.is-open');
    if (!still) {
      document.documentElement.classList.remove('modal-open');
      document.body.style.overflow = '';
    }
  }

  /* ============================================================
     INIT
     ============================================================ */
  function init() {
    var gov = $('#wzGov');
    if (gov && gov.options.length <= 1) {
      GOVERNORATES.forEach(function (g) {
        var o = document.createElement('option'); o.value = g; o.textContent = g; gov.appendChild(o);
      });
    }

    function openJoin() { resetWizard(); openModal('#joinModal'); }
    function openLogin() { var f = $('#loginForm'), s = $('#loginSuccess'); if (f) { f.hidden = false; f.reset(); } if (s) s.hidden = true; var e = $('#loginErr'); if (e) e.textContent = ''; clearErrs($('#loginForm')); openModal('#loginModal'); }
    // Robust modal switch: close the current modal, unlock scroll, then open the
    // target on the next frame. Prevents the freeze/hang when toggling between
    // the login and join dialogs.
    function switchModal(fromSel, openFn) {
      var from = $(fromSel);
      if (from) { from.classList.remove('is-open'); from.setAttribute('aria-hidden', 'true'); }
      document.documentElement.classList.remove('modal-open');
      document.body.style.overflow = '';
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { openFn(); });
      });
    }
    $$('[data-open-join]').forEach(function (b) { b.addEventListener('click', function (ev) { ev.preventDefault(); openJoin(); }); });
    $$('[data-open-login]').forEach(function (b) { b.addEventListener('click', function (ev) { ev.preventDefault(); openLogin(); }); });
    $$('[data-switch-login]').forEach(function (b) { b.addEventListener('click', function (ev) { ev.preventDefault(); switchModal('#joinModal', openLogin); }); });
    $$('[data-switch-join]').forEach(function (b) { b.addEventListener('click', function (ev) { ev.preventDefault(); switchModal('#loginModal', openJoin); }); });

    // Clear auth fields whenever a dialog is dismissed, so reopening is clean.
    document.addEventListener('click', function (ev) {
      var closer = ev.target.closest && ev.target.closest('[data-close]');
      if (!closer) return;
      var modal = closer.closest('.modal');
      if (!modal) return;
      if (modal.id === 'joinModal') resetWizard();
      if (modal.id === 'loginModal') { var lf2 = $('#loginForm'); if (lf2) lf2.reset(); var le = $('#loginErr'); if (le) le.textContent = ''; }
    });

    // Generic eye toggles for every password field that declares data-pass-toggle.
    $$('[data-pass-toggle]').forEach(function (btn) {
      var target = document.getElementById(btn.getAttribute('data-pass-toggle'));
      if (!target) return;
      btn.addEventListener('click', function () {
        var show = target.type === 'password';
        target.type = show ? 'text' : 'password';
        btn.classList.toggle('is-on', show);
        btn.setAttribute('aria-pressed', show ? 'true' : 'false');
        btn.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
      });
    });
    ['#joinBtn', '#joinBtn2', '#joinBtnM'].forEach(function (sel) { var b = $(sel); if (b) b.addEventListener('click', function () { setTimeout(resetWizard, 0); }); });
    ['#loginBtn', '#loginBtn2', '#loginBtnM'].forEach(function (sel) { var b = $(sel); if (b) b.addEventListener('click', function () { setTimeout(function () { var f = $('#loginForm'), s = $('#loginSuccess'); if (f) f.hidden = false; if (s) s.hidden = true; }, 0); }); });

    var next = $('#wizNext'), back = $('#wizBack'), form = $('#joinForm');
    if (next) next.addEventListener('click', nextStep);
    if (back) back.addEventListener('click', prevStep);
    if (form) form.addEventListener('submit', submitWizard);
    if (form) form.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
        e.preventDefault();
        if (wiz.step < wiz.total - 1) nextStep(); else submitWizard(e);
      }
    });
    var goLogin = $('#wizGoLogin');
    if (goLogin) goLogin.addEventListener('click', function () { closeModal('#joinModal'); openLogin(); });

    var lf = $('#loginForm'); if (lf) lf.addEventListener('submit', doLogin);
    var lpt = $('#lPassToggle'), lpi = $('#lPass');
    if (lpt && lpi) {
      lpt.addEventListener('click', function () {
        var show = lpi.type === 'password';
        lpi.type = show ? 'text' : 'password';
        lpt.classList.toggle('is-on', show);
        lpt.setAttribute('aria-pressed', show ? 'true' : 'false');
        lpt.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
      });
    }

    publishExtraReviews();
    initStarPicker();
    ['#addReviewBtn', '#addReviewBtn2'].forEach(function (sel) { var b = $(sel); if (b) b.addEventListener('click', function () { closeModal('#allReviewsModal'); openModal('#addReviewModal'); }); });
    var allBtn = $('#allReviewsBtn');
    if (allBtn) allBtn.addEventListener('click', function () { renderAllReviews(); openModal('#allReviewsModal'); });
    var rf = $('#reviewForm'); if (rf) rf.addEventListener('submit', submitReview);

    var forgot = $('#forgotLink');
    if (forgot) forgot.addEventListener('click', function () {
      switchModal('#loginModal', function () {
        fgPane(0); fgAlert('');
        var ff = $('#forgotForm'); if (ff) ff.reset();
        clearErrs($('#forgotForm'));
        var fe = $('#fgEmail'); if (fe) fe.value = String($('#lEmail') && $('#lEmail').value || '');
        var fn = $('#fgName'); if (fn) fn.value = '';
        openModal('#forgotModal');
      });
    });

    var fgReq = $('#fgRequest'); if (fgReq) fgReq.addEventListener('click', submitPassRequest);
    var fgToLogin = $('#fgToLogin'); if (fgToLogin) fgToLogin.addEventListener('click', function () { closeModal('#forgotModal'); openLogin(); });
    var fgToLogin2 = $('#fgToLogin2'); if (fgToLogin2) fgToLogin2.addEventListener('click', function () { closeModal('#forgotModal'); openLogin(); });

    applySocials();
    try {
      window.addEventListener('storage', function (e) {
        if (!e.key || /settings|fanoon_admin_db/.test(e.key)) applySocials();
      });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) applySocials(); });
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.ARTNEST = {
    accounts: accounts, findAccount: findAccount, reviews: reviews,
    openModal: openModal, closeModal: closeModal,
    ADMIN_EMAILS: ADMIN_EMAILS, ADMIN_RESET_EMAIL: ADMIN_RESET_EMAIL,
    publishExtraReviews: publishExtraReviews, renderAllReviews: renderAllReviews
  };
})();
