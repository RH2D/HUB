/**
 * One-time move from the v2 sheet (one tab, rows typed SETTINGS / MASTER / SPOOL / SKLAD)
 * to the v3 tabs. The v2 tab is never changed: it is read, copied for safety, and left as it is.
 */

var FINISHES = ['Sparkle', 'Silk', 'Matte', 'Chameleon', 'Translucent', 'Transparent', 'Glow', 'Marble', 'Wood', 'Metal', 'Dual-color', 'Tri-color'];
var SEALED_SPOOL_TYPES = ['_NEW / UNKNOWN'];

// ----------------------------------------------------------------------------
// Pure conversion (no Google services) – also used by the local tests.
// rows: the v2 tab as a 2D array. makeUid: function returning a unique id.
// ----------------------------------------------------------------------------
function convertV2_(rows, makeUid, stamp) {
  function str(v) { return v === undefined || v === null ? '' : String(v).trim(); }
  function blank(v) { return str(v) === ''; }
  function isNum(v) { return !blank(v) && !isNaN(Number(v)); }
  function num(v) { return isNum(v) ? Number(v) : ''; }
  function temp(v) { var n = num(v); return n === 0 ? '' : n; }
  function key4(v, m, f, b) { return [v, m, f, b].join('\u0001'); }

  var v2 = { theme: '', masters: [], spoolTypes: [], stock: [] };
  rows.forEach(function (r) {
    var type = str(r[0]);
    if (type === 'SETTINGS' && str(r[1]) === 'theme') v2.theme = str(r[2]);
    if (type === 'MASTER') {
      var old = isNum(r[4]) && blank(r[8]) && blank(r[9]);
      v2.masters.push(old
        ? { mfg: str(r[1]), mat: str(r[2]), filler: '-', color: str(r[3]), noz: r[4], bed: r[5], cham: r[6], soft: r[7], hex: '', id: '' }
        : { mfg: str(r[1]), mat: str(r[2]), filler: str(r[3]) || '-', color: str(r[4]), noz: r[5], bed: r[6], cham: r[7], soft: r[8], hex: str(r[9]), id: str(r[10]) });
    }
    if (type === 'SPOOL') v2.spoolTypes.push({ name: str(r[1]), tare: Number(r[2]) || 0 });
    if (type === 'SKLAD') {
      var oldS = isNum(r[5]) && blank(r[6]) && blank(r[7]);
      v2.stock.push(oldS
        ? { mfg: str(r[1]), mat: str(r[2]), filler: '-', color: str(r[3]), spool: str(r[4]), gross: Number(r[5]) || 0, id: '' }
        : { mfg: str(r[1]), mat: str(r[2]), filler: str(r[3]) || '-', color: str(r[4]), spool: str(r[5]), gross: Number(r[6]) || 0, id: str(r[7]) });
    }
  });

  var report = { issues: [], notes: [], fillerMap: [], materials: [], totals: {} };
  var tareByName = {};
  v2.spoolTypes.forEach(function (s) { tareByName[s.name] = s.tare; });

  // ---- Spool types (the "sealed" placeholder becomes a status instead)
  var spoolTypes = [], spoolTypeUid = {};
  v2.spoolTypes.forEach(function (s) {
    if (SEALED_SPOOL_TYPES.indexOf(s.name) >= 0) return;
    if (spoolTypeUid[s.name]) { report.issues.push('Spool type "' + s.name + '" exists twice; the first one is kept.'); return; }
    var uid = makeUid();
    spoolTypeUid[s.name] = uid;
    spoolTypes.push({ uid: uid, name: s.name, tare_g: s.tare, note: '', created: stamp, updated: stamp });
  });

  // ---- Filler → finish + tags
  var fillerSeen = {};
  function splitFiller(f) {
    if (!f || f === '-') return { finish: '', tags: '' };
    var match = FINISHES.filter(function (x) { return x.toLowerCase() === f.toLowerCase(); })[0];
    var res = match ? { finish: match, tags: '' } : { finish: '', tags: f };
    if (!fillerSeen[f]) {
      fillerSeen[f] = true;
      report.fillerMap.push({ filler: f, finish: res.finish, tags: res.tags });
    }
    return res;
  }

  // ---- Default spool type per profile: the type its own spools use most, else the manufacturer's most used.
  function mostUsed(list) {
    var counts = {};
    list.forEach(function (s) {
      if (!s.spool || SEALED_SPOOL_TYPES.indexOf(s.spool) >= 0 || s.spool === '_SAMPLE' || !spoolTypeUid[s.spool]) return;
      counts[s.spool] = (counts[s.spool] || 0) + 1;
    });
    var best = '', bestN = 0;
    Object.keys(counts).sort().forEach(function (k) { if (counts[k] > bestN) { best = k; bestN = counts[k]; } });
    return best;
  }
  var byMfg = {};
  v2.stock.forEach(function (s) { (byMfg[s.mfg] = byMfg[s.mfg] || []).push(s); });

  // ---- Profiles
  var profiles = [], profileUid = {}, profileByUid = {};
  function addProfile(m, placeholder) {
    var k = key4(m.mfg, m.mat, m.filler, m.color);
    if (profileUid[k]) {
      if (!placeholder) report.issues.push('Profile ' + [m.mfg, m.mat, m.filler, m.color].join(' / ') + ' exists twice; spools link to the first one.');
      return profileUid[k];
    }
    var own = v2.stock.filter(function (s) { return key4(s.mfg, s.mat, s.filler, s.color) === k; });
    var defName = mostUsed(own) || mostUsed(byMfg[m.mfg] || []);
    var sealedSizes = own.filter(function (s) { return SEALED_SPOOL_TYPES.indexOf(s.spool) >= 0; }).map(function (s) { return s.gross; });
    var nominal = sealedSizes.length && sealedSizes.every(function (g) { return g === sealedSizes[0]; }) && sealedSizes[0] > 0 ? sealedSizes[0] : 1000;
    var fl = splitFiller(m.filler);
    var uid = makeUid();
    var p = {
      uid: uid, master_id: m.id, manufacturer: m.mfg, material: m.mat, color_name: m.color,
      hex: /^#[0-9a-f]{6}$/i.test(m.hex) ? m.hex.toLowerCase() : '#aaaaaa', hex2: '', hex3: '',
      finish: fl.finish, tags: fl.tags,
      nozzle_c: temp(m.noz), bed_c: temp(m.bed), chamber_c: temp(m.cham), softening_c: temp(m.soft),
      nominal_g: nominal, default_spool_type: defName ? spoolTypeUid[defName] : '', price: '', product_url: '',
      favorite: '', min_stock_g: '', note: placeholder ? 'Created by the migration: this spool had no profile in v2.' : '',
      created: stamp, updated: stamp
    };
    profileUid[k] = uid;
    profileByUid[uid] = p;
    profiles.push(p);
    return uid;
  }
  v2.masters.forEach(function (m) { addProfile(m, false); });

  // ---- Spools
  var spools = [], seenIds = {};
  v2.stock.forEach(function (s) {
    var k = key4(s.mfg, s.mat, s.filler, s.color);
    var pUid = profileUid[k];
    if (!pUid) {
      pUid = addProfile({ mfg: s.mfg, mat: s.mat, filler: s.filler, color: s.color, noz: '', bed: '', cham: '', soft: '', hex: '', id: '' }, true);
      report.issues.push('Spool ' + (s.id || '(no ID)') + ' had no matching profile; a profile was created for it.');
    }
    var p = profileByUid[pUid];
    var sealed = SEALED_SPOOL_TYPES.indexOf(s.spool) >= 0;
    var typeUid = sealed ? p.default_spool_type : (spoolTypeUid[s.spool] || '');
    if (!sealed && s.spool && !spoolTypeUid[s.spool]) report.issues.push('Spool ' + s.id + ' uses spool type "' + s.spool + '", which does not exist; left empty.');
    if (s.id && seenIds[s.id]) report.issues.push('Stock ID ' + s.id + ' is used twice.');
    seenIds[s.id] = true;
    spools.push({
      uid: makeUid(), stock_id: s.id, profile: pUid, spool_type: typeUid,
      status: sealed ? 'Sealed' : 'Open',
      gross_g: sealed ? '' : s.gross,
      nominal_g: sealed ? s.gross : p.nominal_g,
      location: '', purchased: '', opened: '', dried: '', price_paid: '', note: '', used_up: '',
      created: stamp, updated: stamp
    });
  });

  // ---- Settings
  var settings = [];
  var defaults = typeof DEFAULT_SETTINGS !== 'undefined' ? DEFAULT_SETTINGS : {};
  Object.keys(defaults).forEach(function (k) {
    settings.push({ key: k, value: k === 'theme' && v2.theme ? v2.theme : defaults[k], updated: stamp });
  });

  // ---- Check: count and net kg per material, old way vs new way
  var mats = {};
  function bucket(m) { return mats[m] = mats[m] || { material: m, oldCount: 0, oldNet: 0, newCount: 0, newNet: 0 }; }
  v2.stock.forEach(function (s) {
    var b = bucket(s.mat || 'Unknown');
    b.oldCount++;
    b.oldNet += Math.max(0, s.gross - (tareByName[s.spool] || 0));
  });
  var tareByUid = {};
  spoolTypes.forEach(function (t) { tareByUid[t.uid] = t.tare_g; });
  spools.forEach(function (s) {
    var p = profileByUid[s.profile];
    var b = bucket(p.material || 'Unknown');
    b.newCount++;
    b.newNet += s.status === 'Sealed' && s.gross_g === '' ? Number(s.nominal_g) || 0 : Math.max(0, s.gross_g - (tareByUid[s.spool_type] || 0));
  });
  report.materials = Object.keys(mats).sort().map(function (m) { return mats[m]; });
  report.totals = report.materials.reduce(function (t, b) {
    t.oldCount += b.oldCount; t.newCount += b.newCount; t.oldNet += b.oldNet; t.newNet += b.newNet; return t;
  }, { oldCount: 0, newCount: 0, oldNet: 0, newNet: 0 });
  report.match = report.materials.every(function (b) { return b.oldCount === b.newCount && b.oldNet === b.newNet; });

  // ---- Notes for Radek to look at
  var sealedCount = spools.filter(function (s) { return s.status === 'Sealed'; }).length;
  if (sealedCount) report.notes.push(sealedCount + ' spools on "_NEW / UNKNOWN" became status Sealed; their net weight is kept as their nominal weight until you weigh them.');
  var full = spools.filter(function (s) {
    return s.status === 'Open' && Math.max(0, s.gross_g - (tareByUid[s.spool_type] || 0)) >= 0.98 * (Number(s.nominal_g) || 1000);
  }).map(function (s) { return s.stock_id; });
  if (full.length) report.notes.push(full.length + ' spools weigh as full but are marked Open. If they are still sealed, mark them Sealed in the app: ' + full.join(', '));
  var noDefault = profiles.filter(function (p) { return !p.default_spool_type; }).length;
  if (noDefault) report.notes.push(noDefault + ' profiles have no default spool type yet (none of their spools was weighed on a known spool type).');

  return {
    profiles: profiles, spools: spools, spoolTypes: spoolTypes, locations: [], settings: settings,
    report: report, counts: { masters: v2.masters.length, spoolTypes: v2.spoolTypes.length, stock: v2.stock.length }
  };
}

