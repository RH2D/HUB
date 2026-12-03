/**
 * Filament Manager v3 – Google Apps Script backend.
 *
 * Tabs (one header row each, rows linked by uid):
 *   Profiles · Spools · Spool types · Locations · Settings · Log
 *
 * The app is the Filament tool in RH3D Tools (tools/filament/ in the hub repo). It calls this
 * script through the hub with your Google sign-in: Auth.gs (same project, unchanged copy) checks
 * the sign-in with Google and ALLOWED_EMAILS before any function in API below runs.
 * Script Properties: OAUTH_CLIENT_ID and ALLOWED_EMAILS (same values as the Ledger).
 *
 * Every change is one "op" (upsert or delete of one row). Ops run under a lock, are checked
 * against the row's `updated` stamp (conflict if someone else changed it first), and are
 * written to the Log together with the previous version of the row.
 */

var FM_VERSION = '3.1.0';
// Where label QR codes point now. Old labels (this script's /exec?s=…) are forwarded there.
var HUB_TOOL_URL = 'https://rh2d.github.io/HUB/tools/filament/';
var BACKUP_FOLDER_NAME = 'Filament Manager backups';
var BACKUPS_KEPT = 14;

// Column types: text columns are stored as plain text so Sheets never turns an ID or a date into a number.
var TABLES = {
  profiles: { tab: 'Profiles', id: 'uid', cols: [
    ['uid', 'text'], ['master_id', 'text'], ['manufacturer', 'text'], ['material', 'text'], ['color_name', 'text'],
    ['hex', 'text'], ['hex2', 'text'], ['hex3', 'text'], ['finish', 'text'], ['tags', 'text'],
    ['nozzle_c', 'num'], ['bed_c', 'num'], ['chamber_c', 'num'], ['softening_c', 'num'],
    ['nominal_g', 'num'], ['default_spool_type', 'text'], ['price', 'num'], ['product_url', 'text'],
    ['favorite', 'text'], ['min_stock_g', 'num'], ['note', 'text'], ['created', 'text'], ['updated', 'text']] },
  spools: { tab: 'Spools', id: 'uid', cols: [
    ['uid', 'text'], ['stock_id', 'text'], ['profile', 'text'], ['spool_type', 'text'], ['status', 'text'],
    ['gross_g', 'num'], ['nominal_g', 'num'], ['location', 'text'], ['purchased', 'text'], ['opened', 'text'],
    ['dried', 'text'], ['price_paid', 'num'], ['note', 'text'], ['used_up', 'text'], ['created', 'text'], ['updated', 'text']] },
  spoolTypes: { tab: 'Spool types', id: 'uid', cols: [
    ['uid', 'text'], ['name', 'text'], ['tare_g', 'num'], ['note', 'text'], ['created', 'text'], ['updated', 'text']] },
  locations: { tab: 'Locations', id: 'uid', cols: [
    ['uid', 'text'], ['name', 'text'], ['kind', 'text'], ['sort', 'num'], ['note', 'text'], ['created', 'text'], ['updated', 'text']] },
  settings: { tab: 'Settings', id: 'key', cols: [['key', 'text'], ['value', 'text'], ['updated', 'text']] },
  log: { tab: 'Log', id: null, cols: [
    ['time', 'text'], ['action', 'text'], ['table', 'text'], ['uid', 'text'], ['label', 'text'], ['before', 'text'], ['after', 'text']] }
};
var EDITABLE_TABLES = ['profiles', 'spools', 'spoolTypes', 'locations', 'settings'];

var DEFAULT_SETTINGS = {
  theme: 'dark',
  currency: 'CZK',
  low_pct: '15',          // red under this % of nominal weight …
  low_g: '150',           // … or under this many grams
  mid_pct: '50',          // amber under this %, green above
  dry_days: '14',         // "freshly dried" marker lasts this many days
  print_margin_pct: '10', // safety margin for "Can I print this?"
  label_w_mm: '30',
  label_h_mm: '20',
  label_dpi: '203',
  label_layout: 'text',   // text | text_qr
  id_digits: '2'
};

// ============================ Web entry points ============================

