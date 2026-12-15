/**
 * @OnlyCurrentDoc
 * RH3D Ledger: Apps Script backend for the RH3D Hub (version 3.3, 2026-12-15).
 * Stores income, expenses, events, audience snapshots, the plan, settings, income sources and
 * expense categories (Labels tab) and the hub's favourite links (Links tab) in this Google Sheet.
 *
 * 3.0: entries keep fee details (original amount, platform fee, payment fee, adjustment) and a link
 * to their source or category by id, so renaming one renames it on old entries too. Amounts can be
 * negative. The first request after the update moves the old Setup lists into the Labels tab.
 *
 * 3.1: milestones can have a due date (Plan tab, date column), and dashboard() feeds the hub's
 * Dashboard tool: today's blocks, tasks, week goals, milestones, what's coming up and the money.
 *
 * 3.2: the hub's To-do tool keeps its areas, projects and tasks in the Plan tab (new columns at the end:
 * area, project, priority, due, note, steps, status, chair, sort, created). A task's `date` is the day
 * you plan to do it, so it shows on the Dashboard and the desk display like any other task. A task with
 * no date stays in the to-do list only. API: todoLoad, todoSave, todoDone, todoDelete, todoImport.
 *
 * 3.3: repeating tasks (Plan column `repeat`). Ticking one, anywhere, keeps a finished copy and moves it to its next time.
 *
 * This project has two files: Auth.gs (the shared sign-in check, same in every tool) and this one.
 * The ledger page in the hub signs you in with Google; every request is checked by Auth.gs first.
 * The office display uses its own read-and-tick-only Display key (see displayCall_ below).
 *
 * Setup: see SETUP.md in rh3d-hub. Run setup() once, set OAUTH_CLIENT_ID and ALLOWED_EMAILS in
 * Script Properties, then Deploy > Web app (Execute as: Me, Who has access: Anyone).
 * "@OnlyCurrentDoc" above limits this script to this one spreadsheet.
 */

var SHEETS = {
  // amount = the final amount you got (or paid). original, the fees and the adjustment are optional
  // details in the same currency: amount = original - platform_fee - payment_fee + adjustment.
  // source is the name as text, source_id links it to a row in Labels (empty or unknown = not linked).
  Entries:  ['id', 'date', 'type', 'source', 'amount', 'currency', 'rate', 'usd', 'period_start', 'months', 'note', 'created',
             'source_id', 'original', 'platform_fee', 'payment_fee', 'adjustment'],
  Events:   ['id', 'date', 'kind', 'title', 'note', 'created'],
  Audience: ['month', 'patreon_paid', 'patreon_free', 'youtube', 'instagram', 'discord', 'updated'],
  // kind: task | goal | milestone, and for the To-do tool also area | project.
  // date: a task's do date, a goal's week (Monday), a milestone's due date. The columns after done_at
  // belong to the To-do tool: area and project hold ids of area/project rows, priority 0-4 (0 = U urgent), due = deadline,
  // steps = JSON list of {t, d}, status '' or 'waiting' (for an area: its colour c0-c9), chair = a sit-and-think task,
  // sort = order of areas, and of tasks within the same priority (drag and drop). repeat (3.3) = JSON {every: day|workday|week|month, day, lead}: see repeat_ below.
  Plan:     ['id', 'kind', 'text', 'date', 'done', 'done_at',
             'area', 'project', 'priority', 'due', 'note', 'steps', 'status', 'chair', 'sort', 'created', 'repeat'],
  Settings: ['key', 'value'],
  // Income sources (kind income) and expense categories (kind expense), in the order shown.
  // color: c1…c12 (the page's palette, adapts to dark mode) or #rrggbb. steady: counts as steady income.
  // remind: 0 off, 1 = remind when last month has no entry, 2 = when the month before last has none.
  Labels:   ['id', 'kind', 'name', 'color', 'steady', 'remind'],
  Links:    ['id', 'name', 'url', 'source_id', 'section']
};
// Columns kept as plain text so Sheets does not turn dates and months into Date values.
var TEXT_COLS = { Entries: ['id', 'date', 'period_start', 'source_id'], Events: ['id', 'date'], Audience: ['month'], Plan: ['id', 'date', 'area', 'project', 'due', 'steps', 'repeat'],
                  Settings: ['key', 'value'], Labels: ['id', 'color'], Links: ['id', 'url', 'source_id'] };

var DEFAULT_SETTINGS = {
  goalMin: 3000,
  goalTarget: 4000,
  rateCZK: 21.5,
  rateEUR: 0.86,
  sources: 'Patreon\nKo-fi\nKit vendor commissions\nAffiliate links\nYouTube ads\nSponsors | spike\nDigital sales | spike\nMakerWorld / Printables | spike\nOther | spike',
  calendarName: 'RH3D Work',
  workStart: '08:00',
  workEnd: '16:30',
  expenseCats: 'Parts & prototyping\nFilament\nTools & equipment\nVideo gear\nSoftware & subscriptions\nShipping\nGiveaways\nOffice\nOther'
};

/* ---------- API ---------- */

// Functions the hub page may call. Auth.gs checks the Google sign-in before any of them runs.
var API = {
  getAll: getAll, saveEntry: saveEntry, importEntries: importEntries, saveEvent: saveEvent,
  saveAudience: saveAudience, saveSettings: saveSettings, deleteItem: deleteItem, getRate: getRate,
  getPlan: getPlan, savePlanItem: savePlanItem, setPlanDone: setPlanDone, display: display,
  saveLabels: saveLabels, getLinks: getLinks, saveLinks: saveLinks,
  createWeekTemplate: createWeekTemplate, shiftToday: shiftToday, editDay: editDay,
  dashboard: dashboard,
  todoLoad: todoLoad, todoSave: todoSave, todoDone: todoDone, todoDelete: todoDelete, todoImport: todoImport, todoReorder: todoReorder
};

/** Run once from the editor: creates the tabs and the display key, and retires the old secret key. */
function setup() {
  ensureSheets_();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('API_KEY')) {
    props.deleteProperty('API_KEY');
    Logger.log('The old secret key is removed. The old rh3d-ledger.html file no longer works; use the hub.');
  }
  var dkey = props.getProperty('DISPLAY_KEY');
  if (!dkey) { dkey = Utilities.getUuid().replace(/-/g, '').slice(0, 20); props.setProperty('DISPLAY_KEY', dkey); }
  Logger.log('Display key (for the office display only): ' + dkey);
  checkAuthSetup();
}
/** Run this if the display key leaks, then enter the new key in the display's Wi-Fi setup. */
function newDisplayKey() { PropertiesService.getScriptProperties().deleteProperty('DISPLAY_KEY'); setup(); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.dkey) return json_(displayCall_(p));
  return ContentService.createTextOutput('RH3D Ledger API. Open it from the RH3D Hub.');
}
function doPost(e) { return hubPost_(e, API); }

function ensureSheets_() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold');
      sh.setFrozenRows(1);
      (TEXT_COLS[name] || []).forEach(function (col) {
        var c = SHEETS[name].indexOf(col) + 1;
        sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@');
      });
      if (name === 'Settings') {
        var rows = Object.keys(DEFAULT_SETTINGS).map(function (k) { return [k, String(DEFAULT_SETTINGS[k])]; });
        sh.getRange(2, 1, rows.length, 2).setValues(rows);
        sh.setColumnWidth(2, 320);
      }
    } else {
      // A tab from an older version: add the new columns at the end.
      var have = sh.getLastColumn(), want = SHEETS[name].length;
      if (have < want) {
        var head = sh.getRange(1, 1, 1, have).getValues()[0].map(function (h) { return String(h).trim(); });
        var missing = SHEETS[name].slice(have);
        if (head.join('|') !== SHEETS[name].slice(0, have).join('|')) {
          throw new Error('The ' + name + ' tab has different columns than expected. Its first row should be: ' + SHEETS[name].join(', '));
        }
        sh.getRange(1, have + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
        (TEXT_COLS[name] || []).forEach(function (col) {
          var c = SHEETS[name].indexOf(col) + 1;
          if (c > have) sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@');
        });
      }
    }
  });
  migrateLabels_();
  var first = ss.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);
}

/* ---------- reading ---------- */

function tz_() { return SpreadsheetApp.getActive().getSpreadsheetTimeZone(); }
function str_(v, fmt) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), fmt || 'yyyy-MM-dd');
  return v == null ? '' : String(v).trim();
}
function num_(v) {
  if (typeof v === 'number') return v;
  var n = parseFloat(String(v || '').replace(/\s/g, '').replace(',', '.'));
  return isFinite(n) ? n : null;
}
function rows_(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, SHEETS[name].length).getValues();
  return vals.map(function (r, i) {
    var o = { _row: i + 2 };
    SHEETS[name].forEach(function (h, j) { o[h] = r[j]; });
    return o;
  });
}

