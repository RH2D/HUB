/*
 * RH3D To-do: areas > projects > tasks (with steps), kept in the Ledger's Plan tab (backend: "ledger").
 * Views: Focus (today and this week), Projects (overview, area and project detail), Inbox (capture and
 * sort), Review (5-minute weekly review), Chair (calm view for thinking away from the PC).
 * A task's "do" date is the day you plan to do it: it then also shows on the Dashboard and the desk display.
 * Every change shows at once and is saved in the background, one call at a time.
 */
(function () {
  "use strict";
  var api = Hub.api("todo");
  var $ = function (id) { return document.getElementById(id); };
  var TODAY_MAX = 5;
  var PRIO = { 0: "Urgent", 1: "Now", 2: "Soon", 3: "Later", 4: "Parked" };   // 0 = U: has to happen today, asap
  function plabel(n) { return n === 0 ? "U" : "P" + n; }
  var D = null;                     // data from todoLoad
  var view = { name: "focus", id: "" };
  var showParked = false;
  var expanded = {};               // ids of task blocks and project cards that are open (Keep style)
  function toggleOpen(id) { if (expanded[id]) delete expanded[id]; else expanded[id] = 1; render(); }
  var PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75zM20.7 7.04a1 1 0 0 0 0-1.41l-2.33-2.33a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z"/></svg>';
  var OPEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14zM5 5h6v2H5v12h12v-6h2v8H3V5z"/></svg>';

  /* ---------- small helpers ---------- */

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(cls, text, onclick, title) {
    var b = el("button", cls, text); b.type = "button";
    if (onclick) b.onclick = onclick;
    if (title) { b.title = title; b.setAttribute("aria-label", title); }
    return b;
  }
  function say(t, bad) { $("msg").textContent = t || ""; $("msg").className = "msg" + (bad ? " bad" : ""); }
  function addDays(iso, n) { var d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function dow(iso) { return (new Date(iso + "T12:00:00Z").getUTCDay() + 6) % 7; }      // Mon 0 … Sun 6
  function daysBetween(a, b) { return Math.round((new Date(b + "T12:00:00Z") - new Date(a + "T12:00:00Z")) / 864e5); }
  var DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmt(iso) { var d = new Date(iso + "T12:00:00Z"); return DOW[dow(iso)] + " " + d.getUTCDate() + " " + MON[d.getUTCMonth()]; }
  function rel(iso) {
    var n = daysBetween(today(), iso);
    if (n === 0) return "today";
    if (n === 1) return "tomorrow";
    if (n === -1) return "yesterday";
    if (n < 0) return -n + " days ago";
    if (n < 7) return DOW[dow(iso)];
    return fmt(iso);
  }
  function nowStamp() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function localToday() { return nowStamp().slice(0, 10); }
  function today() { return localToday(); }
  function weekStart() { return addDays(today(), -dow(today())); }
  function weekEnd() { return addDays(weekStart(), 6); }
  function nextMonday() { return addDays(weekStart(), 7); }

  function areaOf(id) { return D.areas.filter(function (a) { return a.id === id; })[0] || null; }
  function projOf(id) { return D.projects.filter(function (p) { return p.id === id; })[0] || null; }
  function areaIndex(id) { for (var i = 0; i < D.areas.length; i++) if (D.areas[i].id === id) return i; return -1; }
  // Area colours: Google Keep style, the whole block is coloured. Pastel in light mode, deep in dark mode.
  var COLORS = 10, DEFAULT_ORDER = [0, 4, 2, 7, 5, 1, 3, 6, 8, 9];
  function colorNo(a) { var m = /^c(\d)$/.exec(a && a.color || ""); return m ? +m[1] : DEFAULT_ORDER[Math.max(0, areaIndex(a.id)) % COLORS]; }
  function areaColor(id) { var a = areaOf(id); return a ? "var(--k" + colorNo(a) + ")" : ""; }
  function tint(node, areaId) { var c = areaColor(areaId); if (c) { node.style.setProperty("--ac", c); node.classList.add("tinted"); } return node; }
  function open(t) { return !t.done; }
  function inInbox(t) { return !t.area && !t.project && !t.date; }   // a dated task without a home is planned already
  function cmpTask(a, b) {
    if (a.priority !== b.priority) return a.priority - b.priority;
    var as = a.sort || 1e9, bs = b.sort || 1e9; if (as !== bs) return as - bs;   // your own order (drag and drop)
    var ad = a.date || "9999", bd = b.date || "9999"; if (ad !== bd) return ad < bd ? -1 : 1;
    var au = a.due || "9999", bu = b.due || "9999"; if (au !== bu) return au < bu ? -1 : 1;
    return (a.created || "") < (b.created || "") ? -1 : 1;
  }
  function tasksWhere(f) { return D.tasks.filter(f).sort(cmpTask); }
  function projTasks(pid) { return D.tasks.filter(function (t) { return t.project === pid; }); }
  function nextAction(pid) { return tasksWhere(function (t) { return t.project === pid && open(t) && t.status !== "waiting"; })[0] || null; }
  /* Repeating tasks: same rules as the Ledger script (repeat_, nextDue_, showDate_). */
  var EVERY = { day: "Every day", workday: "Every workday", week: "Every week", month: "Every month" };
  function nextDue(r, after) {
    if (r.every === "month") {
      var d = new Date(after + "T12:00:00Z"), y = d.getUTCFullYear(), m = d.getUTCMonth();
      for (var i = 0; i < 3; i++) {
        var last = new Date(Date.UTC(y, m + i + 1, 0)).getUTCDate();
        var x = new Date(Date.UTC(y, m + i, Math.min(r.day, last), 12)).toISOString().slice(0, 10);
        if (x > after) return x;
      }
    }
    for (var n = 1; n <= 8; n++) {
      var c = addDays(after, n), w = dow(c);
      if (r.every === "day" || (r.every === "workday" && w < 5) || (r.every === "week" && w === r.day)) return c;
    }
    return addDays(after, 1);
  }
  function showDate(r, due) {
    if (r.lead !== "start") return addDays(due, -r.lead);
    if (r.every === "week") return addDays(due, -dow(due));
    if (r.every === "month") return due.slice(0, 8) + "01";
    return due;
  }
  function ordinal(n) { return n === 31 ? "last day" : n + ([, "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || "th"); }
  function repeatText(r) {
    if (!r) return "";
    return r.every === "week" ? "Every " + ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][r.day]
      : r.every === "month" ? "Monthly, " + ordinal(r.day) : EVERY[r.every];
  }
  // A repeating task is "on" from its show date until its due date; after that it is overdue and counts as urgent.
  function isActiveRepeat(t) { return open(t) && t.repeat && t.date && t.date <= today() && (!t.due || t.due >= today()); }
  function isUrgent(t) { return open(t) && (t.priority === 0 || (t.repeat && t.due && t.due < today())); }
  function isLate(t) { return open(t) && ((t.date && t.date < today()) || (t.due && t.due < today())); }

  /* ---------- saving: changes show at once, calls run one after another ---------- */

  var queue = Promise.resolve(), pending = 0, failed = false, tmpN = 0;
  function sync() {
    var s = $("sync");
    s.className = "sync " + (pending ? "busy" : failed ? "bad" : "ok");
    s.title = pending ? "Saving…" : failed ? "Something didn't save" : "Saved";
  }
  function enqueue(fn) {
    pending++; sync();
    queue = queue.then(fn).catch(function (e) { failed = true; say(e.message || String(e), true); })
      .then(function () { pending--; sync(); if (!pending && failed) { failed = false; load(true); } });
    return queue;
  }
  function payload(it) {
    var o = { id: /^tmp/.test(it.id) ? undefined : it.id, kind: it.kind, text: it.text, area: it.area || "", priority: it.priority,
              due: it.due || "", note: it.note || "", done: !!it.done };
    if (it.kind === "task") { o.project = it.project || ""; o.date = it.date || ""; o.steps = it.steps || []; o.status = it.status || ""; o.chair = !!it.chair; o.repeat = it.repeat || null; }
    if (it.kind === "area") { o.sort = it.sort; o.color = it.color || ""; }
    if (it.kind === "task" && it.sort) o.sort = it.sort;
    return o;
  }
  // A task counts toward its project's progress bar. Call with -1 before a change and +1 after it.
  function contrib(t, sign) {
    if (!t || t.kind !== "task" || !t.project) return;
    var c = D.counts[t.project] || (D.counts[t.project] = [0, 0]);
    c[1] += sign; if (t.done) c[0] += sign;
  }
  function saveItem(it) {
    enqueue(function () {
      return api.call("todoSave", payload(it)).then(function (id) { it.id = id; });
    });
  }
  // Urgent means today: an urgent task without a day gets today, so it is also on the Dashboard and the desk display.
  function urgentToday(it) { if (it.kind === "task" && it.priority === 0 && !it.date && !it.done) it.date = today(); }
  function addItem(it) {
    it.id = "tmp" + (++tmpN); it.created = nowStamp(); urgentToday(it);
    if (it.kind === "task") { it.steps = it.steps || []; it.status = it.status || ""; D.tasks.push(it); contrib(it, 1); }
    else if (it.kind === "project") D.projects.push(it);
    else D.areas.push(it);
    saveItem(it);
    return it;
  }
  function change(it, fields) {
    contrib(it, -1); Object.assign(it, fields); urgentToday(it); contrib(it, 1);
    saveItem(it); render();
  }
  function setDone(t, done) {
    contrib(t, -1); t.done = done; t.doneAt = done ? nowStamp() : ""; contrib(t, 1);
    var id = t;
    if (done && t.repeat) {
      // Same as the script: a finished copy stays, the task moves to its next time with fresh steps.
      var copy = Object.assign({}, t, { id: "tmpdone" + (++tmpN), repeat: null });
      D.tasks.push(copy); contrib(copy, 1); contrib(t, -1);
      var next = nextDue(t.repeat, t.due && t.due > today() ? t.due : today());
      Object.assign(t, { done: false, doneAt: "", due: next, date: showDate(t.repeat, next),
                         steps: (t.steps || []).map(function (x) { return { t: x.t, d: false }; }) });
      contrib(t, 1);
      enqueue(function () { return api.call("todoDone", id.id, true).then(function () { return load(true); }); });
      say("Done. Next time: " + fmt(next) + ".");
      render(); return;
    }
    enqueue(function () { return api.call("todoDone", id.id, done); });
    render();
  }
  function removeItem(it) {
    if (it.kind === "task") { contrib(it, -1); D.tasks = D.tasks.filter(function (x) { return x !== it; }); }
    if (it.kind === "project") {
      D.projects = D.projects.filter(function (x) { return x !== it; });
      D.tasks.forEach(function (t) { if (t.project === it.id) { t.project = ""; if (!t.area) t.area = it.area; } });
      delete D.counts[it.id];
    }
    if (it.kind === "area") {
      D.areas = D.areas.filter(function (x) { return x !== it; });
      D.projects.forEach(function (p) { if (p.area === it.id) p.area = ""; });
      D.tasks.forEach(function (t) { if (t.area === it.id) t.area = ""; });
    }
    enqueue(function () { return api.call("todoDelete", it.id); });
    if (view.id === it.id) location.hash = "#projects"; else render();
  }

  /* ---------- loading ---------- */

  var loading = null;
  function load(quiet) {
    if (loading) return loading;
    if (!quiet && !D) say("Loading…");
    loading = api.call("todoLoad").then(function (d) {
      d.counts = d.counts || {};
      D = d; if (!quiet) say(""); render();
    }).catch(function (e) {
      say(/Unknown action|not a function|todoLoad/i.test(e.message)
        ? "The Ledger script needs the 3.2 update for the to-do list. See apps-script/ledger/README.md."
        : e.message, true);
    }).then(function () { loading = null; });
    return loading;
  }

  /* ---------- pieces ---------- */

  function crumb(t) {
    var a = areaOf(t.area), p = projOf(t.project);
    if (!a && !p) return null;
    var c = el("span", "crumb");
    var dot = el("i", "adot"); dot.style.background = areaColor(t.area); c.append(dot);
    c.append(document.createTextNode(p ? p.text : a.text));
    return c;
  }
  function chip(cls, text, title) { var c = el("span", "chip " + cls, text); if (title) c.title = title; return c; }

  function taskRow(t, opts) {
    opts = opts || {};
    var row = el("div", "task p" + t.priority + (t.done ? " done" : "") + (isLate(t) ? " late" : ""));
    row.dataset.id = t.id;
    tint(row, t.area);
    var chk = btn("chk", "", function () { setDone(t, !t.done); }, t.done ? "Not done" : "Done");
    chk.setAttribute("role", "checkbox"); chk.setAttribute("aria-checked", String(!!t.done));
    var main = el("div", "tmain");
    main.tabIndex = 0;
    var hasSteps = !!(t.steps && t.steps.length), isOpen = !!expanded[t.id];
    // Every block opens and closes like a Keep note (details, note, steps); the pencil opens the editor.
    var act = function () { if (!suppressClick) toggleOpen(t.id); };
    main.onclick = act;
    main.onkeydown = function (e) { if (e.key === "Enter") act(); };
    main.setAttribute("aria-expanded", String(isOpen));
    main.append(el("div", "ttext", t.text));
    var meta = el("div", "tmeta");
    if (t.priority === 0 && !t.done) meta.append(chip("urg", "U Urgent"));
    else if (isUrgent(t)) meta.append(chip("urg", "Overdue"));
    if (t.repeat && !t.done) meta.append(chip("rep", "↻ " + repeatText(t.repeat)));
    if (t.priority === 1 && !t.done) meta.append(chip("pri", "P1"));
    if (t.priority >= 3 && !t.done) meta.append(chip("lo", "P" + t.priority + " " + PRIO[t.priority]));
    if (!opts.noCrumb) { var c = crumb(t); if (c) meta.append(c); }
    if (t.date && !opts.noDate && !t.done && !isActiveRepeat(t) && !isUrgent(t))
      meta.append(chip(t.date < today() ? "bad" : "", (t.repeat ? "Shows " : "Do ") + rel(t.date)));
    if (t.due && !t.done) {
      var n = daysBetween(today(), t.due);
      meta.append(chip(n < 0 ? "bad" : n <= 3 ? "warn" : "", (n < 0 ? "Was due " : "Due ") + rel(t.due), "Deadline " + fmt(t.due)));
    }
    if (t.steps && t.steps.length) {
      var dn = t.steps.filter(function (s) { return s.d; }).length;
      meta.append(chip("steps", dn + "/" + t.steps.length + " steps"));
    }
    if (t.status === "waiting") meta.append(chip("wait", "Waiting"));
    if (t.chair) meta.append(chip("chair", "Chair", "A thinking task for the comfy chair"));
    if (t.note && !isOpen) meta.append(chip("hasnote", "Note"));
    if (t.done && t.doneAt) meta.append(chip("", "Done " + rel(t.doneAt.slice(0, 10))));
    if (meta.childNodes.length) main.append(meta);
    row.append(chk, main);
    var ed = btn("ib edit", "", function () { editTask(t); }, "Edit");
    ed.innerHTML = PENCIL; row.append(ed);
    if (!t.done) {
      var w = btn("ib when", "", function (e) { whenMenu(t, e.currentTarget); }, "When will you do it?");
      w.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 2h2v2h6V2h2v2h3v18H4V4h3zm-1 8v10h12V10zm0-4v2h12V6z"/></svg>';
      row.append(w);
    }
    if (isOpen) {
      var info = el("div", "tinfo");
      var add = function (k, v) { if (!v) return; var d = el("div", "ti"); d.append(el("span", "tk", k), el("span", null, v)); info.append(d); };
      var a = areaOf(t.area), pj = projOf(t.project);
      add("Where", pj ? (a ? a.text + " › " : "") + pj.text : a ? a.text : "Inbox");
      add("Priority", plabel(t.priority) + " " + PRIO[t.priority]);
      if (t.repeat) {
        add("Repeat", repeatText(t.repeat));
        if (t.due) add(t.done ? "Was due" : "Next due", fmt(t.due) + (t.done ? "" : " (" + rel(t.due) + ")"));
        if (t.date && t.date !== t.due && !t.done) add("Shows from", fmt(t.date));
      } else {
        if (t.date) add("Do on", fmt(t.date) + " (" + rel(t.date) + ")");
        if (t.due) add("Deadline", fmt(t.due) + " (" + rel(t.due) + ")");
      }
      if (t.status === "waiting") add("Status", "Waiting on someone");
      if (t.chair) add("Chair", "A thinking task, away from the PC");
      if (t.done && t.doneAt) add("Done", fmt(t.doneAt.slice(0, 10)) + " " + t.doneAt.slice(11));
      if (t.created) add("Added", fmt(t.created.slice(0, 10)));
      if (t.note) row.append(el("div", "tnote", t.note));
    }
    if (isOpen && hasSteps) {
      var sb = el("div", "tsteps");
      t.steps.forEach(function (st, i) {
        var l = el("label", "tstep" + (st.d ? " done" : ""));
        var c = el("input"); c.type = "checkbox"; c.checked = st.d;
        c.onchange = function () {
          var steps = t.steps.map(function (x, j) { return { t: x.t, d: j === i ? c.checked : x.d }; });
          change(t, { steps: steps });
        };
        l.append(c, el("span", null, st.t)); sb.append(l);
      });
      row.append(sb);
    }
    if (isOpen) row.append(info);   // order when open: note, steps, then the details
    return row;
  }

  function list(tasks, opts, empty) {
    var box = el("div", "list");
    tasks.forEach(function (t) { box.append(taskRow(t, opts)); });
    if (!tasks.length && empty) box.append(el("p", "empty", empty));
    if (tasks.length > 1) draggable(box, tasks);
    return box;
  }

  /* ---------- reorder: hold a task, then drag it ---------- */

  var suppressClick = false;
  function draggable(box, tasks) {
    box.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || e.target.closest("button, input, select, textarea, label, a")) return;
      var row = e.target.closest(".task"); if (!row || row.parentNode !== box) return;
      var sx = e.clientX, sy = e.clientY, timer, drag = null, pid = e.pointerId;
      function cancel() { clearTimeout(timer); document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up); }
      function start() {
        var r = row.getBoundingClientRect();
        drag = { dy: sy - r.top, ph: el("div", "task-ph") };
        drag.ph.style.height = r.height + "px";
        row.after(drag.ph);
        row.classList.add("dragging");
        row.style.width = r.width + "px"; row.style.left = r.left + "px"; row.style.top = r.top + "px";
        if (navigator.vibrate) navigator.vibrate(15);
        document.body.classList.add("dragmode");
      }
      function move(ev) {
        if (ev.pointerId !== pid) return;
        if (!drag) { if (Math.abs(ev.clientX - sx) > 6 || Math.abs(ev.clientY - sy) > 6) cancel(); return; }
        ev.preventDefault();
        row.style.top = (ev.clientY - drag.dy) + "px";
        var rows = Array.prototype.filter.call(box.children, function (c) { return c.classList.contains("task") && c !== row; });
        var before = null;
        for (var i = 0; i < rows.length; i++) { var b = rows[i].getBoundingClientRect(); if (ev.clientY < b.top + b.height / 2) { before = rows[i]; break; } }
        if (before) box.insertBefore(drag.ph, before); else box.append(drag.ph);
        if (ev.clientY < 60) scrollBy(0, -12); else if (ev.clientY > innerHeight - 60) scrollBy(0, 12);
      }
      function up() {
        cancel();
        if (!drag) return;
        suppressClick = true; setTimeout(function () { suppressClick = false; }, 50);
        document.body.classList.remove("dragmode");
        drag.ph.replaceWith(row);
        row.classList.remove("dragging"); row.style.width = row.style.left = row.style.top = "";
        var byId = {}; tasks.forEach(function (t) { byId[t.id] = t; });
        var order = Array.prototype.filter.call(box.children, function (c) { return c.classList.contains("task"); })
          .map(function (c) { return byId[c.dataset.id]; }).filter(Boolean);
        dropped(order, byId[row.dataset.id]);
      }
      timer = setTimeout(start, e.pointerType === "mouse" ? 250 : 400);
      document.addEventListener("pointermove", move, { passive: false });
      document.addEventListener("pointerup", up);
      document.addEventListener("pointercancel", up);
    });
  }
  // Stops the page from scrolling under your finger while you drag.
  document.addEventListener("touchmove", function (e) { if (document.body.classList.contains("dragmode")) e.preventDefault(); }, { passive: false });

  function dropped(order, t) {
    var i = order.indexOf(t);
    // The list is sorted by priority, so a task dropped among other priorities takes its neighbour's.
    var prev = order[i - 1], next = order[i + 1];
    var np = t.priority;
    if (prev && np < prev.priority) np = prev.priority;
    if (next && np > next.priority) np = next.priority;
    // Fresh numbers for this list, in steps of 10, keeping the order you see.
    var changes = [];
    order.forEach(function (x, k) { var v = (k + 1) * 10; if (x.sort !== v) { x.sort = v; changes.push([x.id, v]); } });
    if (np !== t.priority) {
      say("Moved to " + plabel(np) + " " + PRIO[np] + ".");
      change(t, { priority: np });
    }
    if (changes.length) enqueue(function () { return api.call("todoReorder", changes.filter(function (c) { return !/^tmp/.test(c[0]); })); });
    render();
  }
  function section(title, sub, body, cls) {
    var s = el("section", "sec" + (cls ? " " + cls : ""));
    var h = el("h2", null, title);
    if (sub) h.append(el("span", "sub", sub));
    s.append(h);
    if (body) s.append(body);
    return s;
  }
  function fold(title, tasks, opts) {
    var d = el("details", "fold");
    d.append(el("summary", null, title + " (" + tasks.length + ")"));
    d.append(list(tasks, opts));
    return d;
  }

  /* ---------- when menu ---------- */

  function whenMenu(t, anchor) {
    var m = $("menu"); m.textContent = "";
    var opts = [["Today", today()], ["Tomorrow", addDays(today(), 1)]];
    if (dow(today()) < 4) opts.push(["Later this week (Fri)", addDays(weekStart(), 4)]);
    opts.push(["Next week (Mon)", nextMonday()], ["No date", ""]);
    opts.forEach(function (o) {
      var b = btn("mi" + (t.date === o[1] ? " on" : ""), o[0], function () { closeMenu(); change(t, { date: o[1] }); });
      if (o[1]) b.append(el("span", "mk", fmt(o[1])));
      m.append(b);
    });
    var pick = el("label", "mi pick", "Pick a day ");
    var inp = el("input"); inp.type = "date"; inp.value = t.date || "";
    inp.onchange = function () { if (inp.value) { closeMenu(); change(t, { date: inp.value }); } };
    pick.append(inp); m.append(pick);
    m.hidden = false;
    var r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(r.right - mw, innerWidth - mw - 8)) + "px";
    m.style.top = (r.bottom + mh + 8 < innerHeight ? r.bottom + 4 : Math.max(8, r.top - mh - 4)) + "px";
    setTimeout(function () { document.addEventListener("click", outside, true); });
  }
  function outside(e) { if (!$("menu").contains(e.target)) closeMenu(); }
  function closeMenu() { $("menu").hidden = true; document.removeEventListener("click", outside, true); }

  /* ---------- views ---------- */

  function render() {
    if (!D) return;
    closeMenu();
    var inbox = D.tasks.filter(function (t) { return open(t) && inInbox(t); }).length;
    $("inboxCount").textContent = inbox; $("inboxCount").hidden = !inbox;
    document.querySelectorAll("#tabs a").forEach(function (a) {
      var on = a.dataset.v === view.name || (a.dataset.v === "projects" && (view.name === "area" || view.name === "project"));
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    document.body.classList.toggle("calm", view.name === "chair");
    var v = $("view"), y = scrollY; v.textContent = "";
    ({ focus: vFocus, projects: vProjects, area: vArea, project: vProject, inbox: vInbox, review: vReview, chair: vChair }[view.name] || vFocus)(v);
    $("quickWhere").textContent = quickTarget().label;
    if (renderKeepScroll) scrollTo(0, y);
    renderKeepScroll = true;
  }
  var renderKeepScroll = false;

  function vFocus(v) {
    var t0 = today(), we = weekEnd();
    var urgent = tasksWhere(isUrgent);
    var notWaiting = function (t) { return open(t) && t.status !== "waiting" && !isUrgent(t); };
    var late = tasksWhere(function (t) { return notWaiting(t) && t.date && t.date < t0 && !isActiveRepeat(t); });
    var todays = tasksWhere(function (t) { return notWaiting(t) && (t.date === t0 || isActiveRepeat(t)); });
    var week = tasksWhere(function (t) { return notWaiting(t) && t.date > t0 && t.date <= we; });
    var soon = tasksWhere(function (t) { return notWaiting(t) && !t.repeat && t.due && (!t.date || t.date > we) && daysBetween(t0, t.due) <= 14; })
      .sort(function (a, b) { return a.due < b.due ? -1 : 1; });
    var waiting = tasksWhere(function (t) { return open(t) && t.status === "waiting"; });
    var doneToday = D.tasks.filter(function (t) { return t.done && (t.doneAt || "").slice(0, 10) === t0; });
    var doneWeek = D.tasks.filter(function (t) { return t.done && (t.doneAt || "").slice(0, 10) >= weekStart(); }).length;

    var head = el("div", "hello");
    head.append(el("div", "big", fmt(t0).replace(/^(\w+)/, function (d) { return { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" }[d]; })));
    var left = todays.length;
    head.append(el("div", "sub", left ? left + (left === 1 ? " task" : " tasks") + " for today" + (doneToday.length ? ", " + doneToday.length + " done already" : "") + ". " + doneWeek + " done this week."
      : doneToday.length ? "All done for today (" + doneToday.length + "). Nice work." : "Nothing planned for today yet."));
    v.append(head);

    if (D.goals && D.goals.length) {
      var g = el("div", "goals");
      g.append(el("span", "gl", "This week's goals"));
      D.goals.forEach(function (x) {
        var b = btn("goal" + (x.done ? " done" : ""), x.text, function () {
          x.done = !x.done; enqueue(function () { return api.call("todoDone", x.id, x.done); }); render();
        }, x.done ? "Reached. Press to undo." : "Press when reached");
        g.append(b);
      });
      v.append(g);
    }

    if (urgent.length) v.append(section("Urgent", "Today, as soon as you can", list(urgent, { noDate: true }), "urgent"));
    if (late.length) v.append(section("From before", "Still open. Do it today, give it a new day, or drop it.", list(late), "late"));
    var tb = list(todays, { noDate: true }, "Pick up to " + TODAY_MAX + " things from This week or Projects with the calendar button.");
    var ts = section("Today", todays.length > TODAY_MAX ? todays.length + " planned, more than " + TODAY_MAX + ". Move some to another day?" : todays.length + " of " + TODAY_MAX, tb, "today");
    if (todays.length > TODAY_MAX) ts.classList.add("over");
    v.append(ts);
    if (week.length) v.append(section("Rest of this week", null, list(week)));
    if (soon.length) v.append(section("Deadlines coming up", "Not planned for this week yet", list(soon)));
    if (waiting.length) v.append(section("Waiting on someone", null, list(waiting)));
    if (doneToday.length) v.append(fold("Done today", doneToday));
  }

  function projCard(p) {
    var c = tint(el("div", "proj" + (p.done ? " finished" : "")), p.area);
    c.tabIndex = 0;
    var isOpen = !!expanded[p.id];
    // Click opens the card in place (its tasks with checkboxes); the buttons go to the project page or edit it.
    c.onclick = function (e) { if (!e.target.closest("button, input, label")) toggleOpen(p.id); };
    c.onkeydown = function (e) { if (e.key === "Enter" && e.target === c) toggleOpen(p.id); };
    c.setAttribute("aria-expanded", String(isOpen));
    var top = el("div", "ptop");
    top.append(el("span", "pname", (isOpen ? "▴ " : "▾ ") + p.text));
    if (p.priority <= 1 && !p.done) top.append(chip(p.priority ? "pri" : "urg", plabel(p.priority)));
    if (p.due && !p.done) { var n = daysBetween(today(), p.due); top.append(chip(n < 0 ? "bad" : n <= 7 ? "warn" : "", "Due " + rel(p.due))); }
    if (p.done) top.append(chip("good", "Finished"));
    var go = btn("ib sm", "", function () { location.hash = "#p/" + p.id; }, "Open project page"); go.innerHTML = OPEN;
    var pe = btn("ib sm", "", function () { editProject(p); }, "Edit project"); pe.innerHTML = PENCIL;
    top.append(go, pe);
    c.append(top);
    var cnt = D.counts[p.id] || [0, 0];
    var bar = el("div", "pbar"); var fill = el("i"); fill.style.width = (cnt[1] ? Math.round(cnt[0] / cnt[1] * 100) : 0) + "%";
    bar.append(fill);
    var prog = el("div", "pprog"); prog.append(bar, el("span", null, cnt[0] + "/" + cnt[1]));
    c.append(prog);
    if (isOpen) {
      var tl = el("div", "ptasks");
      var ts = tasksWhere(function (t) { return t.project === p.id && open(t) && (showParked || t.priority !== 4); });
      ts.forEach(function (t) {
        var l = el("label", "tstep");
        var cb = el("input"); cb.type = "checkbox";
        cb.onchange = function () { setDone(t, true); };
        var tx = el("span", null, t.text);
        if (t.priority === 0) tx.prepend(el("b", "pu", "U "));
        l.append(cb, tx);
        var ed = btn("ib sm", "", function () { editTask(t); }, "Edit task"); ed.innerHTML = PENCIL;
        var r = el("div", "ptask"); r.append(l, ed); tl.append(r);
      });
      if (!ts.length) tl.append(el("p", "empty", "No open tasks."));
      var add = el("input", "padd"); add.placeholder = "Add a task (Enter)";
      add.onkeydown = function (e) {
        if (e.key === "Enter" && add.value.trim()) {
          var q = parseQuick(add.value.trim());
          addItem({ kind: "task", text: q.text, priority: q.priority, area: p.area, project: p.id, date: "", due: "", note: "" });
          render(); var n = document.querySelector('[data-pid="' + p.id + '"] .padd'); if (n) n.focus();
        }
      };
      tl.append(add);
      c.append(tl);
    } else if (!p.done) {
      var na = nextAction(p.id);
      c.append(el("div", "pnext" + (na ? "" : " none"), na ? "Next: " + na.text : "No next step yet"));
    }
    c.dataset.pid = p.id;
    return c;
  }

  function vProjects(v) {
    var bar = el("div", "toolbar");
    bar.append(el("h1", null, "Projects"));
    var sp = el("span", "grow"); bar.append(sp);
    var parkedN = D.projects.filter(function (p) { return p.priority === 4 && !p.done; }).length
      + D.tasks.filter(function (t) { return t.priority === 4 && open(t) && !t.project && t.area; }).length;
    if (parkedN) bar.append(btn("btn ghost sm" + (showParked ? " on" : ""), (showParked ? "Hide" : "Show") + " parked (" + parkedN + ")", function () { showParked = !showParked; render(); }));
    bar.append(btn("btn ghost sm", "+ Area", function () { editArea(null); }));
    bar.append(btn("btn sm", "+ Project", function () { editProject(null); }));
    v.append(bar);
    if (!D.areas.length && !D.projects.length) {
      var e = el("div", "card hint");
      e.append(el("p", null, "No areas yet. Areas are the big parts of your work (Money, Comeback, Virtu E3…). Projects sit inside them, tasks inside projects."));
      e.append(btn("btn sm", "Import your master list", function () { location.hash = "#inbox"; setTimeout(function () { var d = $("importBox"); if (d) { d.open = true; d.scrollIntoView(); } }, 50); }));
      v.append(e);
    }
    var grid = el("div", "areas");
    var groups = D.areas.slice();
    if (D.projects.some(function (p) { return !areaOf(p.area); })) groups.push({ id: "", text: "No area", kind: "area" });
    groups.forEach(function (a) {
      var projs = D.projects.filter(function (p) { return (a.id ? p.area === a.id : !areaOf(p.area)) && !p.done && (showParked || p.priority !== 4); })
        .sort(function (x, y) { return x.priority - y.priority || ((x.due || "9") < (y.due || "9") ? -1 : 1); });
      var loose = D.tasks.filter(function (t) { return a.id && t.area === a.id && !t.project && open(t) && (showParked || t.priority !== 4); });
      var finished = D.projects.filter(function (p) { return a.id && p.area === a.id && p.done; }).length;
      if (!a.id && !projs.length) return;
      var card = el("section", "area");
      tint(card, a.id);
      var h = el("div", "ahead");
      var name = el(a.id ? "a" : "span", "aname", a.text); if (a.id) name.href = "#a/" + a.id;
      h.append(name);
      var allOpen = D.tasks.filter(function (t) { return a.id && t.area === a.id && open(t); }).length;
      h.append(el("span", "acount", allOpen + " open"));
      if (a.id) { var ae = btn("ib sm", "", function () { editArea(a); }, "Edit area"); ae.innerHTML = PENCIL; h.append(ae); }
      card.append(h);
      projs.forEach(function (p) { card.append(projCard(p)); });
      if (loose.length) {
        var l = el("a", "loose", loose.length + (loose.length === 1 ? " task" : " tasks") + " without a project");
        l.href = "#a/" + a.id;
        var na = loose.sort(cmpTask)[0];
        card.append(l);
        card.append(el("div", "pnext", "Next: " + na.text));
      }
      var hidden = showParked ? 0 : D.projects.filter(function (p) { return a.id && p.area === a.id && !p.done && p.priority === 4; }).length
        + D.tasks.filter(function (t) { return a.id && t.area === a.id && !t.project && open(t) && t.priority === 4; }).length;
      if (!projs.length && !loose.length) card.append(el("p", "empty", hidden ? "Only parked things here." : "Nothing open here."));
      if (hidden) { var hp = el("a", "fin", hidden + " parked, hidden"); hp.href = "#a/" + a.id; card.append(hp); }
      if (finished) card.append(el("div", "fin", finished + " finished " + (finished === 1 ? "project" : "projects")));
      grid.append(card);
    });
    v.append(grid);
  }

  function vArea(v) {
    var a = areaOf(view.id);
    if (!a) { v.append(el("p", "empty", "That area is gone.")); return; }
    var bar = el("div", "toolbar");
    var back = el("a", "back", "Projects"); back.href = "#projects";
    bar.append(back, el("h1", null, a.text));
    tint(bar, a.id); bar.classList.add("banner");
    bar.append(el("span", "grow"));
    bar.append(btn("btn ghost sm", "Edit", function () { editArea(a); }));
    bar.append(btn("btn sm", "+ Project", function () { editProject(null, a.id); }));
    v.append(bar);
    var projs = D.projects.filter(function (p) { return p.area === a.id; }).sort(function (x, y) { return (x.done - y.done) || x.priority - y.priority; });
    if (projs.length) { var g = el("div", "projgrid"); projs.forEach(function (p) { g.append(projCard(p)); }); v.append(section("Projects", null, g)); }
    var loose = tasksWhere(function (t) { return t.area === a.id && !t.project; });
    var act = loose.filter(function (t) { return open(t) && t.priority !== 4; });
    var parked = loose.filter(function (t) { return open(t) && t.priority === 4; });
    var done = loose.filter(function (t) { return t.done; });
    var s = section("Tasks without a project", null, list(act, { noCrumb: true }, "None."));
    if (parked.length) s.append(fold("Parked", parked, { noCrumb: true }));
    if (done.length) s.append(fold("Done lately", done, { noCrumb: true }));
    v.append(s);
  }

  function vProject(v) {
    var p = projOf(view.id);
    if (!p) { v.append(el("p", "empty", "That project is gone.")); return; }
    var a = areaOf(p.area);
    var bar = el("div", "toolbar");
    var back = el("a", "back", a ? a.text : "Projects"); back.href = a ? "#a/" + a.id : "#projects";
    bar.append(back, el("h1", null, p.text), el("span", "grow"));
    bar.append(btn("btn ghost sm", "Edit", function () { editProject(p); }));
    tint(bar, p.area); bar.classList.add("banner");
    v.append(bar);
    var meta = el("div", "pmeta");
    meta.append(chip("p" + p.priority, plabel(p.priority) + " " + PRIO[p.priority]));
    if (p.due) { var n = daysBetween(today(), p.due); meta.append(chip(n < 0 && !p.done ? "bad" : n <= 7 && !p.done ? "warn" : "", "Due " + fmt(p.due) + " (" + rel(p.due) + ")")); }
    if (p.done) meta.append(chip("good", "Finished"));
    var cnt = D.counts[p.id] || [0, 0];
    var bar2 = el("div", "pbar wide"); var fill = el("i"); fill.style.width = (cnt[1] ? Math.round(cnt[0] / cnt[1] * 100) : 0) + "%"; bar2.append(fill);
    meta.append(bar2, el("span", "muted", cnt[0] + " of " + cnt[1] + " done"));
    v.append(meta);
    if (p.note) v.append(el("p", "note", p.note));
    var all = tasksWhere(function (t) { return t.project === p.id; });
    var act = all.filter(function (t) { return open(t) && t.priority !== 4; });
    var parked = all.filter(function (t) { return open(t) && t.priority === 4; });
    var done = all.filter(function (t) { return t.done; });
    var s = section("Tasks", null, list(act, { noCrumb: true }, "No open tasks. Add the next step above, or mark the project finished."));
    if (parked.length) s.append(fold("Parked", parked, { noCrumb: true }));
    if (done.length) s.append(fold("Done lately", done, { noCrumb: true }));
    v.append(s);
    if (!act.length && !p.done) v.append(btn("btn ghost", "Mark project finished", function () { change(p, { done: true }); }));
  }

  function whereSelect(t, includeInbox) {
    var s = el("select", "where");
    if (includeInbox !== false) s.append(new Option("Inbox (not sorted)", "|"));
    var groups = D.areas.slice();
    groups.forEach(function (a) {
      var og = document.createElement("optgroup"); og.label = a.text;
      og.append(new Option(a.text, a.id + "|"));
      D.projects.filter(function (p) { return p.area === a.id && (!p.done || p.id === t.project); }).forEach(function (p) {
        og.append(new Option(a.text + " › " + p.text, a.id + "|" + p.id));
      });
      s.append(og);
    });
    var orphans = D.projects.filter(function (p) { return !areaOf(p.area) && (!p.done || p.id === t.project); });
    if (orphans.length) {
      var og = document.createElement("optgroup"); og.label = "No area";
      orphans.forEach(function (p) { og.append(new Option(p.text, "|" + p.id)); });
      s.append(og);
    }
    s.value = (t.area || "") + "|" + (t.project || "");
    if (s.selectedIndex < 0) s.value = "|";
    return s;
  }
  function readWhere(s) {
    var parts = s.value.split("|"), p = projOf(parts[1]);
    return { area: p ? p.area : parts[0], project: parts[1] || "" };
  }

  function vInbox(v) {
    var bar = el("div", "toolbar"); bar.append(el("h1", null, "Inbox")); v.append(bar);
    var items = tasksWhere(function (t) { return open(t) && inInbox(t); });
    var s = el("section", "sec");
    s.append(el("p", "muted", items.length ? "Everything you capture lands here. Give each one a home when you have a minute, or open it for more."
      : "The Inbox is empty. Anything you add with the box above lands here."));
    var box = el("div", "list");
    items.forEach(function (t) {
      var row = taskRow(t);
      var sel = whereSelect(t);
      sel.setAttribute("aria-label", "Move to");
      sel.onchange = function () { change(t, readWhere(sel)); };
      row.insertBefore(sel, row.querySelector(".when"));
      box.append(row);
    });
    s.append(box);
    v.append(s);
    v.append(dumpBox());
    v.append(importBox());
  }

  function dumpBox() {
    var s = section("Brain dump", "One thing per line. It all goes to the Inbox.");
    var ta = el("textarea", "dump"); ta.rows = 5; ta.placeholder = "Answer the vendor about kit pricing\nBuy M3 screws\nIdea: macropad stand…";
    var b = btn("btn sm", "Add to Inbox", function () {
      var lines = ta.value.split(/\n/).map(function (x) { return x.replace(/^\s*[-*•]\s*/, "").trim(); }).filter(Boolean);
      if (!lines.length) return;
      lines.forEach(function (x) { var q = parseQuick(x); addItem({ kind: "task", text: q.text, priority: q.priority, area: "", project: "", date: "", due: "", note: "" }); });
      ta.value = ""; say(lines.length + (lines.length === 1 ? " task" : " tasks") + " added to the Inbox."); render();
    });
    var row = el("div", "row"); row.append(b);
    s.append(ta, row);
    return s;
  }

  /* ---------- import (outline text, e.g. pasted from a chat) ---------- */

  // "# Area (P1)" or "**1. Area (P1)**" starts an area, "## Project" a project, "- task" a task,
  // an indented "- step" a step of the task above. In a task: P1-P4 or !1-!4, @2026-12-20 (deadline),
  // ~chair, ~wait. If the text has no bullets at all, every line is a task.
  function parseImport(text) {
    var lines = text.replace(/\r/g, "").split("\n");
    var hasBullets = lines.some(function (l) { return /^\s*[-*•]\s+\S/.test(l); });
    var out = [], area = "", project = "", areaPrio = -1, last = null;
    // -1 = not given. U (urgent) is written (U), [U], !U or "U:" at the start.
    function prioIn(s) {
      if (/(?:^|\s)(?:\(U\)|\[U\]|!U\b|U:)/.test(s) || /^\s*U\s+[-–]/.test(s)) return 0;
      var m = /(?:^|\s|\()(?:P|!)([1-4])\b\)?/.exec(s); return m ? parseInt(m[1], 10) : -1;
    }
    function pick(a, b) { return a >= 0 ? a : b >= 0 ? b : 2; }
    function clean(s) {
      return s.replace(/\*\*/g, "").replace(/^\s*\d+[.)]\s*/, "").replace(/\s*\((?:P[1-4])[^)]*\)\s*/g, " ")
        .replace(/(?:^|\s)(?:P|!)[1-4](?=\s|$|:)/g, " ").replace(/(?:^|\s)(?:\(U\)|\[U\]|!U\b|U:)/g, " ").replace(/\s+/g, " ").trim().replace(/[:\s]+$/, "");
    }
    lines.forEach(function (raw) {
      if (!raw.trim()) return;
      var h2 = /^\s*##\s+(.+)/.exec(raw), h1 = !h2 && (/^\s*#\s+(.+)/.exec(raw) || /^\s*\*\*(.+)\*\*\s*$/.exec(raw));
      if (h2) {
        project = clean(h2[1]); last = null;
        out.push({ kind: "project", text: project, area: area, priority: pick(prioIn(h2[1]), areaPrio) });
        return;
      }
      if (h1) { area = clean(h1[1]); project = ""; areaPrio = prioIn(h1[1]); last = null; out.push({ kind: "area", text: area, area: area }); return; }
      var b = /^(\s*)[-*•]\s+(.+)/.exec(raw);
      if (!b && hasBullets) return;
      var indent = b ? b[1].replace(/\t/g, "  ").length : 0, body = b ? b[2] : raw.trim();
      if (indent >= 2 && last) { last.steps.push({ t: clean(body), d: false }); return; }
      var due = (/@(\d{4}-\d{2}-\d{2})/.exec(body) || [])[1] || "";
      var chair = /~chair\b/i.test(body), wait = /~wait\b/i.test(body);
      var txt = clean(body.replace(/@\d{4}-\d{2}-\d{2}/, "").replace(/~(chair|wait)\b/gi, ""));
      if (!txt) return;
      var pri = pick(prioIn(body), areaPrio);
      last = { kind: "task", text: txt, area: area, project: project, priority: pri, due: due, date: pri === 0 ? today() : "", chair: chair,
               status: wait ? "waiting" : "", steps: [] };
      out.push(last);
    });
    // Leave out tasks that are already in the list (same text in the same area).
    var have = {};
    D.tasks.forEach(function (t) { var a = areaOf(t.area); have[(a ? a.text : "").toLowerCase() + "|" + t.text.toLowerCase()] = 1; });
    return out.filter(function (x) { return x.kind !== "task" || !have[(x.area || "").toLowerCase() + "|" + x.text.toLowerCase()]; });
  }

  function importBox() {
    var d = el("details", "card import"); d.id = "importBox";
    d.append(el("summary", null, "Import a whole list"));
    var help = el("p", "muted small");
    help.innerHTML = "Paste an outline, for example the master list from the chat. <code># Area (P1)</code> or a bold line starts an area, "
      + "<code>## Project</code> a project, <code>- task</code> a task, an indented <code>- step</code> a step. In a task you can write "
      + "<code>P1</code>…<code>P4</code>, <code>@2026-12-20</code> for a deadline, <code>~chair</code> and <code>~wait</code>. Tasks already in the list are skipped.";
    var ta = el("textarea", "dump"); ta.rows = 10; ta.placeholder = "# Comeback (P1)\n## Comeback video\n- Outline @2026-12-18\n- Shoot\n  - Lights\n  - B-roll of the printer\n- Teaser on Discord and IG";
    var prev = el("div", "preview");
    var go = btn("btn sm", "Import", null); go.hidden = true;
    var check = btn("btn ghost sm", "Check", function () {
      var items = parseImport(ta.value); prev.textContent = "";
      var n = { area: 0, project: 0, task: 0 };
      items.forEach(function (x) { n[x.kind]++; });
      var newAreas = items.filter(function (x) { return x.kind === "area" && !D.areas.some(function (a) { return a.text.toLowerCase() === x.text.toLowerCase(); }); }).length;
      if (!n.task && !n.project) { prev.append(el("p", "muted", "Nothing new to import.")); go.hidden = true; return; }
      prev.append(el("p", null, "This adds " + n.task + " tasks" + (n.project ? ", " + n.project + " projects" : "") + (newAreas ? " and " + newAreas + " new areas" : "") + ":"));
      var ul = el("ul", "plist");
      items.forEach(function (x) {
        var li = el("li", "k-" + x.kind, x.text);
        if (x.kind === "task") {
          li.prepend(el("b", "pp p" + x.priority, plabel(x.priority)));
          if (x.due) li.append(el("span", "muted", " · due " + x.due));
          if (x.steps.length) li.append(el("span", "muted", " · " + x.steps.length + " steps"));
        }
        ul.append(li);
      });
      prev.append(ul);
      go.hidden = false;
      go.onclick = function () {
        go.disabled = true; say("Importing…");
        enqueue(function () {
          return api.call("todoImport", items).then(function (k) {
            ta.value = ""; prev.textContent = ""; go.hidden = true; d.open = false;
            say("Imported " + k + " items."); return load(true);
          }).then(function () { go.disabled = false; });
        });
      };
    });
    var row = el("div", "row"); row.append(check, go);
    d.append(help, ta, row, prev);
    return d;
  }

  /* ---------- weekly review ---------- */

  function vReview(v) {
    var bar = el("div", "toolbar"); bar.append(el("h1", null, "Weekly review")); v.append(bar);
    v.append(el("p", "muted intro", "Five minutes, ideally on Friday or in the chair. Go top to bottom, then you're done."));
    var t0 = today();
    // The week you plan: the rest of this week until Wednesday, from Thursday on the next one.
    var planStart = dow(t0) <= 2 ? t0 : nextMonday();
    var planEnd = addDays(planStart, 4 - dow(planStart));
    var n = 0;
    function step(title, sub, body) { n++; var s = section(n + ". " + title, sub, body, "step"); v.append(s); return s; }

    var inbox = D.tasks.filter(function (t) { return open(t) && inInbox(t); }).length;
    var a1 = el("div", "row left");
    a1.append(el("span", inbox ? "" : "good", inbox ? inbox + " waiting to be sorted." : "Empty. ✓"));
    if (inbox) { var go = el("a", "btn sm", "Sort the Inbox"); go.href = "#inbox"; a1.append(go); }
    step("Empty the Inbox", null, a1);

    var done = D.tasks.filter(function (t) { return t.done && (t.doneAt || "").slice(0, 10) >= addDays(t0, -6); })
      .sort(function (a, b) { return a.doneAt < b.doneAt ? 1 : -1; });
    var s2 = step("Look at what you did", done.length ? done.length + (done.length === 1 ? " task" : " tasks") + " in the last 7 days" : "Nothing ticked in the last 7 days. Small steps count too.");
    if (done.length) {
      var ul = el("ul", "donelist");
      done.slice(0, 30).forEach(function (t) { var li = el("li", null, t.text); var c = crumb(t); if (c) li.append(c); ul.append(li); });
      s2.append(ul);
    }

    var late = tasksWhere(function (t) { return open(t) && t.date && t.date < t0 && !t.repeat; });
    step("Leftovers", late.length ? "Give each a new day, no date, or open it and delete it." : "No leftovers. ✓", late.length ? list(late) : null);

    var planned = {};
    for (var d = planStart; d <= planEnd; d = addDays(d, 1)) planned[d] = 0;
    D.tasks.forEach(function (t) { if (open(t) && planned[t.date] != null) planned[t.date]++; });
    var days = el("div", "days");
    Object.keys(planned).forEach(function (d) { var c = el("div", "day" + (planned[d] > TODAY_MAX ? " over" : "")); c.append(el("b", null, DOW[dow(d)]), el("span", null, planned[d] + "")); days.append(c); });
    var free = function (pr) { return tasksWhere(function (t) { return open(t) && !inInbox(t) && t.status !== "waiting" && t.priority === pr && (!t.date || t.date > planEnd); }); };
    var p1 = free(0).concat(free(1)), p2 = free(2);
    var s4 = step("Plan " + (planStart === t0 ? "the rest of this week" : "next week"), "Give a day to what matters most. Keep it to about " + TODAY_MAX + " a day; the rest can wait.", days);
    function dayRows(tasks, max) {
      var box = el("div", "list");
      tasks.slice(0, max).forEach(function (t) {
        var row = taskRow(t);
        var chips = el("div", "daychips");
        Object.keys(planned).forEach(function (d) {
          chips.append(btn("dc", DOW[dow(d)], function () { change(t, { date: d }); }, "Do it on " + fmt(d)));
        });
        row.insertBefore(chips, row.querySelector(".when"));
        box.append(row);
      });
      if (tasks.length > max) box.append(el("p", "muted", (tasks.length - max) + " more. These first."));
      return box;
    }
    s4.append(p1.length ? dayRows(p1, 10) : el("p", "empty", "Every U and P1 task has a day. ✓"));
    if (p2.length) {
      var f2 = el("details", "fold"); f2.append(el("summary", null, "P2 tasks too (" + p2.length + ")"));
      f2.append(dayRows(p2, 15)); s4.append(f2);
    }

    var dl = tasksWhere(function (t) { return open(t) && t.due && daysBetween(t0, t.due) <= 30; }).sort(function (a, b) { return a.due < b.due ? -1 : 1; });
    var pdl = D.projects.filter(function (p) { return !p.done && p.due && daysBetween(t0, p.due) <= 30; });
    var s5 = step("Deadlines in the next 30 days", dl.length || pdl.length ? null : "None. ✓");
    if (pdl.length) { var g = el("div", "projgrid"); pdl.forEach(function (p) { g.append(projCard(p)); }); s5.append(g); }
    if (dl.length) s5.append(list(dl));

    var stuck = D.projects.filter(function (p) { return !p.done && p.priority !== 4 && !nextAction(p.id); });
    var s6 = step("Projects with no next step", stuck.length ? "Add one small next step, park the project, or mark it finished." : "Every project has a next step. ✓");
    if (stuck.length) { var g2 = el("div", "projgrid"); stuck.forEach(function (p) { g2.append(projCard(p)); }); s6.append(g2); }

    var fin = el("p", "muted outro", "That's it. Close the laptop. 🙂");
    v.append(fin);
  }

  /* ---------- chair ---------- */

  function vChair(v) {
    var h = el("div", "hello");
    h.append(el("div", "big", "Chair time"), el("div", "sub", "No rush. Think, sort, plan. The rest of the list can wait."));
    v.append(h);
    var think = tasksWhere(function (t) { return open(t) && t.chair; });
    v.append(section("Thinking tasks", think.length ? null : "Mark a task as a chair task (open it, tick “Chair task”) to see it here.", think.length ? list(think) : null));
    var inbox = D.tasks.filter(function (t) { return open(t) && inInbox(t); }).length;
    var acts = el("div", "bigacts");
    var r = el("a", "bigact", "Weekly review"); r.href = "#review"; r.append(el("span", null, "5 minutes, top to bottom"));
    var i = el("a", "bigact", "Inbox"); i.href = "#inbox"; i.append(el("span", null, inbox ? inbox + " to sort" : "empty"));
    acts.append(r, i);
    v.append(acts);
    v.append(dumpBox());
  }

  /* ---------- drawer editors ---------- */

  var drawerItem = null;
  function openDrawer(title, build) {
    var d = $("drawer"); d.textContent = "";
    var h = el("div", "dhead"); h.append(el("h2", null, title), btn("ib", "✕", closeDrawer, "Close"));
    d.append(h);
    var body = el("div", "dbody"); d.append(body);
    build(body, d);
    d.hidden = false; $("scrim").hidden = false;
    document.body.classList.add("drawer-open");
    var f = d.querySelector("textarea, input"); if (f && matchMedia("(pointer:fine)").matches) f.focus();
  }
  function closeDrawer() {
    $("drawer").hidden = true; $("scrim").hidden = true; drawerItem = null;
    document.body.classList.remove("drawer-open");
  }
  function field(label, input, cls) {
    var l = el("label", "fld" + (cls ? " " + cls : "")); l.append(el("span", null, label), input); return l;
  }
  function prioPicker(val) {
    var box = el("div", "seg"); box.value = val;
    [0, 1, 2, 3, 4].forEach(function (p) {
      var b = btn("p" + p + (p === val ? " on" : ""), plabel(p) + " " + PRIO[p], function () {
        box.value = p; box.querySelectorAll("button").forEach(function (x) { x.classList.remove("on"); }); b.classList.add("on");
      });
      box.append(b);
    });
    return box;
  }
  function dateInput(val, quick) {
    var w = el("div", "dates");
    var i = el("input"); i.type = "date"; i.value = val || "";
    w.append(i);
    (quick || []).forEach(function (q) { w.append(btn("btn ghost xs", q[0], function () { i.value = q[1]; })); });
    w.append(btn("btn ghost xs", "Clear", function () { i.value = ""; }));
    w.input = i;
    return w;
  }
  function toggle(label, on, hint) {
    var l = el("label", "tog"); var c = el("input"); c.type = "checkbox"; c.checked = !!on;
    l.append(c, el("span", null, label)); if (hint) l.append(el("small", null, hint));
    l.input = c; return l;
  }
  function delButton(label, onDelete) {
    return btn("btn ghost danger", label, function (e) {
      var b = e.currentTarget;
      if (!b.dataset.armed) {
        b.dataset.armed = "1"; b.textContent = "Press again to delete";
        setTimeout(function () { if (b.isConnected) { delete b.dataset.armed; b.textContent = label; } }, 3000);
        return;
      }
      closeDrawer(); onDelete();
    });
  }

  function repeatEditor(cur, onToggle) {
    var box = el("div", "repeat");
    var every = el("select");
    [["", "Does not repeat"], ["day", "Every day"], ["workday", "Every workday (Mon–Fri)"], ["week", "Every week"], ["month", "Every month"]]
      .forEach(function (o) { every.append(new Option(o[1], o[0])); });
    var wday = el("select"); ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].forEach(function (d, i) { wday.append(new Option("on " + d, i)); });
    var mday = el("select"); for (var i = 1; i <= 31; i++) mday.append(new Option("on the " + ordinal(i), i));
    var lead = el("select");
    lead.append(new Option("Show it from the start of the period", "start"), new Option("Show it some days before", "days"));
    var days = el("input"); days.type = "number"; days.min = 0; days.max = 60; days.className = "days-in";
    var daysLbl = el("span", "muted small", "days before (0 = on the day)");
    var next = el("p", "muted small rnext");
    var r = cur || {};
    every.value = r.every || ""; wday.value = r.every === "week" ? r.day : dow(today()); mday.value = r.every === "month" ? r.day : +today().slice(8);
    lead.value = r.lead == null || r.lead === "start" ? "start" : "days"; days.value = typeof r.lead === "number" ? r.lead : 3;
    var row2 = el("div", "rrow"); row2.append(wday, mday);
    var row3 = el("div", "rrow"); row3.append(lead, days, daysLbl);
    function read() {
      if (!every.value) return null;
      return { every: every.value, day: every.value === "week" ? +wday.value : every.value === "month" ? +mday.value : 0,
               lead: lead.value === "start" ? "start" : Math.max(0, Math.min(60, parseInt(days.value, 10) || 0)) };
    }
    function update() {
      var on = !!every.value;
      wday.hidden = every.value !== "week"; mday.hidden = every.value !== "month"; row2.hidden = !(every.value === "week" || every.value === "month");
      row3.hidden = !on; days.hidden = daysLbl.hidden = lead.value !== "days";
      var x = read();
      if (x) { var d = nextDue(x, addDays(today(), -1)), s = showDate(x, d); next.textContent = "First time: " + fmt(d) + (s !== d ? ", shows from " + fmt(s) : "") + ". Overdue counts as urgent."; }
      next.hidden = !on;
      onToggle(on);
    }
    [every, wday, mday, lead, days].forEach(function (e) { e.onchange = e.oninput = update; });
    box.append(every, row2, row3, next);
    update();
    box.read = read;
    return box;
  }

  function editTask(t, defaults) {
    var isNew = !t;
    t = t || Object.assign({ kind: "task", text: "", area: "", project: "", priority: 2, date: "", due: "", note: "", steps: [], status: "", chair: false }, defaults || {});
    drawerItem = t;
    openDrawer(isNew ? "New task" : "Task", function (b, d) {
      var text = el("textarea", "ttl"); text.rows = 2; text.value = t.text; text.maxLength = 300;
      b.append(field("What", text));
      var where = whereSelect(t); b.append(field("Where", where));
      var pr = prioPicker(t.priority); b.append(field("Priority", pr));
      var dd = dateInput(t.date, [["Today", today()], ["Tomorrow", addDays(today(), 1)], ["Next Mon", nextMonday()]]);
      b.append(field("Do on", dd));
      var du = dateInput(t.due); b.append(field("Deadline", du));
      var dateFields = [dd.parentNode, du.parentNode];
      var rep = repeatEditor(t.repeat, function (on) { dateFields.forEach(function (f) { f.hidden = on; }); });
      b.append(field("Repeat", rep));
      dateFields.forEach(function (f) { f.hidden = !!t.repeat; });
      var wait = toggle("Waiting on someone", t.status === "waiting");
      var chair = toggle("Chair task", t.chair, "thinking or planning, away from the PC");
      var tg = el("div", "togs"); tg.append(wait, chair); b.append(tg);

      var steps = (t.steps || []).map(function (s) { return { t: s.t, d: s.d }; });
      var sbox = el("div", "steps");
      function drawSteps() {
        sbox.textContent = "";
        steps.forEach(function (s, i) {
          var r = el("div", "step" + (s.d ? " done" : ""));
          var c = el("input"); c.type = "checkbox"; c.checked = s.d; c.onchange = function () { s.d = c.checked; drawSteps(); };
          var tx = el("input", "stext"); tx.value = s.t; tx.oninput = function () { s.t = tx.value; };
          r.append(c, tx, btn("ib sm", "✕", function () { steps.splice(i, 1); drawSteps(); }, "Remove step"));
          sbox.append(r);
        });
        var add = el("input", "sadd"); add.placeholder = "Add a step (Enter)";
        add.onkeydown = function (e) {
          if (e.key === "Enter") { e.preventDefault(); if (add.value.trim()) { steps.push({ t: add.value.trim(), d: false }); drawSteps(); sbox.querySelector(".sadd").focus(); } }
        };
        sbox.append(add);
      }
      drawSteps();
      b.append(field("Steps", sbox));
      var note = el("textarea"); note.rows = 3; note.value = t.note || ""; b.append(field("Note", note));

      var foot = el("div", "dfoot");
      if (!isNew) {
        foot.append(delButton("Delete", function () { removeItem(t); render(); }));
        foot.append(btn("btn ghost", t.done ? "Not done" : "Done", function () { closeDrawer(); setDone(t, !t.done); }));
      }
      foot.append(el("span", "grow"));
      var save = btn("btn", isNew ? "Add" : "Save", function () {
        if (!text.value.trim()) { text.focus(); return; }
        var pend = sbox.querySelector(".sadd"); if (pend && pend.value.trim()) steps.push({ t: pend.value.trim(), d: false });
        var w = readWhere(where);
        var f = { text: text.value.trim(), area: w.area, project: w.project, priority: pr.value, date: dd.input.value, due: du.input.value,
                  status: wait.input.checked ? "waiting" : "", chair: chair.input.checked, note: note.value.trim(),
                  steps: steps.filter(function (s) { return s.t.trim(); }) };
        var r = rep.read();
        f.repeat = r;
        if (r) {
          // New or changed repeat: start from the first time from today on. Unchanged: keep the current one.
          if (!t.due || JSON.stringify(r) !== JSON.stringify(t.repeat || null)) {
            f.due = nextDue(r, addDays(today(), -1)); f.date = showDate(r, f.due);
          } else { f.due = t.due; f.date = showDate(r, t.due); }
        }
        closeDrawer();
        if (isNew) { Object.assign(t, f); addItem(t); render(); } else change(t, f);
      });
      foot.append(save);
      d.append(foot);
      text.onkeydown = function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save.click(); } };
    });
  }

  function editProject(p, areaId) {
    var isNew = !p;
    p = p || { kind: "project", text: "", area: areaId || (D.areas[0] && D.areas[0].id) || "", priority: 2, due: "", note: "", done: false };
    openDrawer(isNew ? "New project" : "Project", function (b, d) {
      var name = el("input"); name.value = p.text; name.maxLength = 120; b.append(field("Name", name));
      var area = el("select");
      area.append(new Option("No area", ""));
      D.areas.forEach(function (a) { area.append(new Option(a.text, a.id)); });
      area.value = p.area || ""; b.append(field("Area", area));
      var pr = prioPicker(p.priority); b.append(field("Priority", pr));
      var du = dateInput(p.due); b.append(field("Deadline", du));
      var note = el("textarea"); note.rows = 3; note.value = p.note || ""; note.placeholder = "What does done look like?";
      b.append(field("Goal / note", note));
      var fin = toggle("Finished", p.done); if (!isNew) b.append(fin);
      var foot = el("div", "dfoot");
      if (!isNew) foot.append(delButton("Delete", function () { removeItem(p); }));
      foot.append(el("span", "grow"));
      var save = btn("btn", isNew ? "Add" : "Save", function () {
        if (!name.value.trim()) { name.focus(); return; }
        var f = { text: name.value.trim(), area: area.value, priority: pr.value, due: du.input.value, note: note.value.trim(), done: fin.input.checked };
        closeDrawer();
        if (isNew) { Object.assign(p, f); addItem(p); location.hash = "#p/" + p.id; render(); }
        else change(p, f);
      });
      foot.append(save);
      if (!isNew) b.append(el("p", "muted small", "Deleting a project keeps its tasks: they stay in the area."));
      d.append(foot);
      name.onkeydown = function (e) { if (e.key === "Enter") save.click(); };
    });
  }

  function editArea(a) {
    var isNew = !a;
    a = a || { kind: "area", text: "", sort: (D.areas.length ? D.areas[D.areas.length - 1].sort : 0) + 1 };
    openDrawer(isNew ? "New area" : "Area", function (b, d) {
      var name = el("input"); name.value = a.text; name.maxLength = 80; b.append(field("Name", name));
      var chosen = a.color || (isNew ? "c" + DEFAULT_ORDER[D.areas.length % COLORS] : "c" + colorNo(a));
      var sw = el("div", "swatches");
      for (var k = 0; k < COLORS; k++) (function (k) {
        var s = btn("sw" + ("c" + k === chosen ? " on" : ""), "", function () {
          chosen = "c" + k; sw.querySelectorAll(".sw").forEach(function (x) { x.classList.remove("on"); }); s.classList.add("on");
        }, "Colour " + (k + 1));
        s.style.background = "var(--k" + k + ")"; sw.append(s);
      })(k);
      b.append(field("Colour", sw));
      if (!isNew) {
        var mv = el("div", "row left");
        mv.append(btn("btn ghost sm", "Move up", function () { moveArea(a, -1); }), btn("btn ghost sm", "Move down", function () { moveArea(a, 1); }));
        b.append(field("Order", mv));
        b.append(el("p", "muted small", "Deleting an area moves its projects and tasks to the Inbox."));
      }
      var foot = el("div", "dfoot");
      if (!isNew) foot.append(delButton("Delete", function () { removeItem(a); }));
      foot.append(el("span", "grow"));
      var save = btn("btn", isNew ? "Add" : "Save", function () {
        if (!name.value.trim()) { name.focus(); return; }
        closeDrawer();
        if (isNew) { a.text = name.value.trim(); a.color = chosen; addItem(a); render(); } else change(a, { text: name.value.trim(), color: chosen });
      });
      foot.append(save); d.append(foot);
      name.onkeydown = function (e) { if (e.key === "Enter") save.click(); };
    });
  }
  function moveArea(a, dir) {
    var i = D.areas.indexOf(a), j = i + dir;
    if (j < 0 || j >= D.areas.length) return;
    D.areas.forEach(function (x) { if (!x.color) { x.color = "c" + colorNo(x); saveItem(x); } });   // keep colours when the order changes
    D.areas.splice(i, 1); D.areas.splice(j, 0, a);
    D.areas.forEach(function (x, k) { if (x.sort !== k + 1) { x.sort = k + 1; saveItem(x); } });
    render();
  }

  /* ---------- quick add ---------- */

  // "!1"…"!4" or "P1"…"P4" sets the priority, "!u" or "!U" makes it urgent (and due today).
  function parseQuick(s) {
    if (/(?:^|\s)!u(?=\s|$)/i.test(s)) return { text: s.replace(/(?:^|\s)!u(?=\s|$)/i, " ").trim(), priority: 0 };
    var m = /(?:^|\s)(?:!|P)([1-4])(?=\s|$)/.exec(s);
    return { text: s.replace(/(?:^|\s)(?:!|P)[1-4](?=\s|$)/, " ").trim(), priority: m ? parseInt(m[1], 10) : 2 };
  }
  function quickTarget() {
    if (view.name === "focus") return { label: "→ Today", fields: { date: today() } };
    if (view.name === "project") { var p = projOf(view.id); if (p) return { label: "→ " + p.text, fields: { area: p.area, project: p.id } }; }
    if (view.name === "area") { var a = areaOf(view.id); if (a) return { label: "→ " + a.text, fields: { area: a.id } }; }
    return { label: "→ Inbox", fields: {} };
  }
  $("quick").onsubmit = function (e) {
    e.preventDefault();
    var v = $("quickText").value.trim();
    if (!v || !D) return;
    var q = parseQuick(v);
    addItem(Object.assign({ kind: "task", text: q.text, priority: q.priority, area: "", project: "", date: "", due: "", note: "" }, quickTarget().fields));
    $("quickText").value = "";
    render();
  };

  /* ---------- routing, keys, theme ---------- */

  function route() {
    var h = location.hash.replace(/^#/, "");
    var m = /^([ap])\/(.+)$/.exec(h);
    view = m ? { name: m[1] === "a" ? "area" : "project", id: decodeURIComponent(m[2]) }
      : { name: ["focus", "projects", "inbox", "review", "chair"].indexOf(h) >= 0 ? h : "focus", id: "" };
    closeDrawer();
    renderKeepScroll = false; scrollTo(0, 0);
    render();
  }
  addEventListener("hashchange", route);
  $("scrim").onclick = closeDrawer;
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { closeMenu(); closeDrawer(); return; }
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (!typing && (e.key === "n" || e.key === "/") && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $("quickText").focus(); }
  });
  var TK = "rh3dhub.todoTheme";
  function applyTheme(t) { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
  try { applyTheme(localStorage.getItem(TK)); } catch (e) {}
  $("theme").onclick = function () {
    var dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    var t = dark ? "light" : "dark"; applyTheme(t);
    try { localStorage.setItem(TK, t); } catch (e) {}
  };
  // Pick up changes made elsewhere (Dashboard, desk display, phone) when you come back to the page.
  document.addEventListener("visibilitychange", function () { if (!document.hidden && D && !pending && $("drawer").hidden) load(true); });

  sync();
  route();
  Hub.ready().then(function () { load(); });
})();