// The functions the hub page may call. Nothing else in this project can be called from outside.
// Each returns { ok: true, … } or { ok: false, error, message } (errors never throw past here).
var API = {
  load: function () { return safe_(loadAll_); },
  apply: function (ops) { return safe_(function () { return applyOps_(typeof ops === 'string' ? JSON.parse(ops) : (ops || [])); }); },
  history: function (uid, limit) { return safe_(function () { return history_(uid ? String(uid) : '', Number(limit) || 50); }); }
};

function doPost(e) { return hubPost_(e, API); }   // every call is checked by Auth.gs

// Opening the script's URL: old label QR codes (…/exec?s=<spool>) get a button to the hub page.
function doGet(e) {
  var s = String((e && e.parameter && e.parameter.s) || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  var url = HUB_TOOL_URL + (s ? '?s=' + s : '');
  var html = '<div style="font:16px system-ui,sans-serif;text-align:center;padding:48px 16px">' +
    '<p>Filament Manager has moved to RH3D Tools.</p>' +
    '<p><a href="' + url + '" target="_top" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#2f6bc4;color:#fff;text-decoration:none">' +
    (s ? 'Open this spool' : 'Open Filament Manager') + '</a></p></div>';
  return HtmlService.createHtmlOutput(html).setTitle('Filament Manager')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function safe_(fn) {
  try { return fn(); } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
}

/** Run once from the editor after pasting: checks the sign-in settings and removes the old secret key. */
function setup() {
  PropertiesService.getScriptProperties().deleteProperty('FM_KEY');   // the key is not used any more
  checkAuthSetup();
}

// ============================ Reading ============================

function loadAll_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(TABLES.profiles.tab) || !ss.getSheetByName(TABLES.spools.tab)) {
    return { ok: false, error: 'not_migrated', message: 'The v3 tabs do not exist yet. In the sheet: Filament Manager → Run migration.' };
  }
  var out = { ok: true, version: FM_VERSION, serverTime: nowIso_(), tables: {} };
  ['profiles', 'spools', 'spoolTypes', 'locations'].forEach(function (t) { out.tables[t] = readTable_(t); });
  var settings = {};
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { settings[k] = DEFAULT_SETTINGS[k]; });
  readTable_('settings').forEach(function (r) { if (r.key) settings[r.key] = r.value; });
  out.settings = settings;
  return out;
}

function readTable_(t) {
  var def = TABLES[t];
  var sheet = getTab_(t, false);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getRange(1, 1, sheet.getLastRow(), Math.max(1, sheet.getLastColumn())).getValues();
  var header = values[0].map(function (h) { return String(h).trim(); });
  var types = colTypes_(t);
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var obj = {}, empty = true;
    for (var c = 0; c < header.length; c++) {
      if (!header[c]) continue;
      var v = fromCell_(types[header[c]] || 'text', values[i][c]);
      if (v !== '') empty = false;
      obj[header[c]] = v;
    }
    if (!empty && (!def.id || obj[def.id] !== '')) rows.push(obj);
  }
  return rows;
}

function history_(uid, limit) {
  var rows = readTable_('log');
  if (uid) rows = rows.filter(function (r) { return r.uid === uid; });
  return { ok: true, entries: rows.slice(-limit).reverse() };
}

// ============================ Writing ============================

function applyOps_(ops) {
  if (!Array.isArray(ops) || ops.length === 0) return { ok: true, results: [] };
  if (ops.length > 200) return { ok: false, error: 'Too many changes in one request (max 200).' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: 'Another save is running. Try again.' };
  try {
    var results = ops.map(function (op) {
      try { return applyOne_(op); } catch (err) { return { id: op && op.id, status: 'error', error: String(err && err.message || err) }; }
    });
    SpreadsheetApp.flush();
    return { ok: true, serverTime: nowIso_(), results: results };
  } finally {
    lock.releaseLock();
  }
}