function readSettings_() {
  var s = {};
  rows_('Settings').forEach(function (r) { if (r.key) s[str_(r.key)] = r.value; });
  var get = function (k) { return s[k] != null && s[k] !== '' ? s[k] : DEFAULT_SETTINGS[k]; };
  var rateCZK = num_(get('rateCZK')) || DEFAULT_SETTINGS.rateCZK;
  var rateEUR = num_(get('rateEUR')) || DEFAULT_SETTINGS.rateEUR;
  return {
    goalMin: num_(get('goalMin')) || 3000,
    goalTarget: num_(get('goalTarget')) || 4000,
    rates: { USD: 1, CZK: rateCZK, EUR: rateEUR },
    sources: String(get('sources')).split('\n').map(function (l) { return l.trim(); }).filter(String).map(function (l) {
      var p = l.split('|');
      return { name: p[0].trim(), stable: !/spike/i.test(p[1] || '') };
    }),
    calendarName: String(get('calendarName')),
    workStart: String(get('workStart')),
    workEnd: String(get('workEnd')),
    expenseCats: String(get('expenseCats')).split('\n').map(function (l) { return l.trim(); }).filter(String)
  };
}

/* ---------- income sources and expense categories (Labels tab) ---------- */

var PALETTE_ = 12;
function kind_(v) { return /exp/i.test(String(v)) ? 'expense' : 'income'; }
function color_(v) {
  v = String(v || '').trim();
  return /^c([1-9]|1[0-2])$/.test(v) || /^#[0-9a-fA-F]{6}$/.test(v) ? v : '';
}
function readLabels_() {
  return rows_('Labels').filter(function (r) { return str_(r.name) !== ''; }).map(function (r) {
    var kind = kind_(r.kind);
    return { id: str_(r.id) || ('row' + r._row), kind: kind, name: str_(r.name), color: color_(r.color),
             steady: kind === 'income' && bool_(r.steady), remind: kind === 'income' ? Math.max(0, Math.min(2, parseInt(r.remind, 10) || 0)) : 0 };
  });
}
/** The label an entry belongs to: by its source_id, or by name when it has no id yet (a row typed in the Sheet). */
function labelIndex_(labels) {
  var byId = {}, byName = {};
  labels.forEach(function (l) { byId[l.id] = l; byName[l.kind + '|' + l.name.toLowerCase()] = byName[l.kind + '|' + l.name.toLowerCase()] || l; });
  return function (kind, sourceId, name) {
    if (sourceId && byId[sourceId] && byId[sourceId].kind === kind) return byId[sourceId];
    return byName[kind + '|' + String(name || '').toLowerCase()] || null;
  };
}

/** Once, after the update to 3.0: moves the old Setup lists into the Labels tab, keeping today's colours,
 *  and links the existing entries to them by name. Nothing is deleted. */
function migrateLabels_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('LABELS_MIGRATED')) return;
  var lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    if (props.getProperty('LABELS_MIGRATED')) return;
    var ss = SpreadsheetApp.getActive(), lab = ss.getSheetByName('Labels');
    if (lab.getLastRow() < 2) {
      var s = readSettings_(), rows = [];
      s.sources.forEach(function (x, i) { rows.push([newId_(), 'income', x.name, 'c' + (i % 9 + 1), x.stable, 0]); });
      s.expenseCats.forEach(function (x) { rows.push([newId_(), 'expense', x, '', false, 0]); });
      if (rows.length) lab.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    }
    linkEntries_(readLabels_(), null);
    props.setProperty('LABELS_MIGRATED', now_());
  } finally { lock.releaseLock(); }
}

/** Sets source_id (and the name) on entries. renamed: { labelId: true } for labels whose name changed.
 *  An entry with no link, or a link to a deleted label, gets linked when a label of its kind has its name. */
function linkEntries_(labels, renamed) {
  var sh = SpreadsheetApp.getActive().getSheetByName('Entries');
  if (sh.getLastRow() < 2) return 0;
  var H = SHEETS.Entries, cType = H.indexOf('type'), cSrc = H.indexOf('source'), cId = H.indexOf('source_id');
  var n = sh.getLastRow() - 1;
  var vals = sh.getRange(2, 1, n, H.length).getValues();
  var byId = {}; labels.forEach(function (l) { byId[l.id] = l; });
  var find = labelIndex_(labels), changed = 0;
  var names = vals.map(function (r) { return [r[cSrc]]; }), ids = vals.map(function (r) { return [r[cId]]; });
  vals.forEach(function (r, i) {
    if (str_(r[1]) === '' && str_(r[cSrc]) === '') return;
    var kind = kind_(r[cType]), sid = str_(r[cId]), cur = byId[sid];
    if (cur && cur.kind === kind) {
      if (renamed && renamed[sid] && str_(r[cSrc]) !== cur.name) { names[i][0] = cur.name; changed++; }
      return;
    }
    var l = find(kind, '', r[cSrc]);
    if (l && l.id !== sid) { ids[i][0] = l.id; changed++; }
  });
  if (changed) {
    sh.getRange(2, cSrc + 1, n, 1).setValues(names);
    sh.getRange(2, cId + 1, n, 1).setNumberFormat('@').setValues(ids);
  }
  return changed;
}

/** Saves the whole list of income sources (kind income) or expense categories (kind expense), in order.
 *  A renamed one is renamed on its entries too. A removed one leaves its entries as they are, not linked. */
function saveLabels(kind, list) {
  kind = kind_(kind);
  return withLock_(function () {
    ensureSheets_();
    var all = readLabels_(), old = {}, seen = {};
    all.forEach(function (l) { old[l.id] = l; });
    var mine = (list || []).map(function (x) {
      var name = String(x.name || '').replace(/\s+/g, ' ').trim();
      if (!name) throw new Error('Every ' + (kind === 'income' ? 'source' : 'category') + ' needs a name.');
      if (seen[name.toLowerCase()]) throw new Error('"' + name + '" is in the list twice.');
      seen[name.toLowerCase()] = true;
      var id = x.id && old[x.id] && old[x.id].kind === kind ? x.id : newId_();
      return { id: id, kind: kind, name: name, color: color_(x.color), steady: kind === 'income' && !!x.steady,
               remind: kind === 'income' ? Math.max(0, Math.min(2, parseInt(x.remind, 10) || 0)) : 0 };
    });
    var renamed = {};
    mine.forEach(function (l) { if (old[l.id] && old[l.id].name !== l.name) renamed[l.id] = true; });
    // Keep the other kind's rows where they are; this kind's rows are replaced in the new order.
    var others = all.filter(function (l) { return l.kind !== kind; });
    var rows = (kind === 'income' ? mine.concat(others) : others.concat(mine)).map(function (l) {
      return [l.id, l.kind, l.name, l.color, l.steady, l.remind];
    });
    var sh = SpreadsheetApp.getActive().getSheetByName('Labels');
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, SHEETS.Labels.length).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    var n = linkEntries_(readLabels_(), renamed);
    return { saved: mine.length, entriesUpdated: n };
  });
}

/* ---------- favourite links (Links tab) ---------- */

function readLinks_() {
  return rows_('Links').filter(function (r) { return /^https?:\/\//i.test(str_(r.url)); }).map(function (r) {
    return { id: str_(r.id) || ('row' + r._row), name: str_(r.name) || str_(r.url).replace(/^https?:\/\/(www\.)?/i, '').split('/')[0],
             url: str_(r.url), source: str_(r.source_id), section: str_(r.section) };
  });
}
/** For the hub's home page: the favourite links, and the income sources a link can belong to. */
function getLinks() {
  ensureSheets_();
  return { links: readLinks_(), sources: readLabels_().filter(function (l) { return l.kind === 'income'; })
    .map(function (l) { return { id: l.id, name: l.name }; }) };
}
function saveLinks(list) {
  return withLock_(function () {
    ensureSheets_();
    var rows = (list || []).map(function (x) {
      var url = String(x.url || '').trim();
      if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('A link must start with https://');
      return [x.id && !/^row\d+$/.test(x.id) ? String(x.id) : newId_(), String(x.name || '').trim(), url, String(x.source || ''),
              String(x.section || '').replace(/\s+/g, ' ').trim().slice(0, 40)];
    });
    var sh = SpreadsheetApp.getActive().getSheetByName('Links');
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, SHEETS.Links.length).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    return rows.length;
  });
}

