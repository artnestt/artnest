/* ============================================================
   ARTNEST — cloud status banner
   ------------------------------------------------------------
   Shows a small, dismissible strip when the site is running in
   local-only mode (no API reachable). Without a server every
   account lives only inside one browser, so the same login cannot
   be opened on another device and the admin dashboard cannot see
   new students. Being explicit about that is much better than a
   silent "account not found".
   ============================================================ */
(function () {
  'use strict';
  if (window.__ARTNEST_BANNER_LOADED) return;
  window.__ARTNEST_BANNER_LOADED = true;

  var TRIED = false;

  function css() {
    if (document.getElementById('artnest-cloud-css')) return;
    var s = document.createElement('style');
    s.id = 'artnest-cloud-css';
    s.textContent =
      '.anc-bar{position:fixed;inset-inline:0;bottom:0;z-index:99999;display:flex;gap:10px;align-items:center;' +
      'justify-content:center;flex-wrap:wrap;padding:10px 14px;font:600 13px/1.5 "Readex Pro",system-ui,sans-serif;' +
      'background:#1b1430;color:#fff;border-top:1px solid rgba(255,255,255,.14);box-shadow:0 -8px 24px rgba(0,0,0,.28)}' +
      '.anc-bar b{color:#ffd166}' +
      '.anc-bar button{cursor:pointer;border:0;border-radius:999px;padding:7px 14px;font:700 12px "Readex Pro",sans-serif;' +
      'background:#7c5cff;color:#fff}' +
      '.anc-bar button.ghost{background:transparent;border:1px solid rgba(255,255,255,.35);color:#fff}' +
      '.anc-bar .x{background:transparent;color:#c9c2e6;font-size:16px;padding:0 6px}';
    document.head.appendChild(s);
  }

  function connect() {
    var v = window.prompt('اكتب رابط السيرفر (مثال: https://artnest.vercel.app)\nاتركه فاضي لو السيرفر على نفس الرابط ده.', window.ARTNEST_API_BASE || '');
    if (v === null) return;
    if (window.ARTNEST_SET_API) window.ARTNEST_SET_API(v);
  }

  function show() {
    if (document.getElementById('artnest-cloud-bar')) return;
    css();
    var bar = document.createElement('div');
    bar.id = 'artnest-cloud-bar';
    bar.className = 'anc-bar';
    bar.innerHTML =
      '<span>⚠️ <b>وضع محلي:</b> المنصة مش متصلة بالسيرفر — الحسابات والبيانات مش هتتزامن بين الأجهزة.</span>' +
      '<button type="button" data-act="connect">ربط السيرفر</button>' +
      '<button type="button" class="ghost" data-act="why">ليه؟</button>' +
      '<button type="button" class="x" data-act="close" aria-label="إغلاق">✕</button>';
    bar.addEventListener('click', function (e) {
      var a = e.target && e.target.getAttribute && e.target.getAttribute('data-act');
      if (a === 'connect') connect();
      else if (a === 'why') window.alert('عشان حسابك يفتح من أي جهاز، وكل بياناتك ونشاطك تظهر في الجهاز التاني، ولما الأدمن ينشر حاجة توصل لكل الطلاب — المنصة لازم تكون متصلة بسيرفر واحد بيحفظ البيانات في قاعدة بيانات.\n\nلو السيرفر شغال على نفس رابط الصفحة دي، المشكلة اتصال مؤقت — اعمل تحديث للصفحة.\nلو الواجهة على GitHub Pages والسيرفر في مكان تاني، اضغط «ربط السيرفر» واكتب رابطه.');
      else if (a === 'close') bar.remove();
    });
    document.body.appendChild(bar);
  }

  function check() {
    if (TRIED) return;
    TRIED = true;
    /* artnest-sync sets this flag once /api/health resolves either way. */
    if (window.ARTNEST_ONLINE === false) { show(); return; }
    if (window.ARTNEST_ONLINE === true) return;
    /* No answer yet — give the health check a moment, then decide. */
    setTimeout(function () {
      if (window.ARTNEST_ONLINE === false) show();
    }, 4000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(check, 1200); });
  } else {
    setTimeout(check, 1200);
  }
})();