// ----------------------------------------------------------------------------
// Google Sheets side
// ----------------------------------------------------------------------------

// The v2 tab: the first tab that has MASTER or SKLAD rows in column A (backup tabs are skipped).
function findV2Sheet_() {
  var sheets = SpreadsheetApp.getActiveSpreadsheet().getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var s = sheets[i];
    if (/^Backup /.test(s.getName()) || /^Old v2 data/.test(s.getName())) continue;
    if (s.getLastRow() < 1) continue;
    var colA = s.getRange(1, 1, s.getLastRow(), 1).getValues();
    for (var r = 0; r < colA.length; r++) {
      var v = String(colA[r][0]);
      if (v === 'MASTER' || v === 'SKLAD') return s;
    }
  }
  return null;
}

function migrationResult_() {
  var src = findV2Sheet_();
  if (!src) throw new Error('No v2 data found (no tab with MASTER / SKLAD rows).');
  var rows = src.getRange(1, 1, src.getLastRow(), Math.max(1, src.getLastColumn())).getValues();
  var res = convertV2_(rows, uniqueUidMaker_(), nowIso_());
  res.sourceName = src.getName();
  res.source = src;
  return res;
}

function uniqueUidMaker_() {
  var used = {};
  return function () {
    var u;
    do { u = newUid_(); } while (used[u]);
    used[u] = true;
    return u;
  };
}