/** Everything the page needs, as plain values (google.script.run cannot return Date objects). */
function getAll() {
  ensureSheets_();
  var settings = readSettings_();
  var labels = readLabels_(), find = labelIndex_(labels);
  var entries = rows_('Entries').filter(function (r) { return r.date !== '' && r.amount !== ''; }).map(function (r) {
    var cur = (str_(r.currency) || 'USD').toUpperCase();
    var rate = num_(r.rate) || settings.rates[cur] || 1;
    var amount = num_(r.amount) || 0;
    var usd = num_(r.usd);
    if (usd == null) usd = Math.round(amount / rate * 100) / 100;
    var date = str_(r.date);
    var type = /exp/i.test(str_(r.type)) ? 'expense' : 'income';
    var lab = find(type, str_(r.source_id), str_(r.source));
    var e = {
      id: str_(r.id) || ('row' + r._row), date: date, type: type, cat: lab ? lab.name : (str_(r.source) || 'Other'),
      src: lab ? lab.id : '', amount: amount, currency: cur, rate: rate, usd: usd,
      period: str_(r.period_start, 'yyyy-MM') || date.slice(0, 7), months: Math.max(1, parseInt(r.months, 10) || 1),
      note: str_(r.note)
    };
    var orig = num_(r.original);
    if (orig != null) {
      e.original = orig; e.platformFee = num_(r.platform_fee) || 0; e.paymentFee = num_(r.payment_fee) || 0; e.adjustment = num_(r.adjustment) || 0;
    }
    return e;
  });
  var events = rows_('Events').filter(function (r) { return r.date !== ''; }).map(function (r) {
    return { id: str_(r.id) || ('row' + r._row), date: str_(r.date), kind: str_(r.kind), title: str_(r.title), note: str_(r.note) };
  });
  var aud = rows_('Audience').filter(function (r) { return r.month !== ''; }).map(function (r) {
    var n = function (v) { var x = num_(v); return x == null ? null : Math.round(x); };
    return { month: str_(r.month, 'yyyy-MM'), patPaid: n(r.patreon_paid), patFree: n(r.patreon_free), yt: n(r.youtube), ig: n(r.instagram), dc: n(r.discord) };
  });
  delete settings.sources; delete settings.expenseCats; // now in labels
  return { entries: entries, events: events, aud: aud, settings: settings, labels: labels, links: readLinks_(),
           sheetUrl: SpreadsheetApp.getActive().getUrl() };
}

/* ---------- exchange rates (Czech National Bank daily fixing) ---------- */

/** Units of `cur` per 1 USD on `date` (yyyy-MM-dd), from the CNB fixing; null if it can't be fetched. */
function cnbRate_(date, cur) {
  cur = String(cur || '').toUpperCase();
  if (cur === 'USD') return 1;
  if (cur !== 'CZK' && cur !== 'EUR') return null;
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  if (!m) return null;
  var cache = CacheService.getScriptCache(), ck = 'cnb_' + date, txt = cache.get(ck);
  if (!txt) {
    try {
      var url = 'https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/kurzy-devizoveho-trhu/denni_kurz.txt?date=' + m[3] + '.' + m[2] + '.' + m[1];
      var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) return null;
      txt = res.getContentText('UTF-8');
      cache.put(ck, txt, 21600);
    } catch (x) { return null; }
  }
  var rates = {};
  txt.split('\n').forEach(function (line) {
    var f = line.split('|');
    if (f.length === 5) {
      var amt = parseFloat(f[2]), k = parseFloat(String(f[4]).replace(',', '.'));
      if (amt > 0 && k > 0) rates[f[3].trim()] = k / amt; // CZK per 1 unit
    }
  });
  if (!rates.USD) return null;
  var r = cur === 'CZK' ? rates.USD : (rates.EUR ? rates.USD / rates.EUR : null);
  return r ? Math.round(r * 10000) / 10000 : null;
}

/** For the page: the rate it shows in the form. Falls back to the Settings rate. */
function getRate(date, cur) {
  var r = cnbRate_(date, cur);
  return { rate: r || readSettings_().rates[String(cur).toUpperCase()] || 1, source: r ? 'cnb' : 'settings' };
}

/* ---------- writing ---------- */

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function findRow_(name, keyCol, key) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (sh.getLastRow() < 2) return -1;
  var c = SHEETS[name].indexOf(keyCol) + 1;
  var vals = sh.getRange(2, c, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (str_(vals[i][0], 'yyyy-MM') === key || str_(vals[i][0]) === key) return i + 2;
  return -1;
}
function writeRow_(name, keyCol, key, values) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  var row = key ? findRow_(name, keyCol, key) : -1;
  if (row < 0) { sh.appendRow(values); } else { sh.getRange(row, 1, 1, values.length).setValues([values]); }
}
function newId_() { return Utilities.getUuid().slice(0, 8); }
function now_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm'); }
function checkDate_(d) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d))) throw new Error('Date must look like 2026-11-29.'); }

function round2_(v) { return Math.round(v * 100) / 100; }
function optNum_(v) { return v == null || v === '' ? null : num_(v); }

/** One Entries row. find: label lookup (labelIndex_). The fee details are optional: with an original
 *  amount, the final amount is original - platform fee - payment fee + adjustment. */
function entryValues_(e, id, find) {
  checkDate_(e.date);
  var income = e.type !== 'expense';
  var orig = income ? optNum_(e.original) : null, pf = 0, pay = 0, adj = 0;
  if (orig != null) { pf = optNum_(e.platformFee) || 0; pay = optNum_(e.paymentFee) || 0; adj = optNum_(e.adjustment) || 0; }
  var amount = optNum_(e.amount);
  if (amount == null && orig != null) amount = round2_(orig - pf - pay + adj);
  if (amount == null || !isFinite(amount)) throw new Error('Add an amount.');
  if (amount === 0 && orig == null) throw new Error('The amount can\'t be zero.');
  var cur = String(e.currency || 'USD').toUpperCase();
  var rate = cur === 'USD' ? 1 : (Number(e.rate) || cnbRate_(e.date, cur) || readSettings_().rates[cur] || 1);
  var type = income ? 'income' : 'expense';
  var lab = find(type, String(e.src || ''), String(e.cat || ''));
  var name = lab ? lab.name : String(e.cat || 'Other');
  return [id, e.date, type, name, amount, cur, rate,
          round2_(amount / rate), income ? (e.period || e.date.slice(0, 7)) : '',
          income ? Math.max(1, parseInt(e.months, 10) || 1) : '', String(e.note || ''), now_(),
          lab ? lab.id : '', orig == null ? '' : orig, orig == null ? '' : pf, orig == null ? '' : pay, orig == null ? '' : adj];
}

function saveEntry(e) {
  return withLock_(function () {
    ensureSheets_();
    var m = /^row(\d+)$/.exec(e.id || '');
    if (m) { // a row typed by hand in the Sheet, with no id yet: give it one in place
      var id0 = newId_(), vals = entryValues_(e, id0, labelIndex_(readLabels_()));
      SpreadsheetApp.getActive().getSheetByName('Entries').getRange(parseInt(m[1], 10), 1, 1, vals.length).setValues([vals]);
      return id0;
    }
    var id = e.id || newId_();
    writeRow_('Entries', 'id', e.id || null, entryValues_(e, id, labelIndex_(readLabels_())));
    return id;
  });
}