function applyOne_(op) {
  var t = op.table;
  if (EDITABLE_TABLES.indexOf(t) < 0) throw new Error('Unknown table: ' + t);
  var def = TABLES[t];
  var sheet = getTab_(t, true);
  var header = headerOf_(sheet);
  var types = colTypes_(t);
  var idCol = def.id;
  var id = op.type === 'delete' ? op.uid : (op.row && op.row[idCol]);
  if (!id) throw new Error('Missing ' + idCol);

  var rowIndex = findRow_(sheet, header, idCol, id);
  var current = rowIndex > 0 ? rowObject_(sheet, header, types, rowIndex) : null;
  var checkConflicts = t !== 'settings' && op.force !== true;

  // Conflict: the client edited a version that is no longer the latest one.
  if (checkConflicts && op.base !== undefined) {
    var base = op.base === null ? '' : String(op.base);
    var now = current ? String(current.updated || '') : '';
    if (current && base !== now) return { id: op.id, status: 'conflict', current: current };
    if (!current && base !== '' && op.type !== 'delete') return { id: op.id, status: 'conflict', current: null };
  }

  if (op.type === 'delete') {
    if (!current) return { id: op.id, status: 'ok', gone: true };
    sheet.deleteRow(rowIndex);
    writeLog_(op.action || 'Delete', t, id, op.label || labelOf_(t, current), current, null);
    return { id: op.id, status: 'ok', deleted: true };
  }

  if (op.type !== 'upsert') throw new Error('Unknown op type: ' + op.type);

  var row = {};
  header.forEach(function (h) {
    if (!h) return;
    if (Object.prototype.hasOwnProperty.call(op.row, h)) row[h] = op.row[h];
    else row[h] = current ? current[h] : '';
  });
  var result = { id: op.id, status: 'ok' };

  // Stock IDs must stay unique; the server has the final word.
  if (t === 'spools' && row.stock_id) {
    var clash = readTable_('spools').some(function (s) { return s.uid !== id && s.stock_id === row.stock_id; });
    if (clash) {
      var oldId = row.stock_id;
      row.stock_id = nextFreeStockId_(prefixOf_(oldId), id);
      result.renumbered = { from: oldId, to: row.stock_id };
    }
  }

  var stamp = nowIso_();
  if (header.indexOf('created') >= 0) row.created = current && current.created ? current.created : (row.created || stamp);
  if (header.indexOf('updated') >= 0) row.updated = stamp;

  var cells = header.map(function (h) { return h ? toCell_(types[h] || 'text', row[h]) : ''; });
  if (rowIndex > 0) sheet.getRange(rowIndex, 1, 1, cells.length).setValues([cells]);
  else appendCells_(t, sheet, [cells]);

  writeLog_(op.action || (current ? 'Edit' : 'Add'), t, id, op.label || labelOf_(t, row), current, row);
  result.row = rowObject_(sheet, header, types, rowIndex > 0 ? rowIndex : findRow_(sheet, header, idCol, id));
  return result;
}

function writeLog_(action, table, uid, label, before, after) {
  var sheet = getTab_('log', true);
  var cells = [nowIso_(), action, table, uid, label || '',
    before ? JSON.stringify(before) : '', after ? JSON.stringify(after) : ''].map(function (v) { return toCell_('text', v); });
  appendCells_('log', sheet, [cells]);
}

// Writes rows below the last one, growing the sheet first when it is full (getRange can't go past the end).
function appendCells_(t, sheet, cells) {
  var first = sheet.getLastRow() + 1;
  var need = first + cells.length - 1;
  var max = sheet.getMaxRows();
  if (need > max) {
    var add = Math.max(need - max, 500);
    sheet.insertRowsAfter(max, add);
    TABLES[t].cols.forEach(function (c, i) {
      if (c[1] === 'text') sheet.getRange(max + 1, i + 1, add, 1).setNumberFormat('@');
    });
  }
  sheet.getRange(first, 1, cells.length, cells[0].length).setValues(cells);
}

function labelOf_(t, row) {
  if (!row) return '';
  if (t === 'spools') return row.stock_id || '';
  if (t === 'profiles') return [row.manufacturer, row.material, row.color_name].filter(String).join(' ');
  if (t === 'settings') return row.key + ' = ' + row.value;
  return row.name || '';
}

// ============================ Stock IDs ============================

function prefixOf_(stockId) {
  var s = String(stockId || '');
  var i = s.lastIndexOf('.');
  return i > 0 ? s.slice(0, i) : s;
}

