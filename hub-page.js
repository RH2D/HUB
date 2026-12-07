/* The hub's home page: one tile per tool from config.js, with a live check of each tool's backend. */
(function () {
  "use strict";
  var CFG = window.HUB_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  document.title = CFG.title || "RH3D Tools";
  $("title").textContent = CFG.title || "RH3D Tools";

  var tiles = $("tiles");
  (CFG.tools || []).forEach(function (t) {
    var li = document.createElement("li");
    var a = document.createElement("a");
    a.className = "tile"; a.href = t.path; a.dataset.tool = t.id;
    var img = document.createElement("img"); img.src = t.icon || "icons/icon.svg"; img.alt = "";
    var n = document.createElement("span"); n.className = "name"; n.textContent = t.name;
    var d = document.createElement("span"); d.className = "desc"; d.textContent = t.description || "";
    var s = document.createElement("span"); s.className = "state";
    var dot = document.createElement("span"); dot.className = "dot";
    var st = document.createElement("span"); st.className = "st"; st.textContent = "Checking…";
    s.append(dot, st);
    a.append(img, n, d, s);
    li.append(a);
    tiles.append(li);
  });

  function setState(id, state, text) {
    var a = tiles.querySelector('[data-tool="' + id + '"]');
    if (!a) return;
    a.dataset.state = state;
    a.querySelector(".st").textContent = text;
  }

  Hub.ready().then(function (me) {
    var first = (me && me.name ? me.name.split(" ")[0] : "");
    $("hello").textContent = first ? "Hi " + first + ". Pick a tool." : "Pick a tool.";
    (CFG.tools || []).forEach(function (t) {
      if (!t.api && !t.backend) { setState(t.id, "warn", "Backend URL not set in config.js"); return; }
      Hub.api(t.id).call("hubPing")
        .then(function () { setState(t.id, "ok", "Connected"); })
        .catch(function (e) { setState(t.id, "bad", e.message); });
    });
  });

  // "Install" button where the browser offers it (Chrome and Edge on Android and Windows).
  var deferred = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferred = e; $("install").hidden = false; });
  $("installBtn").addEventListener("click", function () {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.finally(function () { deferred = null; $("install").hidden = true; });
  });
  window.addEventListener("appinstalled", function () { $("install").hidden = true; });
})();

/* Links: your favourite pages under the tools, like a browser's new-tab page. They are kept in the
   Ledger Sheet's Links tab (getLinks / saveLinks), never in this repo. A copy is kept in this browser
   so the grid shows at once. Icons come from Google's favicon service, with a letter if there is none. */