function importEntries(list) {
  return withLock_(function () {
    ensureSheets_();
    var rows = [], bad = 0, find = labelIndex_(readLabels_());
    (list || []).forEach(function (e) { try { rows.push(entryValues_(e, newId_(), find)); } catch (x) { bad++; } });
    if (rows.length) {
      var sh = SpreadsheetApp.getActive().getSheetByName('Entries');
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
    return { imported: rows.length, skipped: bad };
  });
}

function saveEvent(ev) {
  return withLock_(function () {
    ensureSheets_();
    checkDate_(ev.date);
    if (!ev.title) throw new Error('Add a title.');
    var id = ev.id || newId_();
    writeRow_('Events', 'id', ev.id || null, [id, ev.date, String(ev.kind || 'Other'), String(ev.title), String(ev.note || ''), now_()]);
    return id;
  });
}

function saveAudience(a) {
  return withLock_(function () {
    ensureSheets_();
    if (!/^\d{4}-\d{2}$/.test(String(a.month))) throw new Error('Pick a month.');
    var v = function (x) { return x == null || x === '' ? '' : Number(x); };
    writeRow_('Audience', 'month', a.month, [a.month, v(a.patPaid), v(a.patFree), v(a.yt), v(a.ig), v(a.dc), now_()]);
    return true;
  });
}

function saveSettings(s) {
  return withLock_(function () {
    ensureSheets_();
    // Sources and categories are saved with saveLabels now; the old sources/expenseCats rows stay as they were.
    var map = { goalMin: s.goalMin, goalTarget: s.goalTarget, rateCZK: s.rates.CZK, rateEUR: s.rates.EUR };
    ['calendarName', 'workStart', 'workEnd'].forEach(function (k) { if (s[k] != null && s[k] !== '') map[k] = s[k]; });
    Object.keys(map).forEach(function (k) { writeRow_('Settings', 'key', k, [k, String(map[k])]); });
    return true;
  });
}

function deleteItem(sheetName, id) {
  if (['Entries', 'Events', 'Plan'].indexOf(sheetName) < 0) throw new Error('Unknown list.');
  return withLock_(function () {
    var row = findRow_(sheetName, 'id', String(id));
    if (row < 0 && /^row\d+$/.test(id)) row = parseInt(id.slice(3), 10);
    if (row < 2) throw new Error('That row is gone already. Reload the page.');
    SpreadsheetApp.getActive().getSheetByName(sheetName).deleteRow(row);
    return true;
  });
}

/* ---------- plan: today's tasks, weekly goals, main milestone ---------- */

function today_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }
/** Monday of the week that holds `date` (yyyy-MM-dd). */
function weekStart_(date) {
  var d = new Date(date + 'T12:00:00Z');
  var dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
function addDays_(date, n) { var d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function bool_(v) { return v === true || /^(true|1|yes|ano|x)$/i.test(String(v).trim()); }

function planRows_() {
  return rows_('Plan').filter(function (r) { return r.text !== ''; }).map(function (r) {
    return { id: str_(r.id) || ('row' + r._row), kind: (str_(r.kind) || 'task').toLowerCase(), text: str_(r.text),
             date: str_(r.date), done: bool_(r.done), doneAt: str_(r.done_at, 'yyyy-MM-dd HH:mm') };
  });
}

var CARRY_DAYS = 14;

/** Plan for the week that holds `date`: tasks per day, carried-over tasks, the week's goals, open milestones. */
function getPlan(date) {
  ensureSheets_();
  date = /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? date : today_();
  var ws = weekStart_(date), we = addDays_(ws, 6), all = planRows_();
  var openMs = all.filter(function (r) { return r.kind === 'milestone' && !r.done; });
  return {
    today: today_(), weekStart: ws,
    tasks: all.filter(function (r) { return r.kind === 'task' && r.date >= ws && r.date <= addDays_(we, 1); }),
    goals: all.filter(function (r) { return r.kind === 'goal' && r.date === ws; }),
    // Unfinished tasks from the last 14 days carry over to today until you tick or remove them.
    carried: all.filter(function (r) { return r.kind === 'task' && !r.done && r.date < today_() && r.date >= addDays_(today_(), -CARRY_DAYS); }),
    // Open milestones, main one first. `milestone` is kept for older pages.
    milestones: openMs,
    milestone: openMs[0] || null
  };
}

function savePlanItem(it) {
  return withLock_(function () {
    ensureSheets_();
    var kind = ['task', 'goal', 'milestone'].indexOf(it.kind) >= 0 ? it.kind : 'task';
    if (!String(it.text || '').trim()) throw new Error('Write what the item is.');
    // A milestone's date is its optional due date (it.due). Older pages send today's date as `date` for it: ignored.
    var date = kind === 'goal' ? weekStart_(it.date || today_()) : kind === 'milestone' ? String(it.due || '') : (it.date || today_());
    if (date) checkDate_(date);
    var id = it.id && !/^row\d+$/.test(it.id) ? it.id : newId_();
    var vals = [id, kind, String(it.text).trim(), date, it.done ? true : false, it.done ? now_() : ''];
    var m = /^row(\d+)$/.exec(it.id || '');
    if (m) SpreadsheetApp.getActive().getSheetByName('Plan').getRange(parseInt(m[1], 10), 1, 1, vals.length).setValues([vals]);
    else writeRow_('Plan', 'id', it.id || null, vals);
    return id;
  });
}

function setPlanDone(id, done) {
  return withLock_(function () {
    var row = findRow_('Plan', 'id', String(id));
    if (row < 0 && /^row\d+$/.test(id)) row = parseInt(String(id).slice(3), 10);
    if (row < 2) throw new Error('That item is gone. Reload.');
    var sh = SpreadsheetApp.getActive().getSheetByName('Plan');
    // A repeating task: keep a finished copy (for the done counts and the review) and move the task to its next time.
    // Works the same from the To-do page, the Dashboard, the Ledger and the desk display.
    if (done) {
      var vals = sh.getRange(row, 1, 1, SHEETS.Plan.length).getValues()[0];
      var c = function (k) { return SHEETS.Plan.indexOf(k); };
      var rep = repeat_(vals[c('repeat')]);
      if (rep) {
        var copy = vals.slice();
        copy[c('id')] = newId_(); copy[c('done')] = true; copy[c('done_at')] = now_(); copy[c('repeat')] = '';
        copy[c('date')] = str_(vals[c('date')]); copy[c('due')] = str_(vals[c('due')]);
        copy[c('steps')] = String(vals[c('steps')] || '');
        sh.appendRow(copy);
        var t = today_(), cur = str_(vals[c('due')]);
        var next = nextDue_(rep, cur && cur > t ? cur : t);
        var steps = steps_(vals[c('steps')]).map(function (x) { return { t: x.t, d: false }; });   // steps start fresh
        sh.getRange(row, c('date') + 1, 1, 3).setValues([[showDate_(rep, next), false, '']]);
        sh.getRange(row, c('due') + 1).setValue(next);
        sh.getRange(row, c('steps') + 1).setValue(steps.length ? JSON.stringify(steps) : '');
        return true;
      }
    }
    sh.getRange(row, 5, 1, 2).setValues([[!!done, done ? now_() : '']]);
    return true;
  });
}

/* ---------- repeating tasks (3.3) ----------
 * repeat = {every: 'day' | 'workday' (Mon-Fri) | 'week' | 'month', day, lead}
 *   day:  for week 0-6 (Mon-Sun), for month 1-31 (31 = the last day of a shorter month)
 *   lead: 'start' = the task shows from the start of the period (that day, Monday, the 1st), or a number of days before.
 * The task's `due` is the next time it has to be done, its `date` is the day it shows up. */
function repeat_(v) {
  var r; try { r = typeof v === 'object' && v ? v : JSON.parse(String(v || 'null')); } catch (e) { return null; }
  if (!r || ['day', 'workday', 'week', 'month'].indexOf(r.every) < 0) return null;
  var day = parseInt(r.day, 10);
  if (r.every === 'week') day = day >= 0 && day <= 6 ? day : 0;
  else if (r.every === 'month') day = day >= 1 && day <= 31 ? day : 1;
  else day = 0;
  var lead = r.lead === 'start' ? 'start' : Math.max(0, Math.min(60, parseInt(r.lead, 10) || 0));
  return { every: r.every, day: day, lead: lead };
}
function dow_(iso) { return (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7; }
function monthDay_(y, m, day) {   // m 0-11; the day is clamped to the month's length
  var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last), 12)).toISOString().slice(0, 10);
}
/** The first time after `after` (yyyy-MM-dd). */
function nextDue_(r, after) {
  if (r.every === 'month') {
    var d = new Date(after + 'T12:00:00Z'), y = d.getUTCFullYear(), m = d.getUTCMonth();
    for (var i = 0; i < 3; i++) { var x = monthDay_(y, m + i, r.day); if (x > after) return x; }
  }
  for (var n = 1; n <= 8; n++) {
    var c = addDays_(after, n), w = dow_(c);
    if (r.every === 'day' || (r.every === 'workday' && w < 5) || (r.every === 'week' && w === r.day)) return c;
  }
  return addDays_(after, 1);
}
/** The first time on or after `from`. */
function firstDue_(r, from) { return nextDue_(r, addDays_(from, -1)); }
/** The day a task due on `due` shows up. */
function showDate_(r, due) {
  if (r.lead !== 'start') return addDays_(due, -r.lead);
  if (r.every === 'week') return weekStart_(due);
  if (r.every === 'month') return due.slice(0, 8) + '01';
  return due;
}

/* ---------- hub To-do tool (3.2) ---------- */

var TODO_KEEP_DONE_DAYS_ = 30;   // finished tasks stay visible (Done list, weekly review) for 30 days

function steps_(v) {
  try { var a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a.map(function (x) { return { t: String(x.t || ''), d: !!x.d }; }).filter(function (x) { return x.t; }) : []; }
  catch (e) { return []; }
}
function prio_(v) { var n = parseInt(v, 10); return n >= 0 && n <= 4 ? n : 2; }   // 0 = U, urgent: today, asap

function todoRows_() {
  return rows_('Plan').filter(function (r) { return str_(r.text) !== ''; }).map(function (r) {
    return { id: str_(r.id) || ('row' + r._row), kind: (str_(r.kind) || 'task').toLowerCase(), text: str_(r.text),
             date: str_(r.date), done: bool_(r.done), doneAt: str_(r.done_at, 'yyyy-MM-dd HH:mm'),
             area: str_(r.area), project: str_(r.project), priority: prio_(r.priority), due: str_(r.due),
             note: str_(r.note), steps: steps_(r.steps), status: str_(r.status) === 'waiting' ? 'waiting' : '',
             color: /^c\d$/.test(str_(r.status)) ? str_(r.status) : '',
             chair: bool_(r.chair), sort: num_(r.sort) || 0, created: str_(r.created, 'yyyy-MM-dd HH:mm'),
             repeat: repeat_(r.repeat), _row: r._row };
  });
}

