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
      if (!t.api) { setState(t.id, "warn", "Backend URL not set in config.js"); return; }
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