function menuPreviewMigration() {
  var res = migrationResult_();
  writeReportTab_(res, 'Migration preview');
  SpreadsheetApp.getUi().alert('Preview written to the tab "Migration preview". Nothing else was changed.\n\n' + summaryText_(res));
}

function menuRunMigration() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var existing = ['profiles', 'spools', 'spoolTypes', 'locations', 'settings']
    .map(function (t) { return ss.getSheetByName(TABLES[t].tab); })
    .filter(function (s) { return s && s.getLastRow() > 1; });
  if (existing.length) {
    ui.alert('The v3 tabs already contain data (' + existing.map(function (s) { return s.getName(); }).join(', ') +
      '). To run the migration again, rename or delete those tabs first.');
    return;
  }
  var res = migrationResult_();
  var answer = ui.alert('Run migration?',
    'This reads "' + res.sourceName + '" and creates the v3 tabs next to it.\n"' + res.sourceName + '" is not changed, and a copy of it is saved first.\n\n' + summaryText_(res),
    ui.ButtonSet.OK_CANCEL);
  if (answer !== ui.Button.OK) return;

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { ui.alert('Another save is running. Try again in a moment.'); return; }
  try {
    var stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH.mm');
    res.source.copyTo(ss).setName('Old v2 data (copy ' + stamp + ')');

    writeRows_('spoolTypes', res.spoolTypes);
    writeRows_('profiles', res.profiles);
    writeRows_('spools', res.spools);
    writeRows_('locations', res.locations);
    writeRows_('settings', res.settings);
    getTab_('log', true);
    writeLog_('Migration', '', '', 'From "' + res.sourceName + '": ' + res.profiles.length + ' profiles, ' +
      res.spools.length + ' spools, ' + res.spoolTypes.length + ' spool types', null, null);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  // Read the new tabs back and compare with the v2 numbers.
  var check = verifyMigration_(res);
  writeReportTab_(res, 'Migration report', check);
  ui.alert(check.ok ? 'Migration done' : 'Migration done – please check',
    (check.ok ? 'All numbers match.' : 'Some numbers differ, see the "Migration report" tab.') + '\n\n' + summaryText_(res), ui.ButtonSet.OK);
}