/** Everything the To-do page needs: areas, projects, tasks (open ones and those finished in the last 30 days),
 *  and this week's goals from the Ledger plan. */
function todoLoad() {
  ensureSheets_();
  var t = today_(), keep = addDays_(t, -TODO_KEEP_DONE_DAYS_), ws = weekStart_(t), all = todoRows_();
  var clean = function (r) { var o = {}; Object.keys(r).forEach(function (k) { if (k !== '_row') o[k] = r[k]; }); return o; };
  // Per project: [done, total] over all its tasks, also those finished long ago (for the progress bars).
  var counts = {};
  all.forEach(function (r) {
    if (r.kind !== 'task' || !r.project) return;
    var c = counts[r.project] || (counts[r.project] = [0, 0]);
    c[1]++; if (r.done) c[0]++;
  });
  return {
    today: t, weekStart: ws, counts: counts,
    areas: all.filter(function (r) { return r.kind === 'area'; }).sort(function (a, b) { return a.sort - b.sort; }).map(clean),
    projects: all.filter(function (r) { return r.kind === 'project'; }).map(clean),
    tasks: all.filter(function (r) { return r.kind === 'task' && (!r.done || r.doneAt.slice(0, 10) >= keep); }).map(clean),
    goals: all.filter(function (r) { return r.kind === 'goal' && r.date === ws; }).map(clean)
  };
}

function todoValues_(it, old) {
  var kind = ['area', 'project', 'task'].indexOf(it.kind) >= 0 ? it.kind : 'task';
  var text = String(it.text || '').trim();
  if (!text) throw new Error(kind === 'task' ? 'Write what the task is.' : 'Give it a name.');
  var date = kind === 'task' ? String(it.date || '') : '', due = kind === 'area' ? '' : String(it.due || '');
  if (date) checkDate_(date);
  if (due) checkDate_(due);
  var rep = kind === 'task' ? repeat_(JSON.stringify(it.repeat || null)) : null;
  if (rep && !due) { due = firstDue_(rep, today_()); date = showDate_(rep, due); }
  var done = !!it.done;
  var doneAt = done ? (old && old.done ? old.doneAt : now_()) : '';
  var steps = kind === 'task' ? JSON.stringify(steps_(JSON.stringify(it.steps || []))) : '';
  return [old ? old.id : newId_(), kind, text, date, done, doneAt,
          kind === 'area' ? '' : String(it.area || ''), kind === 'task' ? String(it.project || '') : '',
          kind === 'area' ? '' : prio_(it.priority), due, String(it.note || ''), steps === '[]' ? '' : steps,
          kind === 'task' ? (it.status === 'waiting' ? 'waiting' : '') : kind === 'area' && /^c\d$/.test(String(it.color || '')) ? it.color : '',
          kind === 'task' && !!it.chair,
          kind === 'area' || kind === 'task' ? (Number(it.sort) || (old && old.sort) || '') : '', old ? old.created : now_(),
          rep ? JSON.stringify(rep) : ''];
}

/** Adds or changes an area, project or task. Returns its id. */
function todoSave(it) {
  return withLock_(function () {
    ensureSheets_();
    var old = null;
    if (it.id) {
      old = todoRows_().filter(function (r) { return r.id === it.id; })[0];
      if (!old) throw new Error('That item is gone. Reload the page.');
    }
    var vals = todoValues_(it, old), sh = SpreadsheetApp.getActive().getSheetByName('Plan');
    if (old) sh.getRange(old._row, 1, 1, vals.length).setValues([vals]); else sh.appendRow(vals);
    return vals[0];
  });
}

function todoDone(id, done) { return setPlanDone(id, done); }

/** Saves a new order: list of [id, sort]. Only the sort column changes. */
function todoReorder(list) {
  if (!Array.isArray(list)) throw new Error('Nothing to reorder.');
  return withLock_(function () {
    var sh = SpreadsheetApp.getActive().getSheetByName('Plan'), col = SHEETS.Plan.indexOf('sort') + 1, rows = {};
    todoRows_().forEach(function (r) { rows[r.id] = r._row; });
    list.forEach(function (x) { if (rows[x[0]]) sh.getRange(rows[x[0]], col).setValue(Number(x[1]) || ''); });
    return true;
  });
}

/** Deletes an item. An area's projects and tasks go to the Inbox; a project's tasks stay in its area. */
function todoDelete(id) {
  return withLock_(function () {
    var all = todoRows_(), it = all.filter(function (r) { return r.id === id; })[0];
    if (!it) throw new Error('That item is gone already. Reload the page.');
    var sh = SpreadsheetApp.getActive().getSheetByName('Plan');
    var cArea = SHEETS.Plan.indexOf('area') + 1, cProj = SHEETS.Plan.indexOf('project') + 1;
    all.forEach(function (r) {
      if (it.kind === 'area' && r.area === id) sh.getRange(r._row, cArea).setValue('');
      if (it.kind === 'project' && r.project === id) {
        sh.getRange(r._row, cProj).setValue('');
        if (!r.area) sh.getRange(r._row, cArea).setValue(it.area);
      }
    });
    sh.deleteRow(it._row);
    return true;
  });
}

/**
 * Adds many items at once (the page's Import box). Each item: {kind, text, area, project, priority, due, date,
 * note, steps, chair, status}. For projects and tasks, `area` and `project` are NAMES here: an existing area or
 * project with that name is used, otherwise one is created. Returns how many rows were added.
 */
