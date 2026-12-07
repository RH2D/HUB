/*
 * RH3D Hub: shared sign-in and backend calls for the hub and every tool page.
 * Load it after config.js:  <script src="../../config.js"></script><script src="../../shared/hub.js"></script>
 *
 *   Hub.ready()                 resolves once you are signed in (shows the sign-in screen if needed)
 *   Hub.api("ledger").call(fn, ...args)   calls that tool's Apps Script backend with your sign-in
 *   Hub.signOut()
 *   Hub.renewQuietly()          gets a new sign-in without showing the sign-in screen (for pages left open all day)
 *   Hub.expiresAt()             when the current sign-in runs out (ms), or 0
 *   Hub.root                    URL of the hub's home page
 *
 * Any element with data-hub-account gets "you@… · Sign out". Any link with data-hub-home goes to the hub.
 *
 * Security notes
 *   - The Google ID token is the only credential. It lives at most 1 hour and is sent in the
 *     POST body (never in a URL). Each backend verifies it with Google and checks the email.
 *   - What this file reads from the token (email, expiry) is only for display and timing.
 *     The page never decides who is allowed; the backends do.
 */
(function () {
  "use strict";
  // Refuse to run inside a frame (stops another site from overlaying the hub).
  if (window.top !== window.self) { document.documentElement.innerHTML = ""; throw new Error("RH3D Hub refuses to run in a frame."); }

  var CFG = window.HUB_CONFIG || {};
  var SCRIPT = document.currentScript && document.currentScript.src;
  var ROOT = new URL("../", SCRIPT || location.href).href;          // hub root (folder above shared/)
  var K_TOKEN = "rh3dhub.idt", K_HINT = "rh3dhub.hint";
  var MARGIN = 3 * 60 * 1000;                                          // renew 3 minutes before expiry

  var token = null, claims = null, waiters = [], gisPromise = null, gate = null, autoTried = false;

  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); }
    catch (e) { return null; }
  }
  function decode(jwt) {
    try {
      var p = String(jwt).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      while (p.length % 4) p += "=";
      var bytes = Uint8Array.from(atob(p), function (c) { return c.charCodeAt(0); });
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) { return null; }
  }
  function fresh(c) { return !!c && typeof c.exp === "number" && c.exp * 1000 - Date.now() > MARGIN; }
  function aud(c) { return c && c.aud === CFG.googleClientId; }

  // A token from earlier in this browser, if it is still fresh. It is only reused until it expires.
  (function restore() {
    var t = ls(K_TOKEN), c = t && decode(t);
    if (fresh(c) && aud(c)) { token = t; claims = c; } else if (t) ls(K_TOKEN, null);
  })();

  /* ---------- Google Identity Services ---------- */

  function loadGis() {
    if (gisPromise) return gisPromise;
    gisPromise = new Promise(function (resolve, reject) {
      if (window.google && google.accounts && google.accounts.id) return resolve();
      var s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { gisPromise = null; reject(new Error("Can't load Google sign-in. Check your internet connection.")); };
      document.head.appendChild(s);
    }).then(function () {
      google.accounts.id.initialize({
        client_id: CFG.googleClientId,
        callback: onCredential,
        auto_select: true,               // returning user: signs in without a click where the browser allows
        login_hint: ls(K_HINT) || undefined,
        cancel_on_tap_outside: false,
        context: "signin",
        itp_support: true,
        use_fedcm_for_prompt: true
      });
    });
    return gisPromise;
  }

  function onCredential(resp) {
    var c = decode(resp && resp.credential);
    if (!c || !aud(c) || !fresh(c)) { showGate("Google sent a sign-in this page can't use. Try again."); return; }
    token = resp.credential; claims = c;
    ls(K_TOKEN, token);
    if (c.email) ls(K_HINT, c.email);
    hideGate();
    paintAccount();
    var w = waiters; waiters = [];
    w.forEach(function (f) { f(token); });
  }

  /** Resolves with a fresh token. Shows the sign-in screen until you sign in. */
  function getToken() {
    if (token && fresh(claims)) return Promise.resolve(token);
    token = null; claims = null; ls(K_TOKEN, null);
    return new Promise(function (resolve) {
      waiters.push(resolve);
      showGate();
    });
  }

  /** Forget the current token (the server refused it) and get a new one. */
  function renew(message, chooseAgain) {
    token = null; claims = null; ls(K_TOKEN, null);
    if (chooseAgain) {
      autoTried = true;                 // don't silently pick the same account again
      ls(K_HINT, null);
      if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    }
    return new Promise(function (resolve) { waiters.push(resolve); showGate(message); });
  }

  /** A new token without the sign-in screen: Google's quiet re-sign-in for a returning user.
      Resolves with the token, or rejects after `ms` if the browser wants a click. */
  function renewQuietly(ms) {
    if (token && fresh(claims)) return Promise.resolve(token);
    return new Promise(function (resolve, reject) {
      var done = false;
      var w = function (t) { if (!done) { done = true; clearTimeout(timer); resolve(t); } };
      var timer = setTimeout(function () {
        if (done) return;
        done = true; waiters = waiters.filter(function (f) { return f !== w; });
        reject(new Error("Sign in again to keep this page up to date."));
      }, ms || 20000);
      waiters.push(w);
      loadGis().then(function () { google.accounts.id.prompt(); }).catch(function () {});
    });
  }

  function signOut() {
    token = null; claims = null; ls(K_TOKEN, null); ls(K_HINT, null);
    autoTried = true;
    loadGis().then(function () { google.accounts.id.disableAutoSelect(); }).catch(function () {});
    paintAccount();
    showGate("You are signed out.");
  }

  /* ---------- sign-in screen ---------- */

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }

  function showGate(message) {
    if (!/\.apps\.googleusercontent\.com$/.test(CFG.googleClientId || "")) {
      message = "Sign-in is not set up yet: add your Google client ID to config.js (see SETUP.md).";
    }
    if (!gate) {
      gate = el("div", "hub-gate");
      gate.setAttribute("role", "dialog");
      gate.setAttribute("aria-modal", "true");
      gate.setAttribute("aria-labelledby", "hub-gate-title");
      var box = el("div", "hub-gate-box");
      var logo = el("img", "hub-gate-logo"); logo.src = ROOT + "icons/icon.svg"; logo.alt = "";
      var h = el("h1", "hub-gate-title", CFG.title || "RH3D Tools"); h.id = "hub-gate-title";
      var p = el("p", "hub-gate-text", "Sign in with your Google account to open your tools.");
      var btn = el("div", "hub-gate-btn");
      var msg = el("p", "hub-gate-msg"); msg.setAttribute("role", "status");
      var note = el("p", "hub-gate-note", "Your data stays in your Google Sheets. Each tool checks your sign-in with Google before it shows anything.");
      box.append(logo, h, p, btn, msg, note);
      gate.append(box);
      document.body.append(gate);
    }
    document.documentElement.classList.add("hub-locked");
    gate.hidden = false;
    var msgEl = gate.querySelector(".hub-gate-msg");
    msgEl.textContent = message || "";
    if (!/\.apps\.googleusercontent\.com$/.test(CFG.googleClientId || "")) return;

    loadGis().then(function () {
      var slot = gate.querySelector(".hub-gate-btn");
      slot.textContent = "";
      var dark = matchMedia("(prefers-color-scheme: dark)").matches;
      google.accounts.id.renderButton(slot, { type: "standard", theme: dark ? "filled_black" : "outline",
        size: "large", text: "signin_with", shape: "pill", logo_alignment: "left", width: 260 });
      // Try a quiet sign-in once per page load for a returning user.
      if (!autoTried) { autoTried = true; google.accounts.id.prompt(); }
    }).catch(function (e) { msgEl.textContent = e.message; });
  }

  function hideGate() {
    if (gate) gate.hidden = true;
    document.documentElement.classList.remove("hub-locked");
  }

  function paintAccount() {
    document.querySelectorAll("[data-hub-account]").forEach(function (box) {
      box.textContent = "";
      if (!claims) return;
      var who = el("span", "hub-email", claims.email || "Signed in");
      who.title = claims.email || "";
      var b = el("button", "hub-signout", "Sign out");
      b.type = "button";
      b.addEventListener("click", signOut);
      box.append(who, b);
    });
    document.querySelectorAll("a[data-hub-home]").forEach(function (a) { a.href = ROOT; });
  }

  /* ---------- calling a tool's backend ---------- */

  function toolCfg(id) {
    var t = (CFG.tools || []).filter(function (x) { return x.id === id; })[0];
    if (!t) throw new Error("Unknown tool: " + id);
    // A tool with `backend: "<other id>"` uses that tool's Apps Script (the dashboard reads the ledger's).
    if (!t.api && t.backend && t.backend !== id) return toolCfg(t.backend);
    return t;
  }

  async function post(url, body) {
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, 60000);
    var r;
    try {
      r = await fetch(url, {
        method: "POST",
        // text/plain keeps this a "simple" request, which Apps Script accepts from other sites.
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
        credentials: "omit",            // never send Google cookies: avoids the multi-account bug
        redirect: "follow",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: ctl.signal
      });
    } catch (e) {
      throw new Error(e && e.name === "AbortError" ? "Google took too long to answer. Try again." : "Can't reach Google. Check your internet connection.");
    } finally { clearTimeout(timer); }
    try { return await r.json(); }
    catch (e) { throw new Error("The backend sent an unexpected answer. Check that its web app is deployed with access for Anyone."); }
  }

  function api(id) {
    return {
      call: async function (fn) {
        var args = Array.prototype.slice.call(arguments, 1);
        var url = String(toolCfg(id).api || "").trim();
        if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
          throw new Error("This tool's backend URL is missing in config.js (see SETUP.md).");
        }
        var t = await getToken();
        for (var attempt = 0; ; attempt++) {
          var d = await post(url, { idToken: t, fn: fn, args: args });
          if (d && d.ok) return d.result;
          if (d && d.code === "AUTH" && attempt < 3) {
            // First refusal: maybe the token just expired, get a new one quietly.
            // Later refusals: this account isn't allowed, let you choose another one.
            t = await renew(d.error, attempt > 0 || /not allowed/i.test(d.error || ""));
            continue;
          }
          var err = new Error((d && d.error) || "Unknown error");
          err.code = d && d.code;
          throw err;
        }
      }
    };
  }

  /* ---------- installable app ---------- */

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register(ROOT + "sw.js", { scope: ROOT }).catch(function () {});
    });
  }

  document.addEventListener("DOMContentLoaded", paintAccount);
  if (document.readyState !== "loading") paintAccount();

  window.Hub = {
    root: ROOT,
    config: CFG,
    ready: function () { return getToken().then(function () { return claims; }); },
    api: api,
    signOut: signOut,
    renewQuietly: renewQuietly,
    expiresAt: function () { return claims && typeof claims.exp === "number" ? claims.exp * 1000 : 0; },
    user: function () { return claims ? { email: claims.email, name: claims.name } : null; }
  };
})();