(function () {
  "use strict";
  var CFG = window.HUB_CONFIG || {};
  var TOOL = CFG.linksTool || "ledger";
  if (!(CFG.tools || []).some(function (t) { return t.id === TOOL && t.api; })) return;
  var $ = function (id) { return document.getElementById(id); };
  var K = "rh3dhub.links";
  var links = [], sources = [], editing = false, editIdx = -1, saving = false;
  var COLORS = ["#00788a", "#e08a1e", "#6b5bd6", "#2f9e5b", "#d4497a", "#4a90c9", "#9a7b4f", "#b8960f", "#2c5d8a", "#a0522d"];

  function cacheGet() { try { return JSON.parse(localStorage.getItem(K) || "null"); } catch (e) { return null; } }
  function cacheSet(v) { try { localStorage.setItem(K, JSON.stringify(v)); } catch (e) {} }
  function host(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } }
  function msg(t) { $("lmsg").textContent = t || ""; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function icon(k) {
    var box = el("span", "lic"), h = host(k.url), name = k.name || h;
    var letter = function () {
      var b = el("b", "", (name || "?").slice(0, 1).toUpperCase()), n = 0;
      for (var i = 0; i < name.length; i++) n = (n * 31 + name.charCodeAt(i)) >>> 0;
      b.style.background = COLORS[n % COLORS.length];
      box.replaceChildren(b);
    };
    if (!h) { letter(); return box; }
    var img = new Image(); img.alt = ""; img.referrerPolicy = "no-referrer"; img.decoding = "async";
    img.addEventListener("error", letter);
    img.src = "https://www.google.com/s2/favicons?sz=64&domain=" + encodeURIComponent(h);
    box.append(img);
    return box;
  }

  // Groups in display order: links without a section first, then each section in order of its first link.
  function groups() {
    var out = [{ name: "", idx: [] }], by = { "": out[0] };
    links.forEach(function (k, i) {
      var n = k.section || "";
      if (!by[n]) { by[n] = { name: n, idx: [] }; out.push(by[n]); }
      by[n].idx.push(i);
    });
    return out;
  }
  function tile(k, i, g, pos) {
    var li = el("li"), a;
    if (editing) { a = el("button", "lnk"); a.type = "button"; a.title = "Edit " + (k.name || host(k.url)); a.addEventListener("click", function () { openDlg(i); }); }
    else { a = el("a", "lnk"); a.href = k.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = k.url; }
    a.append(icon(k), el("span", "lname", k.name || host(k.url)));
    li.append(a);
    if (editing) {
      var mv = el("span", "lmove");
      var l = el("button", "", "‹"), r = el("button", "", "›");
      l.type = r.type = "button"; l.setAttribute("aria-label", "Move left"); r.setAttribute("aria-label", "Move right");
      l.style.visibility = pos ? "visible" : "hidden"; r.style.visibility = pos < g.idx.length - 1 ? "visible" : "hidden";
      l.addEventListener("click", function () { swap(i, g.idx[pos - 1]); }); r.addEventListener("click", function () { swap(i, g.idx[pos + 1]); });
      mv.append(l, r); li.append(mv);
    }
    return li;
  }
  function addTile(section) {
    var li = el("li"), b = el("button", "lnk ladd"); b.type = "button";
    b.append(el("span", "lic", "+"), el("span", "lname", "Add link"));
    b.addEventListener("click", function () { openDlg(-1, section); });
    li.append(b); return li;
  }
  function render() {
    var box = $("lgroups"); box.replaceChildren();
    $("links").classList.toggle("editing", editing);
    var gs = groups(), named = gs.filter(function (g) { return g.name; });
    gs.forEach(function (g, gi) {
      if (g.name === "" && !g.idx.length && named.length && !editing) return;
      var sec = el("div", "lsec");
      if (g.name) {
        var h = el("div", "lsec-head");
        if (editing) {
          var inp = el("input", "lsec-name"); inp.value = g.name; inp.maxLength = 40; inp.setAttribute("aria-label", "Section name");
          inp.addEventListener("change", function () { renameSection(g.name, inp.value.trim()); });
          var up = el("button", "ghost sm", "↑"), dn = el("button", "ghost sm", "↓");
          up.type = dn.type = "button"; up.title = "Move section up"; dn.title = "Move section down";
          var ni = named.indexOf(g);
          up.disabled = ni === 0; dn.disabled = ni === named.length - 1;
          up.addEventListener("click", function () { moveSection(ni, -1); }); dn.addEventListener("click", function () { moveSection(ni, 1); });
          h.append(inp, up, dn);
        } else h.append(el("span", "lsec-title", g.name));
        sec.append(h);
      }
      var ul = el("ul", "lgrid");
      g.idx.forEach(function (i, pos) { ul.append(tile(links[i], i, g, pos)); });
      if (editing || gi === gs.length - 1 || (g.name === "" && !named.length)) ul.append(addTile(g.name));
      sec.append(ul);
      box.append(sec);
    });
    $("links").hidden = false;
  }
  function swap(i, j) {
    var next = links.slice(), t = next[i]; next[i] = next[j]; next[j] = t;
    links = next; render(); save(next);
  }
  function moveSection(ni, d) {
    var gs = groups(), first = gs[0], named = gs.slice(1).filter(function (g) { return g.idx.length; });
    var j = ni + d; if (j < 0 || j >= named.length) return;
    var t = named[ni]; named[ni] = named[j]; named[j] = t;
    var next = first.idx.concat.apply(first.idx, named.map(function (g) { return g.idx; })).map(function (i) { return links[i]; });
    links = next; render(); save(next);
  }
  function renameSection(from, to) {
    var next = links.map(function (k) { return k.section === from ? Object.assign({}, k, { section: to }) : k; });
    links = next; render(); save(next, to ? "Section renamed" : "Section removed");
  }

  async function save(next, okText) {
    if (saving) return false;
    saving = true; msg("Saving…");
    try {
      await Hub.api(TOOL).call("saveLinks", next);
      var d = await Hub.api(TOOL).call("getLinks");
      links = d.links || []; sources = d.sources || [];
      cacheSet(links); render(); msg(okText || "Saved"); setTimeout(function () { if ($("lmsg").textContent === (okText || "Saved")) msg(""); }, 2500);
      return true;
    } catch (e) { msg("Not saved: " + e.message); return false; }
    finally { saving = false; }
  }
  function move(i, d) {
    var next = links.slice(), j = i + d;
    if (j < 0 || j >= next.length) return;
    var t = next[i]; next[i] = next[j]; next[j] = t;
    links = next; render(); save(next);
  }

  function openDlg(i, section) {
    editIdx = i;
    var k = i >= 0 ? links[i] : { name: "", url: "", source: "", section: section || "" };
    $("lsec").value = k.section || "";
    var dl = $("lsecs"); dl.replaceChildren();
    groups().forEach(function (g) { if (g.name) dl.append(new Option(g.name)); });
    $("ldlgTitle").textContent = i >= 0 ? "Edit link" : "Add a link";
    $("lname").value = k.name || ""; $("lurl").value = k.url || "";
    var sel = $("lsrc"); sel.replaceChildren(new Option("None", ""));
    sources.forEach(function (s) { sel.append(new Option(s.name, s.id)); });
    if (k.source && !sources.some(function (s) { return s.id === k.source; })) sel.append(new Option("(removed source)", k.source));
    sel.value = k.source || "";
    $("ldel").hidden = i < 0; $("ldel").textContent = "Delete"; delete $("ldel").dataset.armed;
    $("lerr").textContent = "";
    $("ldlg").showModal();
    setTimeout(function () { (i >= 0 ? $("lname") : $("lurl")).focus(); }, 0);
  }
  $("lform").addEventListener("submit", async function (e) {
    e.preventDefault();
    var url = $("lurl").value.trim();
    if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
    if (!/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(url)) { $("lerr").textContent = "Type a web address, like patreon.com/yourpage."; return; }
    var k = { id: editIdx >= 0 ? links[editIdx].id : "", name: $("lname").value.trim(), url: url, source: $("lsrc").value,
              section: $("lsec").value.replace(/\s+/g, " ").trim() };
    var next = links.slice();
    if (editIdx >= 0 && (links[editIdx].section || "") === k.section) next[editIdx] = k;
    else {
      if (editIdx >= 0) next.splice(editIdx, 1);
      // A link goes after the last link of its section, so the section stays together.
      var at = -1; next.forEach(function (x, n) { if ((x.section || "") === k.section) at = n; });
      if (at < 0) next.push(k); else next.splice(at + 1, 0, k);
    }
    $("ldlg").close();
    await save(next);
  });
  $("ldel").addEventListener("click", async function () {
    var b = $("ldel");
    if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Delete it?"; return; }
    var next = links.slice(); next.splice(editIdx, 1);
    $("ldlg").close();
    await save(next, "Deleted");
  });
  $("lcancel").addEventListener("click", function () { $("ldlg").close(); });
  $("linksEdit").addEventListener("click", function () {
    editing = !editing;
    $("linksEdit").textContent = editing ? "Done" : "Edit";
    $("linksEdit").setAttribute("aria-pressed", String(editing));
    render();
  });

  Hub.ready().then(async function () {
    var c = cacheGet();
    if (Array.isArray(c)) { links = c; render(); }
    try {
      var d = await Hub.api(TOOL).call("getLinks");
      links = d.links || []; sources = d.sources || []; cacheSet(links); render();
    } catch (e) {
      if (/unknown action|unknown function|not.*(found|allowed)/i.test(e.message || "")) msg("Update the Ledger's Apps Script to use links.");
      else msg("Couldn't load links: " + e.message);
      if (!Array.isArray(c)) { links = []; render(); }
    }
  });
})();