function todoImport(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('Nothing to import.');
  if (list.length > 500) throw new Error('At most 500 lines at a time.');
  return withLock_(function () {
    ensureSheets_();
    var all = todoRows_(), rows = [];
    var areas = {}, projects = {}, maxSort = 0;
    all.forEach(function (r) {
      if (r.kind === 'area') { areas[r.text.toLowerCase()] = r.id; maxSort = Math.max(maxSort, r.sort); }
      if (r.kind === 'project') projects[r.area + '|' + r.text.toLowerCase()] = r.id;
    });
    function areaId(name) {
      name = String(name || '').trim(); if (!name) return '';
      var k = name.toLowerCase();
      if (!areas[k]) {
        var n = Object.keys(areas).length, color = 'c' + [0, 4, 2, 7, 5, 1, 3, 6, 8, 9][n % 10];   // same order as the page
        var v = todoValues_({ kind: 'area', text: name, sort: ++maxSort, color: color }, null); rows.push(v); areas[k] = v[0];
      }
      return areas[k];
    }
    function projectId(aid, name, extra) {
      name = String(name || '').trim(); if (!name) return '';
      var k = aid + '|' + name.toLowerCase();
      if (!projects[k]) {
        var v = todoValues_({ kind: 'project', text: name, area: aid, priority: extra && extra.priority, due: extra && extra.due, note: extra && extra.note }, null);
        rows.push(v); projects[k] = v[0];
      }
      return projects[k];
    }
    list.forEach(function (x) {
      var aid = areaId(x.area);
      if (x.kind === 'area') return;
      if (x.kind === 'project') { projectId(aid, x.text, x); return; }
      var pid = projectId(aid, x.project);
      rows.push(todoValues_({ kind: 'task', text: x.text, area: aid, project: pid, priority: x.priority, due: x.due, date: x.date,
                              note: x.note, steps: x.steps, chair: x.chair, status: x.status }, null));
    });
    if (rows.length) {
      var sh = SpreadsheetApp.getActive().getSheetByName('Plan');
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
    return rows.length;
  });
}

/* ---------- office display ---------- */

/** GET ?dkey=…&fn=display  or  ?dkey=…&fn=done&id=…&done=1. The display key can do nothing else. */
function displayCall_(p) {
  var real = PropertiesService.getScriptProperties().getProperty('DISPLAY_KEY');
  if (!real || p.dkey !== real) return { ok: false, error: 'Wrong display key.' };
  try {
    if (p.fn === 'done') { setPlanDone(p.id, p.done === '1'); return { ok: true, result: display() }; }
    if (p.fn === 'edit') {
      var r = editDay({ op: p.op, id: p.id, min: p.min, at: p.at, scope: p.scope, lunch: p.lunch, ripple: p.ripple, preview: p.preview === '1' });
      if (r.preview) return { ok: true, preview: true, note: r.note };
      var d = display(); d.note = r.note; return { ok: true, result: d };
    }
    if (p.fn === 'shift') { shiftToday(p.mode === 'start' ? 0 : Number(p.min), p.mode); return { ok: true, result: display() }; }
    return { ok: true, result: display() };
  } catch (e) { return { ok: false, error: e.message || String(e) }; }
}

/** Characters the display's fonts have besides plain ASCII: Czech, Slovak and German letters and common punctuation. */
var DISPLAY_CHARS_ = 'áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽäöüßÄÖÜôľĺŕÔĽĹŔ–—‘’“”„…•·°€×→✓';

/** Keep what the display can draw; other accented letters lose their accent, anything else is dropped. */
function displayText_(t) {
  return Array.from(String(t || '').normalize('NFC')).map(function (ch) {
    if (/[\x20-\x7e]/.test(ch) || DISPLAY_CHARS_.indexOf(ch) >= 0) return ch;
    var base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return /^[\x20-\x7e]+$/.test(base) ? base : '';
  }).join('');
}

function hm_(d) { return Utilities.formatDate(d, tz_(), 'HH:mm'); }

/** Google Calendar event colours (the ones you pick on an event) as hex. An event left on the calendar's colour sends ''. */
var EVENT_HEX_ = { '1': '#7986CB', '2': '#33B679', '3': '#8E24AA', '4': '#E67C73', '5': '#F6BF26', '6': '#F4511E',
                   '7': '#039BE5', '8': '#616161', '9': '#3F51B5', '10': '#0B8043', '11': '#D50000' };

/** Today's time blocks from the work calendar. The word before ':' in the title is the block type. */
function blocks_(settings, raw) {
  var cals = CalendarApp.getCalendarsByName(settings.calendarName || 'RH3D Work');
  if (!cals.length) return { error: 'Calendar "' + settings.calendarName + '" not found', list: [] };
  var now = new Date();
  var all = cals[0].getEventsForDay(now).filter(function (ev) { return !ev.isAllDayEvent(); });
  var skipped = all.filter(isSkipped_).length;
  var list = all.filter(function (ev) { return !isSkipped_(ev); }).map(function (ev) {
    var title = ev.getTitle(), m = /^\s*([^:]{1,20}):\s*(.*)$/.exec(title);
    var type = (m ? m[1] : title.split(' ')[0] || 'other').trim().toLowerCase();
    return { start: hm_(ev.getStartTime()), end: hm_(ev.getEndTime()), type: type, title: m ? (m[2] || m[1]) : title,
             color: EVENT_HEX_[ev.getColor()] || '', id: String(ev.getId()).slice(0, 63) };
  }).sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  if (!raw) list.forEach(function (b) { b.title = displayText_(b.title).slice(0, 120); b.type = displayText_(b.type); });
  return { error: null, list: list, skipped: skipped };
}
function isSkipped_(ev) { return ev.getTag('rh3dSkip') === '1'; }

/** Money summary, counting income in the month it was earned (multi-month payouts spread). */
function money_(entries, settings, labels) {
  var M = {};
  var add = function (ym, k, v) { M[ym] = M[ym] || { inc: 0, stable: 0 }; M[ym][k] += v; };
  var stable = {}; labels.forEach(function (l) { if (l.kind === 'income') stable[l.name] = l.steady; });
  var lastDate = '';
  entries.forEach(function (e) {
    if (e.date > lastDate) lastDate = e.date;
    if (e.type !== 'income') return;
    var n = e.months || 1, start = e.period || e.date.slice(0, 7);
    for (var k = 0; k < n; k++) {
      var y = +start.slice(0, 4), mo = +start.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = mo % 12;
      var ym = y + '-' + ('0' + (mo + 1)).slice(-2);
      add(ym, 'inc', e.usd / n); if (stable[e.cat]) add(ym, 'stable', e.usd / n);
    }
  });
  // The 3-month average skips last month, which is often not complete yet (affiliate programs report
  // a month late): in June it averages February, March and April.
  var cur = today_().slice(0, 7), prev = [];
  for (var i = 2; i <= 4; i++) {
    var y = +cur.slice(0, 4), mo = +cur.slice(5, 7) - 1 - i; while (mo < 0) { mo += 12; y--; }
    prev.push(M[y + '-' + ('0' + (mo + 1)).slice(-2)] || { inc: 0, stable: 0 });
  }
  var avg3 = prev.reduce(function (s, m) { return s + m.inc; }, 0) / 3;
  var st3 = prev.reduce(function (s, m) { return s + m.stable; }, 0) / 3;
  var days = lastDate ? Math.round((new Date(today_() + 'T12:00:00Z') - new Date(lastDate + 'T12:00:00Z')) / 864e5) : null;
  return { month: Math.round((M[cur] || { inc: 0 }).inc), goalMin: settings.goalMin, goalTarget: settings.goalTarget,
           avg3: Math.round(avg3), steadyPct: avg3 > 0 ? Math.round(st3 / avg3 * 100) : 0, daysSinceEntry: days };
}

/** Everything the display shows, kept small (about 2 KB). */
function display() {
  ensureSheets_();
  var settings = readSettings_(), t = today_(), plan = getPlan(t), b = blocks_(settings);
  var short = function (r) { return { id: r.id, text: displayText_(r.text).slice(0, 160), done: r.done }; };
  var doneToday = 0, doneWeek = 0;
  planRows_().forEach(function (r) {
    if (!r.done || !r.doneAt) return;
    var d = r.doneAt.slice(0, 10);
    if (d === t) doneToday++;
    if (d >= plan.weekStart && d <= t) doneWeek++;
  });
  return {
    date: t, time: hm_(new Date()), dow: Utilities.formatDate(new Date(), tz_(), 'u'),
    work: { start: settings.workStart, end: settings.workEnd },
    blocks: b.list, calendarError: b.error, skipped: b.skipped || 0,
    tasks: plan.carried.map(function (r) { var x = short(r); x.from = r.date; return x; })
      .concat(plan.tasks.filter(function (r) { return r.date === t; }).map(function (r) { var x = short(r); x.from = ''; return x; })),
    goals: plan.goals.map(short),
    milestone: plan.milestone ? displayText_(plan.milestone.text).slice(0, 160) : '',
    milestones: plan.milestones.slice(0, 3).map(function (r) { return displayText_(r.text).slice(0, 160); }),
    doneToday: doneToday, doneWeek: doneWeek,
    money: (function () { var all = getAll(); return money_(all.entries, settings, all.labels); })()
  };
}

/* ---------- hub Dashboard tool ---------- */

var DASH_DAYS_ = 14;

/**
 * Everything the hub's Dashboard shows on one screen, in full text (the PC has every font):
 * today's blocks, today's and tomorrow's tasks, the week's goals, milestones with their due dates,
 * what is coming up in the next 14 days, and this month's money against the goal.
 */
function dashboard() {
  ensureSheets_();
  var settings = readSettings_(), t = today_(), tm = addDays_(t, 1), ws = weekStart_(t), we = addDays_(ws, 6);
  var horizon = addDays_(t, DASH_DAYS_), all = planRows_(), b = blocks_(settings, true);
  var item = function (r) { return { id: r.id, text: r.text, date: r.date, done: r.done, doneAt: r.doneAt }; };
  var tasks = all.filter(function (r) { return r.kind === 'task'; });
  var doneToday = 0, doneWeek = 0;
  all.forEach(function (r) {
    if (!r.done || !r.doneAt) return;
    var d = r.doneAt.slice(0, 10);
    if (d === t) doneToday++;
    if (d >= ws && d <= t) doneWeek++;
  });
  // Milestones: open ones in the Plan tab's order (the first is the main one), and the ones
  // reached in the last 7 days, so a win stays on screen for a while.
  var ms = all.filter(function (r) { return r.kind === 'milestone' && (!r.done || r.doneAt.slice(0, 10) >= addDays_(t, -7)); });
  var data = getAll();
  return {
    date: t, time: hm_(new Date()), weekStart: ws, weekEnd: we, horizon: horizon,
    work: { start: settings.workStart, end: settings.workEnd },
    blocks: b.list, calendarError: b.error, skipped: b.skipped || 0,
    carried: tasks.filter(function (r) { return !r.done && r.date < t && r.date >= addDays_(t, -CARRY_DAYS); }).map(item),
    today: tasks.filter(function (r) { return r.date === t; }).map(item),
    tomorrow: tasks.filter(function (r) { return r.date === tm; }).map(item),
    later: tasks.filter(function (r) { return !r.done && r.date > tm && r.date <= horizon; }).map(item),
    goals: all.filter(function (r) { return r.kind === 'goal' && r.date === ws; }).map(item),
    lastGoals: all.filter(function (r) { return r.kind === 'goal' && r.date === addDays_(ws, -7); }).map(item),
    milestones: ms.map(item),
    events: data.events.filter(function (e) { return e.date >= t && e.date <= horizon; })
      .sort(function (a, b2) { return a.date < b2.date ? -1 : 1; })
      .map(function (e) { return { date: e.date, kind: e.kind, title: e.title }; }),
    doneToday: doneToday, doneWeek: doneWeek,
    money: money_(data.entries, settings, data.labels)
  };
}

/* ---------- week template ---------- */

// The weekly schedule from the plan, as repeating events. Each type gets a Google Calendar colour,
// and the display uses that colour. Change a colour or a title in Calendar any time.
var TEMPLATE_COLORS_ = { design: '9', build: '6', edit: '3', publish: '3', admin: '7', review: '7',
                         community: '4', side: '10', stream: '11', break: '8', docs: '1' };
var WEEK_TEMPLATE_ = [
  // [weekday 1 = Monday, start, end, title]
  [1, '08:00', '08:30', 'Community: Discord and email'],
  [1, '08:30', '09:30', 'Admin: numbers and week plan'],
  [1, '09:30', '12:00', 'Design: main project CAD'],
  [1, '12:30', '16:00', 'Design: main project CAD'],
  [1, '16:00', '16:30', 'Build: shoot a short'],
  [2, '08:00', '08:30', 'Community: Discord and email'],
  [2, '08:30', '12:00', 'Design: CAD, no interruptions'],
  [2, '12:30', '16:00', 'Docs: docs and build manual'],
  [2, '16:00', '16:30', 'Build: shoot a short'],
  [3, '08:00', '08:30', 'Community: Discord and email'],
  [3, '08:30', '12:00', 'Build: bench build, cameras rolling'],
  [3, '12:30', '16:00', 'Build: bench build or live stream'],
  [3, '16:00', '16:30', 'Admin: back up footage'],
  [4, '08:00', '08:30', 'Community: Discord and email'],
  [4, '08:30', '12:00', 'Edit: long video or shorts'],
  [4, '12:30', '16:00', 'Publish: video, Patreon post, changelog'],
  [4, '16:00', '16:30', 'Community: reply to comments'],
  [5, '08:00', '08:30', 'Community: Discord and email'],
  [5, '08:30', '12:00', 'Side: RC truck, add-ons, macropad'],
  [5, '12:30', '14:30', 'Design: E3NG upkeep'],
  [5, '14:30', '16:00', 'Admin: sponsor and vendor emails'],
  [5, '16:00', '16:30', 'Review: weekly review'],
  [1, '12:00', '12:30', 'Break: lunch'], [2, '12:00', '12:30', 'Break: lunch'], [3, '12:00', '12:30', 'Break: lunch'],
  [4, '12:00', '12:30', 'Break: lunch'], [5, '12:00', '12:30', 'Break: lunch']
];

/** Creates the week template as weekly repeating events in the work calendar, starting this Monday.
 *  Run it once from the editor, or press the button on the tracker's Help page. It refuses to run twice. */
function createWeekTemplate() {
  var settings = readSettings_(), name = settings.calendarName || 'RH3D Work';
  var cals = CalendarApp.getCalendarsByName(name);
  var cal = cals.length ? cals[0] : CalendarApp.createCalendar(name);
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('TEMPLATE_MADE')) {
    throw new Error('The week template was already created on ' + props.getProperty('TEMPLATE_MADE') +
      '. Delete those event series in Google Calendar first, then run resetWeekTemplate in the editor.');
  }
  var monday = weekStart_(today_()), made = 0;
  WEEK_TEMPLATE_.forEach(function (b) {
    var day = addDays_(monday, b[0] - 1);
    var start = parseLocal_(day, b[1]), end = parseLocal_(day, b[2]);
    var series = cal.createEventSeries(b[3], start, end, CalendarApp.newRecurrence().addWeeklyRule());
    var type = b[3].split(':')[0].toLowerCase();
    if (TEMPLATE_COLORS_[type]) series.setColor(TEMPLATE_COLORS_[type]);
    series.setTag('rh3d', 'template');
    made++;
  });
  props.setProperty('TEMPLATE_MADE', today_());
  return { calendar: name, events: made, from: monday };
}

