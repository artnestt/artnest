/* ==========================================================================
   ARTNEST — API base configuration
   --------------------------------------------------------------------------
   This is the ONLY line you need to change to make the published site talk to
   your real server (shared database for all students on all devices).

   Leave it empty ('') to run in local-only mode (each browser keeps its own
   data in localStorage — good for previewing the design).

   After you deploy the server (see server/DEPLOY.md), put its public URL here,
   with no trailing slash. Examples:

     window.ARTNEST_API_BASE = 'https://api.artnest.example.com';
     window.ARTNEST_API_BASE = 'http://140.238.xx.xx:8787';

   You can also override it at runtime without editing this file, by opening:
     index.html?api=https://your-server.example.com
   ========================================================================== */
window.ARTNEST_API_BASE = '';

/* --------------------------------------------------------------------------
   Preview-mode admin hash.
   The real admin password lives ONLY on the Node server (bcrypt hash in the
   database). When this copy of the site is opened as pure static files there
   is no server to ask, so the login page compares a SHA-256 hash instead.
   This is a hash, not the password — and it is only used while no API is
   configured. Once ARTNEST_API_BASE points at a server, the server wins.
   -------------------------------------------------------------------------- */
window.ARTNEST_PREVIEW_HASH = 'd85e656b829d6aba8f3cec225a4e504c92fbaf0d75156d0cf465a60b249f9139';

/* Optional runtime override: ?api=https://your-server */
(function () {
  try {
    var m = /[?&]api=([^&#]+)/.exec(window.location.search || '');
    if (m) {
      var v = decodeURIComponent(m[1]).replace(/\/+$/, '');
      if (/^https?:\/\//i.test(v)) {
        window.ARTNEST_API_BASE = v;
        try { localStorage.setItem('artnest_api_base_override', v); } catch (e) {}
      }
    } else {
      var saved = '';
      try { saved = localStorage.getItem('artnest_api_base_override') || ''; } catch (e) {}
      if (saved && !window.ARTNEST_API_BASE) window.ARTNEST_API_BASE = saved;
    }
  } catch (e) {}

  /* ------------------------------------------------------------------
     «ربط السيرفر» — a tiny helper so the site can be pointed at its
     backend without editing any file (useful when the front end is
     hosted on GitHub Pages and the API lives on another host).
     Call from the console or from the offline banner button:
        ARTNEST_SET_API('https://artnest.vercel.app')
     ------------------------------------------------------------------ */
  window.ARTNEST_SET_API = function (url) {
    var v = String(url || '').trim().replace(/\/+$/, '');
    try {
      if (v) localStorage.setItem('artnest_api_base_override', v);
      else localStorage.removeItem('artnest_api_base_override');
    } catch (e) {}
    window.ARTNEST_API_BASE = v;
    try { location.reload(); } catch (e) {}
  };
})();
