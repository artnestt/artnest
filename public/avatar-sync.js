/* ============================================================
   ARTNEST — Avatar Sync (single source of truth)
   ------------------------------------------------------------
   Purpose:
   - Keep ONE profile photo per account and propagate it to every
     surface: header, drawer, profile hero, reviews (landing +
     platform), gallery comments, work author chips, admin record.
   - Works on both index.html (landing) and platform.html.
   - Safe: never touches other students' avatars.
   ============================================================ */
(function () {
  'use strict';

  var LS = window.localStorage;

  function readJSON(k, fb) {
    try { var v = JSON.parse(LS.getItem(k)); return v == null ? fb : v; } catch (e) { return fb; }
  }
  function writeJSON(k, v) { try { LS.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function sidFor(email) {
    var e = String(email || '').toLowerCase(), h = 0;
    for (var i = 0; i < e.length; i++) h = (h * 31 + e.charCodeAt(i)) | 0;
    return 'u' + Math.abs(h).toString(36);
  }
  function norm(s) { return String(s == null ? '' : s).trim().replace(/\s+/g, ' '); }

  function session() { return readJSON('artnest_session', null); }

  function accountFor(email) {
    var list = readJSON('artnest_accounts_v1', []);
    if (!Array.isArray(list)) return null;
    var e = String(email || '').toLowerCase();
    for (var i = 0; i < list.length; i++) {
      if (String((list[i] || {}).email || '').toLowerCase() === e) return list[i];
    }
    return null;
  }

  function profileKey(email) { return 'au_profile__' + sidFor(email); }

  function profileFor(email) {
    var p = readJSON(profileKey(email), null);
    /* V18: only fall back to the shared profile when we have no account email */
    if ((!p || typeof p !== 'object') && !String(email || '').trim()) p = readJSON('au_profile', null);
    if (!p || typeof p !== 'object') p = {};
    return p;
  }

  function adminStudent(email, sid) {
    var db = readJSON('fanoon_admin_db_v3', null);
    if (!db || !Array.isArray(db.students)) return null;
    var e = String(email || '').toLowerCase();
    for (var i = 0; i < db.students.length; i++) {
      var s = db.students[i] || {};
      if ((e && String(s.email || '').toLowerCase() === e) || (sid && String(s.sid) === String(sid))) return s;
    }
    return null;
  }

  /* The current student's identity + best-known photo. */
  function me() {
    var s = session() || {};
    var email = String(s.email || '').toLowerCase();
    var p = profileFor(email);
    var acc = accountFor(email) || {};
    var stu = adminStudent(email, s.sid || p.sid) || {};
    var name = norm(p.name || acc.name || s.name || stu.name || '');
    var sid = p.sid || acc.sid || s.sid || stu.sid || '';
    var photo = p.photo || acc.photo || stu.photo || '';
    return { email: email, name: name, sid: sid, photo: photo, profile: p, account: acc, student: stu };
  }

  function setAvatarEl(el, name, photo) {
    if (!el) return;
    if (typeof window.__setAvatar === 'function') { window.__setAvatar(el, name, photo); return; }
    var ini = (name || 'ط').trim().charAt(0);
    if (photo) {
      el.textContent = '';
      el.style.backgroundImage = 'url("' + photo + '")';
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      el.style.color = 'transparent';
      el.classList.add('has-photo');
      var inner = el.querySelector('i');
      if (inner) inner.style.display = 'none';
    } else {
      el.textContent = ini;
      el.style.backgroundImage = '';
      el.style.color = '';
      el.classList.remove('has-photo');
      var inner2 = el.querySelector('i');
      if (inner2) inner2.style.display = '';
    }
  }

  function matchesMe(text, m) {
    var t = norm(text);
    if (!t) return false;
    if (m.name && t === m.name) return true;
    /* Some surfaces append a role after the name; accept prefix match. */
    if (m.name && t.indexOf(m.name) === 0 && t.length <= m.name.length + 40) return true;
    return false;
  }

  /* Fix one DOM node (and its descendants) if it belongs to the current user. */
  function fixNode(node, m) {
    if (!node || node.nodeType !== 1 || !m.photo) return;
    var els = [];
    if (node.matches && node.matches('.cmt-i, .rev-card, .review-item, .work, .comment-row')) els.push(node);
    if (node.querySelectorAll) {
      node.querySelectorAll('.cmt-i, .rev-card, .review-item, .work, .comment-row').forEach(function (n) { els.push(n); });
    }
    els.forEach(function (box) {
      var nameEl = box.querySelector('.cb b, .rev-meta b, .review-head b, .wauthor b, .ctx b, .rev-meta > b');
      var nm = nameEl ? nameEl.textContent : '';
      if (!matchesMe(nm, m)) return;
      var av = box.querySelector('.av, .rev-av, .voice-avatar, .cav');
      if (av) setAvatarEl(av, m.name, m.photo);
    });
  }

  /* Rewrite stored reviews/comments so the photo persists after re-render. */
  function patchStoredData(m) {
    if (!m.photo) return false;
    var changed = false;

    /* Landing + platform reviews share this key. */
    var reviews = readJSON('artnest_reviews_v1', []);
    if (Array.isArray(reviews)) {
      reviews.forEach(function (r) {
        if (!r) return;
        var same = (m.email && String(r.email || '').toLowerCase() === m.email) ||
                   (m.sid && String(r.sid || '') === String(m.sid)) ||
                   matchesMe(r.name, m);
        if (same && r.photo !== m.photo) { r.photo = m.photo; changed = true; }
        if (same && m.email && !r.email) { r.email = m.email; changed = true; }
      });
      if (changed) writeJSON('artnest_reviews_v1', reviews);
    }

    /* Gallery comments. */
    var g = readJSON('artnest_gallery_meta_v1', null);
    if (g && g.posts) {
      Object.keys(g.posts).forEach(function (pid) {
        var post = g.posts[pid];
        if (!post || !Array.isArray(post.comments)) return;
        post.comments.forEach(function (c) {
          if (!c) return;
          var same = (m.email && String(c.email || '').toLowerCase() === m.email) ||
                     (m.sid && String(c.sid || '') === String(m.sid)) ||
                     matchesMe(c.by, m);
          if (same) {
            if (c.photo !== m.photo) { c.photo = m.photo; changed = true; }
            if (m.email && !c.email) { c.email = m.email; changed = true; }
            c.av = (m.name || 'ط').charAt(0);
          }
        });
      });
      if (changed) writeJSON('artnest_gallery_meta_v1', g);
    }
    return changed;
  }

  function syncAdminRecord(m) {
    var db = readJSON('fanoon_admin_db_v3', null);
    if (!db || !Array.isArray(db.students)) return;
    var changed = false;
    db.students.forEach(function (s) {
      if (!s) return;
      var same = (m.email && String(s.email || '').toLowerCase() === m.email) ||
                 (m.sid && String(s.sid || '') === String(m.sid));
      if (same && s.photo !== m.photo) { s.photo = m.photo; changed = true; }
    });
    if (changed) writeJSON('fanoon_admin_db_v3', db);
  }

  function syncAccount(m) {
    var list = readJSON('artnest_accounts_v1', []);
    if (!Array.isArray(list)) return;
    var changed = false;
    list.forEach(function (a) {
      if (!a) return;
      if (m.email && String(a.email || '').toLowerCase() === m.email && a.photo !== m.photo) {
        a.photo = m.photo; changed = true;
      }
    });
    if (changed) writeJSON('artnest_accounts_v1', list);
  }

  function rerender(m) {
    try { if (window.applyStudentProfile) window.applyStudentProfile(); } catch (e) {}
    try { if (window.__stuRenderReviews) window.__stuRenderReviews(); } catch (e) {}
    try { if (window.__ARTNEST_REFRESH_REVIEWS) window.__ARTNEST_REFRESH_REVIEWS(); } catch (e) {}
    try { if (window.renderGallery) window.renderGallery(); } catch (e) {}
    try { if (window.renderMyWorks) window.renderMyWorks(); } catch (e) {}
    try { if (window.startFooterReviewStrip) window.startFooterReviewStrip(); } catch (e) {}
  }

  /* Apply the photo to every element that visibly belongs to me. */
  function applyToDom(m) {
    if (!m.photo) return;
    var sels = [
      '.who .av', '.profile-chip .av', '.profile-hero .pav',
      '#pfAvatar', '#my_photoPrev', '.mentor-av[data-me]'
    ];
    sels.forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (el) { setAvatarEl(el, m.name, m.photo); });
    });
    /* Profile hero <img> */
    var img = document.getElementById('pfAvatarImg');
    var txt = document.getElementById('pfAvatarTxt');
    if (img && txt) { img.src = m.photo; img.style.display = 'block'; txt.style.display = 'none'; }
    /* Review + comment + work surfaces */
    document.querySelectorAll('.cmt-i, .rev-card, .review-item, .work, .comment-row').forEach(function (box) {
      fixNode(box, m);
    });
  }

  var running = false;
  function syncAll() {
    if (running) return;
    running = true;
    try {
      var m = me();
      if (!m.photo) { running = false; return; }
      syncAccount(m);
      syncAdminRecord(m);
      patchStoredData(m);
      applyToDom(m);
      rerender(m);
    } catch (e) { /* never break the page */ }
    running = false;
  }

  /* Called by the photo save/delete handlers. */
  function setMyPhoto(photo) {
    var s = session() || {};
    var email = String(s.email || '').toLowerCase();
    if (!email) return;
    var p = profileFor(email);
    p.photo = photo || '';
    if (s.name && !p.name) p.name = s.name;
    if (s.sid && !p.sid) p.sid = s.sid;
    writeJSON(profileKey(email), p);
    var m = me();
    m.photo = photo || '';
    syncAccount(m);
    syncAdminRecord(m);
    patchStoredData(m);
    if (photo) applyToDom(m);
    rerender(m);
  }

  /* Watch dynamically rendered lists (reviews/comments/works). */
  function watch() {
    if (!('MutationObserver' in window)) return;
    var t = null;
    var obs = new MutationObserver(function (muts) {
      var m = me();
      if (!m.photo) return;
      var hit = false;
      muts.forEach(function (mu) {
        if (mu.type === 'childList' && mu.addedNodes.length) {
          mu.addedNodes.forEach(function (n) { if (n.nodeType === 1) { fixNode(n, m); hit = true; } });
        }
      });
      if (hit) {
        clearTimeout(t);
        t = setTimeout(function () { applyToDom(me()); }, 80);
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  window.__syncAvatarEverywhere = syncAll;
  window.__setMyPhotoEverywhere = setMyPhoto;
  window.__avatarMe = me;

  function boot() {
    syncAll();
    watch();
    /* A few delayed passes catch late renders (fonts/images/inline scripts). */
    setTimeout(syncAll, 400);
    setTimeout(syncAll, 1400);
    setTimeout(syncAll, 3000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) syncAll(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