/** Run from the editor after deleting the template series, to allow createWeekTemplate again. */
function resetWeekTemplate() { PropertiesService.getScriptProperties().deleteProperty('TEMPLATE_MADE'); }

/** yyyy-MM-dd + HH:mm in the script's time zone, as a Date. */
function parseLocal_(day, hm) {
  return Utilities.parseDate(day + ' ' + hm, tz_(), 'yyyy-MM-dd HH:mm');
}

/* ---------- shift today ---------- */

/** Moves today's blocks that haven't ended yet (the current one too) by `minutes`, later (+) or earlier (-).
 *  mode 'start': the current or next block starts now (rounded to 5 minutes) and the rest follow it.
 *  Only today's copies change; the weekly series stays the same. To undo, shift by the opposite amount. */
function shiftToday(minutes, mode) {
  return withLock_(function () {
    var settings = readSettings_();
    var cals = CalendarApp.getCalendarsByName(settings.calendarName || 'RH3D Work');
    if (!cals.length) throw new Error('Calendar "' + settings.calendarName + '" not found');
    var now = new Date();
    var evs = cals[0].getEventsForDay(now).filter(function (ev) { return !ev.isAllDayEvent() && ev.getEndTime() > now; })
      .sort(function (a, b) { return a.getStartTime() - b.getStartTime(); });
    if (!evs.length) throw new Error('No more blocks today.');
    var delta;
    if (mode === 'start') {
      var start = new Date(Math.round(now.getTime() / 3e5) * 3e5);
      delta = Math.round((start - evs[0].getStartTime()) / 6e4);
    } else {
      delta = Math.round(Number(minutes) || 0);
    }
    if (!delta) return { shifted: 0, minutes: 0 };
    if (Math.abs(delta) > 600) throw new Error('Shift by at most 10 hours.');
    // Move later ones first when shifting later, earlier ones first when shifting earlier, so nothing overlaps on the way.
    var order = delta > 0 ? evs.slice().reverse() : evs;
    order.forEach(function (ev) {
      ev.setTime(new Date(ev.getStartTime().getTime() + delta * 6e4), new Date(ev.getEndTime().getTime() + delta * 6e4));
    });
    return { shifted: evs.length, minutes: delta };
  });
}

/* ---------- editing today's blocks ---------- */
//
// One command for every change to today's plan. Only today's copies of events change; weekly series stay.
//   start   block id starts now; the block before it ends now (back from lunch early, started late)
//   end     block id ends now (finished early or late)
//   extend  block id ends `min` minutes later (negative = earlier)
//     ripple: next  = only the neighbouring block adjusts
//             lunch = following blocks move up to the next break, the break stays (default)
//             day   = everything after moves, breaks too
//   shiftBy  move the blocks in `scope` that haven't ended by `min` minutes
//   startAt  the first not-yet-ended block in `scope` starts at `at` (HH:mm), the rest follow
//   endAt    the day ends at `at`: the blocks after the last break move so the last one ends then
//   skip     mark the blocks in `scope` that haven't ended as skipped (they stay in Calendar, the display hides them)
//   unskip   bring back today's skipped blocks
//     scope: day | morning (before the first break) | afternoon (after it) | block (current or next only)
//     lunch: fixed (default, breaks stay put) | moves
//   preview  report what would change without changing anything
//
// How neighbours adjust: blocks that touched before an edit touch after it. Where an edit pulls two of them
// apart or pushes them together, the one with lower priority gives way (gets longer or shorter):
// past blocks > the block you edited > breaks (when fixed) > blocks moved by the edit > other blocks.

var MIN_BLOCK_ = 5 * 6e4;