// Lowest number not used by any other spool (numbers of deleted spools are reused).
function nextFreeStockId_(prefix, ignoreUid) {
  var digits = Number(readSetting_('id_digits')) || 2;
  var used = {};
  readTable_('spools').forEach(function (s) {
    if (s.uid === ignoreUid) return;
    var id = String(s.stock_id || '');
    if (id.indexOf(prefix + '.') !== 0) return;
    var n = parseInt(id.slice(prefix.length + 1), 10);
    if (!isNaN(n)) used[n] = true;
  });
  var n = 1;
  while (used[n]) n++;
  var num = String(n);
  while (num.length < digits) num = '0' + num;
  return prefix + '.' + num;
}

function readSetting_(key) {
  var row = readTable_('settings').filter(function (r) { return r.key === key; })[0];
  return row ? row.value : DEFAULT_SETTINGS[key];
}

// ============================ Sheet helpers ============================

function getTab_(t, create) {
  var def = TABLES[t];
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(def.tab);
  if (sheet || !create) return sheet;
  sheet = ss.insertSheet(def.tab, ss.getNumSheets()); // at the end, so the old v2 tab stays first
  var header = def.cols.map(function (c) { return c[0]; });
  sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  // Plain-text format for text columns (whole column), so IDs and dates are never converted.
  def.cols.forEach(function (c, i) {
    if (c[1] === 'text') sheet.getRange(1, i + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
  return sheet;
}

function headerOf_(sheet) {
  var lastCol = Math.max(1, sheet.getLastColumn());
  return sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
}

function colTypes_(t) {
  var types = {};
  TABLES[t].cols.forEach(function (c) { types[c[0]] = c[1]; });
  return types;
}

function findRow_(sheet, header, idCol, id) {
  var col = header.indexOf(idCol);
  var last = sheet.getLastRow();
  if (col < 0 || last < 2) return -1;
  var ids = sheet.getRange(2, col + 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}

function rowObject_(sheet, header, types, rowIndex) {
  var values = sheet.getRange(rowIndex, 1, 1, header.length).getValues()[0];
  var obj = {};
  header.forEach(function (h, i) { if (h) obj[h] = fromCell_(types[h] || 'text', values[i]); });
  return obj;
}

function toCell_(type, v) {
  if (v === undefined || v === null) return '';
  if (type === 'num') {
    if (v === '') return '';
    var n = Number(String(v).replace(',', '.'));
    return isNaN(n) ? '' : n;
  }
  var s = String(v);
  return s.charAt(0) === '=' ? "'" + s : s; // never let a value become a formula
}

function fromCell_(type, v) {
  if (v === undefined || v === null || v === '') return '';
  if (v instanceof Date) {
    return Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  if (type === 'num') {
    var n = Number(String(v).replace(',', '.'));
    return isNaN(n) ? '' : n;
  }
  return String(v);
}

function nowIso_() { return new Date().toISOString(); }

function newUid_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 10);
}

// ============================ Backups ============================

// Copies the whole spreadsheet into a Drive folder and keeps the newest BACKUPS_KEPT copies.
function backupNow() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var folders = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER_NAME);
  var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH.mm');
  DriveApp.getFileById(ss.getId()).makeCopy(ss.getName() + ' – backup ' + stamp, folder);

  var files = [];
  var it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(BACKUPS_KEPT).forEach(function (f) { f.setTrashed(true); });
  return files.length;
}

function enableNightlyBackup() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'backupNow') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('backupNow').timeBased().everyDays(1).atHour(3).create();
}

// ============================ Sheet menu ============================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Filament Manager')
    .addItem('1. Preview migration (changes nothing)', 'menuPreviewMigration')
    .addItem('2. Run migration', 'menuRunMigration')
    .addSeparator()
    .addItem('Back up now', 'menuBackupNow')
    .addItem('Turn on nightly backup', 'menuNightlyBackup')
    .addToUi();
}

function menuBackupNow() {
  backupNow();
  SpreadsheetApp.getUi().alert('Backup copy saved to the Drive folder "' + BACKUP_FOLDER_NAME + '".');
}

function menuNightlyBackup() {
  enableNightlyBackup();
  SpreadsheetApp.getUi().alert('Nightly backup is on (around 3:00). The newest ' + BACKUPS_KEPT + ' copies are kept in "' + BACKUP_FOLDER_NAME + '".');
}
