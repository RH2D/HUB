'use strict';
/* Filament Manager: start. Loaded last, after every other file in js/. */
// A label's QR code opens this page with ?s=<spool id>.
function deepLink(cb) { cb(new URLSearchParams(location.search).get('s')); }
(function start() {
  bootFromCache();
  applyTheme(); render(); renderSync();
  Hub.ready().then(() => refresh());   // the hub shows its sign-in screen first if needed
})();