function editDay(o) {
  o = o || {};
  var run = function () {
    var settings = readSettings_();
    var cals = CalendarApp.getCalendarsByName(settings.calendarName || 'RH3D Work');
    if (!cals.length) throw new Error('Calendar "' + settings.calendarName + '" not found');
    var nowMs = Date.now(), now5 = Math.round(nowMs / 3e5) * 3e5;
    var all = cals[0].getEventsForDay(new Date()).filter(function (ev) { return !ev.isAllDayEvent(); })
      .sort(function (a, b) { return a.getStartTime() - b.getStartTime(); });
    var op = String(o.op || ''), preview = !!o.preview;

    if (op === 'unskip') {
      var sk = all.filter(isSkipped_);
      if (!preview) sk.forEach(function (ev) { ev.deleteTag('rh3dSkip'); });
      return { preview: preview, note: sk.length ? sk.length + ' skipped block' + (sk.length === 1 ? '' : 's') + ' back' : 'Nothing was skipped' };
    }

    var it = all.filter(function (ev) { return !isSkipped_(ev); }).map(function (ev) {
      var t = ev.getTitle(), s = ev.getStartTime().getTime(), e = ev.getEndTime().getTime();
      return { ev: ev, title: t, s: s, e: e, ns: s, ne: e, anchor: /^\s*(break|lunch)\b/i.test(t), past: e <= nowMs, pr: 0, moved: false };
    });
    if (!it.length) throw new Error('No blocks today.');
    var firstAnchor = -1;
    it.forEach(function (x, i) { if (firstAnchor < 0 && x.anchor) firstAnchor = i; });
    var noon = new Date(); noon.setHours(12, 0, 0, 0);
    var isMorning = function (i) { return firstAnchor >= 0 ? i < firstAnchor : it[i].s < noon.getTime(); };
    var isAfternoon = function (i) { return firstAnchor >= 0 ? i > firstAnchor : it[i].s >= noon.getTime(); };
    var lunchMoves = o.lunch === 'moves';
    var cur = -1, nxt = -1;
    it.forEach(function (x, i) { if (cur < 0 && x.s <= nowMs && nowMs < x.e) cur = i; if (nxt < 0 && x.s > nowMs) nxt = i; });
    var findBlock = function () {
      if (o.id) { for (var i = 0; i < it.length; i++) if (String(it[i].ev.getId()).slice(0, 63) === String(o.id) && !it[i].past) return i;
                  for (i = 0; i < it.length; i++) if (String(it[i].ev.getId()).slice(0, 63) === String(o.id)) return i;
                  throw new Error('That block is gone. Sync and try again.'); }
      if (cur >= 0) return cur; if (nxt >= 0) return nxt; throw new Error('No more blocks today.');
    };
    var inScope = function (i) {
      var sc = o.scope || 'day';
      if (it[i].past) return false;
      if (sc === 'morning') return isMorning(i);
      if (sc === 'afternoon') return isAfternoon(i);
      if (sc === 'block') return i === (cur >= 0 ? cur : nxt);
      return true;
    };
    var hmMs = function (hm) {
      if (!/^\d{1,2}:\d{2}$/.test(String(hm || ''))) throw new Error('Time must look like 16:30.');
      var d = new Date(); d.setHours(+hm.split(':')[0], +hm.split(':')[1], 0, 0); return d.getTime();
    };
    var shift = function (i, d, pr) { var x = it[i]; x.ns += d; x.ne += d; x.moved = true; x.pr = Math.max(x.pr, pr); };
    var PIN = 3, ANCH = 2, MOVED = 1;
    var ripple = o.ripple || 'lunch';
    var rippleFrom = function (i0, d) {  // move blocks after an edited one
      if (!d || ripple === 'next') return;
      for (var i = i0; i < it.length; i++) {
        if (it[i].past) continue;
        if (ripple === 'lunch' && it[i].anchor) break;
        shift(i, d, MOVED);
      }
    };
    var summary = '';

    if (op === 'start') {
      var b = findBlock(), x = it[b];
      if (x.past) throw new Error('That block is already over.');
      var ns = now5;
      if (x.e - ns < MIN_BLOCK_) throw new Error('This block is almost over.');
      var d0 = ns - x.s;
      x.ns = ns; x.moved = true; x.pr = PIN;
      var p = it[b - 1];
      if (p && Math.abs(p.e - x.s) < 6e4 && ns - p.s >= MIN_BLOCK_) { p.ne = ns; p.moved = true; p.pr = PIN; }
      summary = shortTitle_(x.title) + ' starts ' + hmOf_(ns) + (d0 ? ' (' + signed_(d0) + ')' : '');
    } else if (op === 'end' || op === 'extend') {
      var b2 = findBlock(), y = it[b2];
      var ne = op === 'end' ? now5 : y.e + Math.round(Number(o.min) || 0) * 6e4;
      if (op === 'extend' && !Number(o.min)) throw new Error('Say how many minutes.');
      if (ne - y.s < MIN_BLOCK_) throw new Error('This block only just started.');
      var d1 = ne - y.e;
      y.ne = ne; y.moved = true; y.pr = PIN;
      rippleFrom(b2 + 1, d1);
      summary = shortTitle_(y.title) + ' ends ' + hmOf_(ne) + (d1 ? ' (' + signed_(d1) + ')' : '');
    } else if (op === 'shiftBy' || op === 'startAt') {
      var idx = []; it.forEach(function (z, i) { if (inScope(i) && (lunchMoves || !z.anchor || o.scope === 'block')) idx.push(i); });
      if (!idx.length) throw new Error('No blocks left in that part of the day.');
      // With breaks fixed, a change stops at the next break: the block before it gives way, later ones stay.
      if (!lunchMoves && (o.scope || 'day') === 'day') {
        var stop = -1; for (var q = idx[0]; q < it.length; q++) if (it[q].anchor) { stop = q; break; }
        if (stop >= 0) idx = idx.filter(function (i) { return i < stop; });
        if (!idx.length) throw new Error('A break is next. Shift the afternoon, or let lunch move.');
      }
      var d2 = op === 'shiftBy' ? Math.round(Number(o.min) || 0) * 6e4 : hmMs(o.at) - it[idx[0]].s;
      if (!d2) return { preview: preview, note: 'Already on time' };
      // A running block keeps its start; it only gets longer or shorter.
      idx.forEach(function (i) { if (i === cur && op === 'shiftBy') { it[i].ne += d2; it[i].moved = true; it[i].pr = MOVED; } else shift(i, d2, MOVED); });
      summary = idx.length + ' block' + (idx.length === 1 ? '' : 's') + ' ' + signed_(d2);
    } else if (op === 'endAt') {
      var T = hmMs(o.at), last = it.length - 1;
      var lastAnchor = -1; it.forEach(function (z, i) { if (z.anchor) lastAnchor = i; });
      var from = Math.max(lastAnchor + 1, cur >= 0 ? cur : (nxt >= 0 ? nxt : it.length));
      if (from > last) throw new Error('No blocks left to move.');
      var d3 = T - it[last].e;
      if (!d3) return { preview: preview, note: 'The day already ends at ' + o.at };
      for (var k = from; k <= last; k++) {
        if (k === cur) { it[k].ne += d3; it[k].moved = true; it[k].pr = MOVED; } else shift(k, d3, MOVED);
      }
      summary = 'Day ends ' + hmOf_(T) + ' (' + signed_(d3) + ')';
    } else if (op === 'skip') {
      var sk2 = []; it.forEach(function (z, i) { if (inScope(i) && i !== -1) sk2.push(z); });
      if (!sk2.length) throw new Error('No blocks left in that part of the day.');
      if (!preview) sk2.forEach(function (z) { z.ev.setTag('rh3dSkip', '1'); });
      return { preview: preview, note: sk2.length + ' block' + (sk2.length === 1 ? '' : 's') + ' skipped' };
    } else {
      throw new Error('Unknown edit.');
    }

    // Neighbours give way, by priority.
    var prio = function (x) { return x.past ? 9 : x.pr === PIN ? PIN : (x.anchor && !lunchMoves) ? ANCH : x.moved ? MOVED : 0; };
    for (var i = 0; i + 1 < it.length; i++) {
      var a = it[i], c = it[i + 1];
      var touched = Math.abs(a.e - c.s) < 6e4, overlap = a.ne > c.ns;
      if (!touched && !overlap) continue;
      if (a.ne === c.ns) continue;
      if (prio(a) >= prio(c)) { c.ns = a.ne; c.moved = true; } else { a.ne = c.ns; a.moved = true; }
    }
    var notes = [], changed = it.filter(function (x) { return x.ns !== x.s || x.ne !== x.e; });
    changed.forEach(function (x) {
      if (x.past && (x.ne !== x.e)) { /* only an explicit edit touches a past block */ }
      if (x.ne - x.ns < MIN_BLOCK_) throw new Error('Not enough room: ' + shortTitle_(x.title) + ' would be under 5 min. Try a smaller change' + (lunchMoves ? '.' : ' or let lunch move.'));
      var oldD = x.e - x.s, newD = x.ne - x.ns;
      if (newD !== oldD && x.pr !== PIN) notes.push(shortTitle_(x.title) + (newD < oldD ? ' shorter by ' : ' longer by ') + Math.round(Math.abs(newD - oldD) / 6e4) + ' min');
    });
    if (!changed.length) throw new Error('No room for that before the break. Let lunch move, or pick the afternoon.');
    var note = [summary].concat(notes.slice(0, 2)).join(' · ');
    if (!preview) {
      changed.forEach(function (x) { x.ev.setTime(new Date(x.ns), new Date(x.ne)); });
      if (op === 'start' || op === 'end' || op === 'extend') logTime_(op, changed);
    }
    return { preview: preview, note: note, changed: changed.length };
  };
  return o.preview ? run() : withLock_(run);
}

function hmOf_(ms) { return Utilities.formatDate(new Date(ms), tz_(), 'HH:mm'); }
function signed_(ms) { var m = Math.round(ms / 6e4); return (m > 0 ? '+' : '−') + Math.abs(m) + ' min'; }
function shortTitle_(t) { var m = /^\s*[^:]{1,20}:\s*(.+)$/.exec(t); return displayText_(m ? m[1] : t).slice(0, 30); }

/** The Time log tab: what actually happened, for comparing the plan with real work time. */
function logTime_(op, changed) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('Time log');
  if (!sh) { sh = ss.insertSheet('Time log'); sh.appendRow(['when', 'date', 'block', 'type', 'planned start', 'planned end', 'new start', 'new end', 'op']); sh.setFrozenRows(1); }
  var when = now_(), date = today_();
  changed.forEach(function (x) {
    var m = /^\s*([^:]{1,20}):/.exec(x.title);
    sh.appendRow([when, date, x.title, m ? m[1].trim().toLowerCase() : '', hmOf_(x.s), hmOf_(x.e), hmOf_(x.ns), hmOf_(x.ne), op]);
  });
}