function writeRows_(t, rows) {
  var sheet = getTab_(t, true);
  if (!rows.length) return;
  var header = headerOf_(sheet);
  var types = colTypes_(t);
  var cells = rows.map(function (r) { return header.map(function (h) { return toCell_(types[h] || 'text', r[h]); }); });
  appendCells_(t, sheet, cells);
}

function verifyMigration_(res) {
  var profiles = readTable_('profiles'), spools = readTable_('spools'), types = readTable_('spoolTypes');
  var ok = profiles.length === res.profiles.length && spools.length === res.spools.length && types.length === res.spoolTypes.length;
  var tare = {}; types.forEach(function (t) { tare[t.uid] = Number(t.tare_g) || 0; });
  var pBy = {}; profiles.forEach(function (p) { pBy[p.uid] = p; });
  var net = {};
  spools.forEach(function (s) {
    var m = pBy[s.profile] ? pBy[s.profile].material : 'Unknown';
    var g = s.status === 'Sealed' && s.gross_g === '' ? Number(s.nominal_g) || 0 : Math.max(0, (Number(s.gross_g) || 0) - (tare[s.spool_type] || 0));
    net[m] = (net[m] || 0) + g;
  });
  res.report.materials.forEach(function (b) { if ((net[b.material] || 0) !== b.oldNet) ok = false; });
  return { ok: ok && res.report.match, readBack: { profiles: profiles.length, spools: spools.length, spoolTypes: types.length } };
}

function summaryText_(res) {
  var t = res.report.totals;
  return 'Profiles: ' + res.profiles.length + ' (v2: ' + res.counts.masters + ')\n' +
    'Spools: ' + res.spools.length + ' (v2: ' + res.counts.stock + ')\n' +
    'Spool types: ' + res.spoolTypes.length + ' (v2: ' + res.counts.spoolTypes + ', "_NEW / UNKNOWN" became the Sealed status)\n' +
    'Net weight: ' + (t.newNet / 1000).toFixed(2) + ' kg (v2: ' + (t.oldNet / 1000).toFixed(2) + ' kg)\n' +
    (res.report.issues.length ? 'Issues: ' + res.report.issues.length + ' (see the report tab)' : 'No issues found.');
}

function writeReportTab_(res, name, check) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name, ss.getNumSheets());
  sheet.clear();
  var out = [['Filament Manager – ' + name, '', '', '', ''], ['Source tab', res.sourceName, '', '', ''], ['', '', '', '', '']];
  out.push(['Material', 'Spools v2', 'Spools v3', 'Net kg v2', 'Net kg v3']);
  res.report.materials.forEach(function (b) {
    out.push([b.material, b.oldCount, b.newCount, (b.oldNet / 1000).toFixed(3), (b.newNet / 1000).toFixed(3)]);
  });
  var t = res.report.totals;
  out.push(['Total', t.oldCount, t.newCount, (t.oldNet / 1000).toFixed(3), (t.newNet / 1000).toFixed(3)]);
  if (check) out.push(['Read back from the new tabs', check.ok ? 'OK' : 'DIFFERENT', JSON.stringify(check.readBack), '', '']);
  out.push(['', '', '', '', '']);
  out.push(['Filler (v2)', 'Finish (v3)', 'Tags (v3)', '', '']);
  res.report.fillerMap.forEach(function (f) { out.push([f.filler, f.finish, f.tags, '', '']); });
  out.push(['', '', '', '', '']);
  out.push(['Notes', '', '', '', '']);
  res.report.notes.forEach(function (n) { out.push([n, '', '', '', '']); });
  out.push(['Issues', '', '', '', '']);
  (res.report.issues.length ? res.report.issues : ['None']).forEach(function (n) { out.push([n, '', '', '', '']); });
  sheet.getRange(1, 1, out.length, 5).setNumberFormat('@').setValues(out.map(function (r) { return r.map(String); }));
  sheet.getRange(1, 1).setFontWeight('bold');
}
