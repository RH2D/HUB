/*
 * Starter page for a new hub tool: a simple list you can add to, edit and delete from.
 * The tool's id is its folder name (tools/<id>/), and must match an entry in config.js.
 * Change FIELDS to match COLUMNS in the tool's Code.gs (leave out id and updated).
 */
(function () {
  "use strict";
  var FIELDS = [
    { key: "name", label: "Name" },
    { key: "qty", label: "Quantity", type: "number" },
    { key: "note", label: "Note" }
  ];

  var TOOL = location.pathname.replace(/index\.html$/, "").split("/").filter(Boolean).pop();
  var cfg = (Hub.config.tools || []).filter(function (t) { return t.id === TOOL; })[0] || { name: "New tool" };
  var api = Hub.api(TOOL);
  var $ = function (id) { return document.getElementById(id); };
  var items = [], editId = null;

  document.title = cfg.name; $("title").textContent = cfg.name;

  FIELDS.forEach(function (f) {
    var l = document.createElement("label"); l.textContent = f.label;
    var i = document.createElement("input"); i.id = "f_" + f.key; i.type = f.type || "text";
    if (f.type === "number") { i.step = "any"; i.inputMode = "decimal"; }
    l.append(i); $("fields").append(l);
  });

  function say(t, bad) { $("msg").textContent = t || ""; $("msg").className = "msg" + (bad ? " bad" : ""); }

  function render() {
    var tb = $("table"); tb.textContent = "";
    if (!items.length) { var td = tb.insertRow().insertCell(); td.className = "empty"; td.textContent = "Nothing here yet. Add your first item above."; return; }
    var h = tb.createTHead().insertRow();
    FIELDS.forEach(function (f) { var th = document.createElement("th"); th.textContent = f.label; h.append(th); });
    h.append(document.createElement("th"));
    var body = tb.createTBody();
    items.forEach(function (it) {
      var tr = body.insertRow();
      FIELDS.forEach(function (f) { tr.insertCell().textContent = it[f.key] == null ? "" : it[f.key]; });
      var c = tr.insertCell(); c.className = "act";
      var e = document.createElement("button"); e.type = "button"; e.className = "btn ghost sm"; e.textContent = "Edit";
      e.onclick = function () { startEdit(it); };
      var d = document.createElement("button"); d.type = "button"; d.className = "btn ghost sm"; d.textContent = "Delete";
      d.onclick = function () { remove(it, d); };
      c.append(e, " ", d);
    });
  }

  function startEdit(it) {
    editId = it.id;
    FIELDS.forEach(function (f) { $("f_" + f.key).value = it[f.key] == null ? "" : it[f.key]; });
    $("formTitle").textContent = "Edit item"; $("save").textContent = "Save"; $("cancel").hidden = false;
    $("f_" + FIELDS[0].key).focus();
  }
  function resetForm() {
    editId = null; $("form").reset();
    $("formTitle").textContent = "Add an item"; $("save").textContent = "Add"; $("cancel").hidden = true;
  }

  async function load() {
    say("Loading…");
    try { items = await api.call("list"); say(""); render(); }
    catch (e) { say(e.message, true); }
  }

  $("form").onsubmit = async function (ev) {
    ev.preventDefault();
    var it = { id: editId || undefined };
    FIELDS.forEach(function (f) {
      var v = $("f_" + f.key).value.trim();
      it[f.key] = f.type === "number" && v !== "" ? Number(v) : v;
    });
    $("save").disabled = true; say("Saving…");
    try { await api.call("save", it); resetForm(); await load(); say("Saved."); }
    catch (e) { say(e.message, true); }
    finally { $("save").disabled = false; }
  };
  $("cancel").onclick = resetForm;

  async function remove(it, btn) {
    if (!btn.dataset.armed) {   // press twice to delete
      btn.dataset.armed = "1"; btn.textContent = "Confirm";
      setTimeout(function () { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Delete"; } }, 3000);
      return;
    }
    say("Deleting…");
    try { await api.call("remove", it.id); await load(); say("Deleted."); }
    catch (e) { say(e.message, true); }
  }

  Hub.ready().then(load);
})();
