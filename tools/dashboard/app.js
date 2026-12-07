/*
 * RH3D Dashboard: today, this week and the bigger goals on one screen, made for half of a
 * 1920x1080 monitor. It reads everything from the Ledger's Apps Script (dashboard()), which reads
 * the Plan tab, the work calendar and the money. You can tick tasks, goals and milestones here;
 * add and change them on the Ledger's Plan page.
 *
 * It refreshes every 3 minutes during the work day (every 15 outside it), when the window comes
 * back into view, and at midnight. The clock and the current block update on their own.
 */
(function () {
  "use strict";
  var API = Hub.api("dashboard");                 // config.js: backend "ledger"
  var K_CACHE = "rh3dhub.dash", K_THEME = "rh3dhub.dashTheme";
  var DAY_MS = 864e5;
  var TYPE_COLORS = { design: "#3F51B5", build: "#F4511E", edit: "#8E24AA", publish: "#8E24AA", admin: "#039BE5",
    review: "#039BE5", community: "#E67C73", side: "#0B8043", stream: "#D50000", "break": "#616161", lunch: "#616161", docs: "#7986CB" };
  var DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  var $ = function (id) { return document.getElementById(id); };
  var D = null, lastOk = 0, loading = false, timer = 0, lastDate = "";

  /* ---------- helpers ---------- */

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function hm(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function parseD(s) { return new Date(s + "T12:00:00"); }
  function addDays(s, n) { var d = parseD(s); d.setDate(d.getDate() + n); return ymd(d); }
  function daysBetween(a, b) { return Math.round((parseD(b) - parseD(a)) / DAY_MS); }
  function mins(t) { var m = /^(\d{1,2}):(\d{2})/.exec(t || ""); return m ? +m[1] * 60 + +m[2] : null; }
  function nowMin() { var d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
  function dur(m) { m = Math.max(0, Math.round(m)); var hh = Math.floor(m / 60), mm = m % 60; return hh ? hh + " h" + (mm ? " " + mm + " min" : "") : mm + " min"; }
  function dayLabel(s) { var d = parseD(s); return DOW[(d.getDay() + 6) % 7] + " " + d.getDate() + "." + (d.getMonth() + 1) + "."; }
  function rel(n) { return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 ? "in " + n + " days" : Math.abs(n) + " days ago"; }
  function money(v) { return "$" + Math.round(v || 0).toLocaleString("en-US"); }
  function colorOf(b) { return b.color || TYPE_COLORS[b.type] || "var(--accent)"; }
  function isLight(c) {             // light event colours (Banana, Sage) get dark text
    var m = /^#([0-9a-f]{6})$/i.exec(c || ""); if (!m) return false;
    var n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return 0.299 * r + 0.587 * g + 0.114 * b > 165;
  }
  function isBreak(b) { return /^(break|lunch|pause|oběd|obed)$/i.test(b.type); }
  var CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>';

  /* ---------- theme ---------- */

  function applyTheme(t) { if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
  applyTheme(localStorage.getItem(K_THEME));
  $("theme").onclick = function () {
    var dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    var t = dark ? "light" : "dark"; localStorage.setItem(K_THEME, t); applyTheme(t);
  };
  $("full").onclick = function () {
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(function () {});
  };
  $("reload").onclick = function () { load(true); };
  $("signin").onclick = function () { Hub.ready().then(function () { $("signin").hidden = true; load(true); }); };
  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    var k = e.key.toLowerCase();
    if (k === "r") load(true); else if (k === "f") $("full").click(); else if (k === "t") $("theme").click();
  });

  /* ---------- sync state ---------- */

  function sync(state, text) { $("sdot").className = "dot " + state; $("stext").textContent = text; }
  function syncAge() {
    if (!lastOk || loading) return;
    var age = (Date.now() - lastOk) / 6e4;
    if (age > 20) sync("warn", "Last update " + hm(new Date(lastOk)) + ", not current");
    else sync("ok", "Updated " + hm(new Date(lastOk)));
  }

  /* ---------- loading ---------- */

  function interval() {
    var w = D && D.work, m = nowMin(), s = w ? mins(w.start) : 480, e = w ? mins(w.end) : 990;
    return m >= s - 60 && m <= e + 60 ? 3 * 6e4 : 15 * 6e4;
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(function () { load(false); }, interval()); }

  async function ensureSignIn() {
    // Left open all day: renew the sign-in quietly before it runs out, instead of showing the sign-in screen.
    var left = Hub.expiresAt() - Date.now();
    if (left > 4 * 6e4) return true;
    try { await Hub.renewQuietly(20000); $("signin").hidden = true; return true; }
    catch (e) { $("signin").hidden = false; sync("warn", e.message); return false; }
  }

  async function load(manual) {
    if (loading) return;
    loading = true; sync("busy", "Updating…");
    try {
      if (!(await ensureSignIn()) && !manual) { loading = false; schedule(); return; }
      var d = await API.call("dashboard");
      if (!d || !d.date) throw new Error("The Ledger's Apps Script needs the update with dashboard() (see apps-script/ledger/README.md).");
      D = d; lastOk = Date.now(); lastDate = ymd(new Date());
      try { localStorage.setItem(K_CACHE, JSON.stringify({ at: lastOk, d: d })); } catch (e) {}
      loading = false; syncAge(); render();
    } catch (e) {
      loading = false;
      var msg = (e && e.message) || "Couldn't update.";
      if (/Unknown function|not a function|dashboard/i.test(msg)) msg = "Update the Ledger's Apps Script to 3.1 (README in apps-script/ledger).";
      sync("bad", msg);
      if (!D) { $("nowTitle").textContent = "Can't load the dashboard"; $("nowMeta").textContent = msg; }
    }
    schedule();
  }

  async function tick(id, done, li) {
    li.classList.toggle("done", done);
    try { await API.call("setPlanDone", id, done); } catch (e) { li.classList.toggle("done", !done); sync("bad", e.message); return; }
    load(true);
  }

  /* ---------- rendering ---------- */

  function render() { if (!D) return; renderClock(); renderBlocks(); renderNow(); renderTasks(); renderGoals(); renderMs(); renderUp(); renderMoney(); }

  function renderClock() {
    var d = new Date();
    $("time").textContent = hm(d);
    $("day").textContent = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    var t = ymd(d), eom = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    var left = eom.getDate() - d.getDate();
    $("sub").textContent = "Week " + isoWeek(d) + " · " + (left === 0 ? "last day of " : left + " days left in ") + d.toLocaleDateString("en-GB", { month: "long" });
    if (D && D.work) {
      var s = mins(D.work.start), e = mins(D.work.end), m = nowMin();
      $("workday").hidden = false;
      $("wfill").style.width = Math.max(0, Math.min(100, (m - s) / (e - s) * 100)) + "%";
      $("wtext").textContent = m < s ? "Starts " + D.work.start : m >= e ? "Work day done" : dur(e - m) + " left";
    }
    if (lastDate && t !== lastDate) load(false);          // midnight: a new day
  }
  function isoWeek(d) {
    var x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
    return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / DAY_MS + 1) / 7);
  }

  function blocksToday() { return D.date === ymd(new Date()) ? (D.blocks || []) : []; }

  function renderNow() {
    var bl = blocksToday(), m = nowMin(), cur = null, next = null;
    bl.forEach(function (b) {
      var s = mins(b.start), e = mins(b.end);
      if (s <= m && m < e && (!cur || isBreak(cur))) cur = b;
      else if (s > m && !next) next = b;
    });
    var box = $("now"), label = $("nowLabel"), title = $("nowTitle"), meta = $("nowMeta"), fill = $("nowFill");
    meta.textContent = "";
    box.classList.toggle("on", !!cur);   // a running block fills the panel with its colour, like the office display
    box.classList.toggle("lightc", !!cur && isLight(colorOf(cur)));
    if (cur) {
      var s = mins(cur.start), e = mins(cur.end);
      box.style.setProperty("--c", colorOf(cur));
      label.textContent = "Now · " + cur.type;
      title.textContent = cur.title || cur.type;
      meta.append(h("b", null, dur(e - m) + " left"), " · " + cur.start + "–" + cur.end);
      fill.style.width = ((m - s) / (e - s) * 100) + "%";
    } else {
      box.style.setProperty("--c", "var(--muted)");
      fill.style.width = "0";
      var first = bl[0], last = bl[bl.length - 1];
      if (D.calendarError) { label.textContent = "Calendar"; title.textContent = D.calendarError; }
      else if (!bl.length) { label.textContent = "Today"; title.textContent = "No blocks today"; meta.textContent = "Free day, or the week template isn't in the calendar."; }
      else if (m < mins(first.start)) { label.textContent = "Before work"; title.textContent = "Day starts at " + first.start; meta.append(h("b", null, "in " + dur(mins(first.start) - m))); }
      else if (m >= mins(last.end)) { label.textContent = "Done"; title.textContent = "Work day is over"; meta.textContent = D.doneToday ? D.doneToday + " things done today. Plan tomorrow before you go." : "Plan tomorrow's 3 tasks before you go."; }
      else { label.textContent = "Free"; title.textContent = next ? "Gap until " + next.start : "Free time"; if (next) meta.append(h("b", null, dur(mins(next.start) - m)), " until the next block"); }
    }
    var nx = $("nowNext"); nx.textContent = "";
    if (next) {
      nx.append(h("div", "k", "Next · " + next.type), h("div", "t", next.title || next.type), h("div", "m", next.start + "–" + next.end + " · in " + dur(mins(next.start) - m)));
    }
  }

  function renderBlocks() {
    var ol = $("blocks"), bl = blocksToday(), m = nowMin();
    ol.textContent = "";
    $("blocksHint").textContent = bl.length ? bl[0].start + "–" + bl[bl.length - 1].end + (D.skipped ? " · " + D.skipped + " skipped" : "") : "";
    if (D.calendarError) { ol.append(h("li", "empty", D.calendarError)); return; }
    if (!bl.length) { ol.append(h("li", "empty", "No blocks in the work calendar today.")); return; }
    var nowShown = false;
    bl.forEach(function (b, i) {
      var s = mins(b.start), e = mins(b.end);
      if (!nowShown && m < s && (i === 0 || mins(bl[i - 1].end) <= m)) {   // now falls in a gap before this block
        var g = h("li", "gap"); g.append(h("span", "tm", hm(new Date())), h("span", "bar"), h("span", "tx", "now · " + dur(s - m) + " free"));
        ol.append(g); nowShown = true;
      }
      var li = h("li", (e <= m ? "past" : s <= m ? "cur" : "") + (isBreak(b) ? " brk" : ""));
      li.style.setProperty("--c", colorOf(b));
      var tx = h("span", "tx"); tx.append(h("span", "ty", b.type), b.title && b.title.toLowerCase() !== b.type ? " · " + b.title : "");
      li.append(h("span", "tm", b.start + "–" + b.end), h("span", "bar"), tx);
      if (s <= m && m < e) nowShown = true;
      ol.append(li);
    });
    var cur = ol.querySelector(".cur") || ol.querySelector(".gap");
    if (cur && cur.offsetTop + cur.offsetHeight > ol.clientHeight) ol.scrollTop = cur.offsetTop - 40;
  }

  function taskLi(it, tag, tagCls) {
    var li = h("li", it.done ? "done" : "");
    var b = h("button", "tick"); b.type = "button"; b.innerHTML = CHECK;
    b.setAttribute("aria-label", it.done ? "Mark as not done" : "Mark as done");
    b.onclick = function () { tick(it.id, !li.classList.contains("done"), li); };
    li.append(b, h("span", "txt", it.text));
    if (tag) li.append(h("span", "tag" + (tagCls ? " " + tagCls : ""), tag));
    return li;
  }

  function renderTasks() {
    var ul = $("tasks"); ul.textContent = "";
    var carried = D.carried || [], today = D.today || [];
    carried.forEach(function (it) { ul.append(taskLi(it, "from " + dayLabel(it.date).split(" ")[0], "warn")); });
    today.forEach(function (it) { ul.append(taskLi(it)); });
    if (!carried.length && !today.length) ul.append(h("li", "empty", "No tasks for today. What are the 3 things that matter?"));
    var open = carried.length + today.filter(function (x) { return !x.done; }).length;
    $("tasksHint").textContent = open ? open + " open · " + D.doneToday + " done today" : D.doneToday ? "all done · " + D.doneToday + " today" : "";
    var tu = $("tomorrow"); tu.textContent = "";
    (D.tomorrow || []).forEach(function (it) { tu.append(taskLi(it)); });
    $("tmTitle").textContent = "Tomorrow, " + dayLabel(addDays(D.date, 1));
    if (!(D.tomorrow || []).length) tu.append(h("li", "empty", "Nothing planned yet."));
  }

  function renderGoals() {
    var wd = $("weekdots"); wd.textContent = "";
    var t = ymd(new Date());
    for (var i = 0; i < 7; i++) {
      var d = addDays(D.weekStart, i);
      wd.append(h("span", (d === t ? "today" : d < t ? "past" : "") + (i >= 5 ? " we" : ""), DOW[i]));
    }
    var ul = $("goals"); ul.textContent = "";
    var g = D.goals || [];
    g.forEach(function (it) { ul.append(taskLi(it)); });
    if (!g.length) {
      ul.append(h("li", "empty", "No goals for this week yet. Pick up to 3 outcomes on the Ledger's Plan page."));
      (D.lastGoals || []).filter(function (x) { return !x.done; }).forEach(function (it) {
        var li = h("li", "small"); li.append(h("span", "txt", it.text), h("span", "tag", "last week, open")); ul.append(li);
      });
    }
    var done = g.filter(function (x) { return x.done; }).length;
    $("goalsHint").textContent = g.length ? done + " of " + g.length + " done · " + (daysBetween(t, D.weekEnd) <= 0 ? "last day" : Math.max(0, daysBetween(t, addDays(D.weekStart, 4))) + " work days left") : "";
  }

  function dueTag(it) {
    if (it.done) return { t: "reached", c: "good" };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(it.date || "")) return { t: "no date", c: "" };
    var n = daysBetween(ymd(new Date()), it.date);
    return { t: n < 0 ? Math.abs(n) + " d overdue" : n === 0 ? "due today" : n === 1 ? "tomorrow" : dayLabel(it.date) + " · " + n + " d", c: n < 0 ? "bad" : n <= 3 ? "warn" : "" };
  }

  function renderMs() {
    var ul = $("ms"); ul.textContent = "";
    var list = (D.milestones || []).slice(), open = list.filter(function (x) { return !x.done; });
    var main = open[0];
    // Main one first, then the others by due date (no date last), reached ones at the end.
    list.sort(function (a, b) {
      if (a === main) return -1; if (b === main) return 1;
      if (a.done !== b.done) return a.done ? 1 : -1;
      return (a.date || "9999") < (b.date || "9999") ? -1 : 1;
    });
    list.forEach(function (it) {
      var li = h("li", (it === main ? "main " : "") + (it.done ? "done" : ""));
      var b = h("button", "tick"); b.type = "button"; b.innerHTML = CHECK;
      b.setAttribute("aria-label", it.done ? "Mark as not reached" : "Mark as reached");
      b.onclick = function () { tick(it.id, !li.classList.contains("done"), li); };
      var dt = dueTag(it);
      li.append(b, h("span", "txt", it.text));
      if (it === main) li.append(h("span", "tag main", "main"));
      li.append(h("span", "tag" + (dt.c ? " " + dt.c : ""), dt.t));
      ul.append(li);
    });
    if (!list.length) ul.append(h("li", "empty", "No milestones yet. Add your bigger goals for the coming weeks, with due dates, on the Ledger's Plan page."));
    var dated = open.filter(function (x) { return x.date; }).length;
    $("msHint").textContent = open.length ? open.length + " open" + (open.length > dated ? " · " + (open.length - dated) + " without a date" : "") : "";
  }

  function renderUp() {
    var t = ymd(new Date()), items = [];
    (D.later || []).forEach(function (x) { items.push({ d: x.date, t: x.text, k: "task" }); });
    (D.milestones || []).forEach(function (x) {
      if (!x.done && /^\d{4}-\d{2}-\d{2}$/.test(x.date || "") && x.date <= D.horizon) items.push({ d: x.date, t: x.text, k: "milestone", ms: true, over: x.date < t });
    });
    (D.events || []).forEach(function (x) { items.push({ d: x.date, t: x.title || x.kind, k: x.kind || "event" }); });
    var now = new Date(), eom = ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    if (eom <= D.horizon) items.push({ d: eom, t: "End of " + now.toLocaleDateString("en-GB", { month: "long" }), k: "", eom: true });
    items.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : (a.eom ? 1 : b.eom ? -1 : 0); });
    var ul = $("up"); ul.textContent = "";
    items.forEach(function (x) {
      var li = h("li", (x.ms ? "ms" : "") + (x.over ? " over" : "") + (x.eom ? " eom" : ""));
      li.title = rel(daysBetween(t, x.d));
      li.append(h("span", "d", x.over ? "overdue" : dayLabel(x.d)), h("span", "t", x.t), h("span", "k", x.k));
      ul.append(li);
    });
    if (!items.length) ul.append(h("li", "empty", "Nothing dated in the next two weeks."));
  }

  function renderMoney() {
    var box = $("money"), m = D.money || {};
    box.textContent = "";
    var big = h("div", "big", money(m.month)); big.append(" ", h("small", null, "earned so far"));
    var max = Math.max(m.goalTarget || 1, m.month || 0) * 1.05;
    var bar = h("div", "goalbar"), fillEl = h("i", (m.month >= m.goalMin ? "ok" : ""));
    fillEl.style.width = Math.min(100, (m.month || 0) / max * 100) + "%";
    var mk = function (v) { var b = h("b"); b.style.left = (v / max * 100) + "%"; b.title = money(v); return b; };
    bar.append(fillEl, mk(m.goalMin || 0), mk(m.goalTarget || 0));
    var lab = h("div", "goallab"); lab.append(h("span", null, "min " + money(m.goalMin)), h("span", null, "target " + money(m.goalTarget)));
    var st = h("div", "stats");
    var stat = function (k, v, cls) { var d = h("div"); d.append(h("span", null, k), h("b", cls || null, v)); st.append(d); };
    stat("3-month average", money(m.avg3));
    stat("Steady income", (m.steadyPct || 0) + " %");
    stat("Done this week", String(D.doneWeek || 0));
    stat("Last ledger entry", m.daysSinceEntry == null ? "none yet" : rel(-m.daysSinceEntry), m.daysSinceEntry > 10 ? "warn" : "");
    box.append(big, bar, lab, st);
  }

  /* ---------- start ---------- */

  try {
    var c = JSON.parse(localStorage.getItem(K_CACHE) || "null");
    if (c && c.d && c.d.date === ymd(new Date())) { D = c.d; lastOk = c.at; render(); syncAge(); }
  } catch (e) {}
  renderClock();
  setInterval(function () { renderClock(); if (D) { renderNow(); if (new Date().getSeconds() < 15) renderBlocks(); } syncAge(); }, 15000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && (!lastOk || Date.now() - lastOk > 60000)) load(false);
  });
  Hub.ready().then(function () { load(true); });
})();
