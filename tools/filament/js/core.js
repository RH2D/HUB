'use strict';
/* Filament Manager: core. Helpers, device settings, state, the backend connection, loading,
   the outbox (offline-safe saving), derived values, stock IDs and theme.
   Loaded first; every other file in js/ uses what is defined here. */
const APP_VERSION = '3.4.0';
const TOOL_ID = 'filament';                        // the entry in config.js (and this folder's name)
const BACKEND = Hub.api(TOOL_ID);
// This page's own address, used in label QR codes (…/tools/filament/?s=<spool>).
const APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');

// ---------------- small helpers ----------------
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cleanNum = v => String(v ?? '').replace(/\s+/g, '').replace(',', '.');
const num = v => { const c = cleanNum(v); return c === '' || isNaN(Number(c)) ? null : Number(c); };
// Checks number fields before saving; "12,5" and "1 200" are fine. Returns false (and says why) if one isn't a number.
function checkNums(ids) {
  for (const id of ids) {
    const el = document.getElementById(id); if (!el) continue;
    const c = cleanNum(el.value);
    if (c !== '' && isNaN(Number(c))) { toast(`“${el.value}” is not a number.`, 'error'); el.focus(); return false; }
    el.value = c;
  }
  return true;
}
const today = () => new Date().toISOString().slice(0, 10);
const uid = () => Math.random().toString(36).slice(2, 7) + Date.now().toString(36).slice(-5);
const daysSince = d => d ? Math.floor((Date.now() - Date.parse(d + 'T00:00:00')) / 864e5) : null;
const fmtKg = g => (g / 1000).toFixed(2) + ' kg';
const fmtDate = d => d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const clone = o => JSON.parse(JSON.stringify(o));
const LS = {
  get(k, d) { try { const v = localStorage.getItem('fm3.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('fm3.' + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
  del(k) { try { localStorage.removeItem('fm3.' + k); } catch (e) {} }
};

// ---------------- device settings (this browser only) ----------------
const conf = {
  autosave: LS.get('autosave', true),
  layout: LS.get('layout', 'auto'), density: LS.get('density', 'compact'),
  groupBy: LS.get('groupBy', 'material'), sort: LS.get('sort', 'name'), collapsed: LS.get('collapsed', {}),
  usageUnit: LS.get('usageUnit', 'g'), dash: LS.get('dash', null), dashFold: LS.get('dashFold', {})
};
function saveConf(k, v) { conf[k] = v; LS.set(k, v); }

// ---------------- state ----------------
const DB = { profiles: new Map(), spools: new Map(), spoolTypes: new Map(), locations: new Map(), settings: {}, loaded: false };
const SERVER = { tables: null, settings: null };   // last confirmed server copy (for the cache)
const ui = {
  view: 'dash', q: '', grams: '', fitOnly: false, dq: '', dg: '',
  filters: { fav: false, low: false, sealed: false, used: false }, location: '',
  drawer: null, connError: null, lastLoad: 0
};
const DEFAULT_SETTINGS = { theme: 'dark', currency: 'CZK', low_pct: '15', low_g: '150', mid_pct: '50', dry_days: '14', print_margin_pct: '10', label_w_mm: '30', label_h_mm: '20', label_dpi: '203', label_layout: 'text', id_digits: '2', app_url: '' };
const S = k => (DB.settings[k] !== undefined && DB.settings[k] !== '' ? DB.settings[k] : DEFAULT_SETTINGS[k]);
const SN = k => Number(S(k)) || 0;
const FIELD_NAMES = { gross_g: 'Gross weight', nominal_g: 'Full net weight', status: 'Status', location: 'Location', dried: 'Last dried', opened: 'Opened', purchased: 'Purchased', stock_id: 'Stock ID', note: 'Note', spool_type: 'Spool type', price_paid: 'Price paid', used_up: 'Used up on', profile: 'Profile', favorite: 'Favorite', color_name: 'Color name', master_id: 'Master ID', manufacturer: 'Manufacturer', material: 'Material', tare_g: 'Empty weight', name: 'Name', kind: 'Kind', sort: 'Order', value: 'Value' };
const FINISHES = ['', 'Matte', 'Silk', 'Sparkle', 'Chameleon', 'Translucent', 'Transparent', 'Glow', 'Marble', 'Wood', 'Metal', 'Dual-color', 'Tri-color'];

// ---------------- API ----------------
// Every call goes through the hub (shared/hub.js), which adds your Google sign-in. The backend
// lists what can be called in its API table (apps-script/filament/Code.gs). Each answer is
// { ok: true, … } or { ok: false, error, message }, exactly as before.
const Api = {
  async call(req) {
    const args = req.action === 'apply' ? [req.ops]
      : req.action === 'history' ? [req.uid || '', req.limit || 50]
      : [];
    try {
      return await BACKEND.call(req.action, ...args);
    } catch (e) {
      // The hub throws for sign-in problems (they have a code) and when Google can't be reached.
      if (!e.code) e.network = true;
      throw e;
    }
  }
};
function apiError(res) {
  const e = new Error(res.message || res.error || 'Unknown error');
  e.code = res.error;
  return e;
}

// ---------------- loading ----------------
function setTables(tables, settings) {
  for (const k of ['profiles', 'spools', 'spoolTypes', 'locations']) DB[k] = new Map((tables[k] || []).map(r => [r.uid, r]));
  DB.settings = Object.assign({}, settings || {});
}
function bootFromCache() {
  const c = LS.get('cache', null);
  if (!c) return false;
  SERVER.tables = c.tables; SERVER.settings = c.settings;
  setTables(clone(c.tables), c.settings);
  outbox.forEach(applyLocal);
  DB.loaded = true;
  return true;
}
async function refresh(quiet) {
  try {
    const res = await Api.call({ action: 'load' });
    if (!res.ok) throw apiError(res);
    SERVER.tables = res.tables; SERVER.settings = res.settings;
    LS.set('cache', { tables: res.tables, settings: res.settings, at: Date.now() });
    setTables(clone(res.tables), res.settings);
    outbox.forEach(applyLocal);   // keep changes that are not saved yet
    DB.loaded = true; ui.connError = null; ui.lastLoad = Date.now();
    applyTheme(); renderSoon(); renderSync();
    if (outbox.some(o => !o.sent)) scheduleSync(300);
    if (!ui.linkChecked) { ui.linkChecked = true; deepLink(id => { if (id && DB.spools.get(id)) openDrawer('spool', id, { focus: 'q-gross' }); }); }
  } catch (e) {
    ui.connError = e;
    if (!quiet || !DB.loaded) { render(); }
    renderSync();
    if (DB.loaded && outbox.some(o => !o.sent)) scheduleSync(retryDelay);
  }
}

// ---------------- outbox: every change is one op, saved on the device until the sheet confirms it ----------------
const opKey = o => o.table + ':' + (o.type === 'delete' ? o.uid : rowId(o.table, o.row));
const rowId = (table, row) => table === 'settings' ? row.key : row.uid;
let outbox = foldWaiting(LS.get('outbox', []).map(o => Object.assign(o, { sent: false })));
let syncing = false, syncTimer = null, retryDelay = 3000, lastSyncError = null;
function saveOutbox() { LS.set('outbox', outbox); }
// A change queued while an earlier change of the same row was on its way waits for that answer.
// If the earlier one comes back unsent (no connection), both are folded into one change again.
function foldWaiting(list) {
  for (let i = list.length - 1; i >= 0; i--) {
    const w = list[i];
    if (!w.waitFor || list.some(o => o.sent && opKey(o) === opKey(w))) continue;
    const prev = list.slice(0, i).reverse().find(o => !o.sent && opKey(o) === opKey(w));
    if (prev) { mergeOp(prev, w); list.splice(i, 1); }
    else delete w.waitFor;
  }
  return list;
}

function queue(op) {
  op.id = uid();
  const k = opKey(op);
  const existing = op.table === 'settings' ? null : DB[op.table].get(op.type === 'delete' ? op.uid : op.row.uid);
  // Only the fields that really change are sent, with their old values, so edits of
  // different fields on two devices merge instead of overwriting each other.
  if (op.type === 'upsert' && existing) {
    const diff = { uid: op.row.uid }, orig = {};
    Object.keys(op.row).forEach(f => {
      if (['uid', 'updated', 'created'].includes(f)) return;
      if (String(op.row[f] ?? '') !== String(existing[f] ?? '')) { diff[f] = op.row[f]; orig[f] = existing[f] ?? ''; }
    });
    if (Object.keys(diff).length === 1) return;   // nothing changed
    op.row = diff; op.orig = orig;
  }
  const pending = outbox.find(o => !o.sent && opKey(o) === k);
  if (pending) {
    if (op.type === 'delete') {
      if (pending.base === null && !outbox.some(o => o.sent && opKey(o) === k)) outbox.splice(outbox.indexOf(pending), 1); // never reached the sheet
      else mergeOp(pending, op);
    } else mergeOp(pending, op);
  } else {
    op.base = existing ? (existing.updated || '') : null;
    if (op.table !== 'settings' && outbox.some(o => o.sent && opKey(o) === k)) op.waitFor = true; // base is fixed when the sent op returns
    outbox.push(op);
  }
  saveOutbox();
  applyLocal(op);
  renderSoon(); renderSync();
  scheduleSync(conf.autosave ? 700 : null);
}
// Fold a later change of the same row into an earlier one that has not been sent yet.
function mergeOp(into, op) {
  into.action = op.action || into.action; into.label = op.label || into.label;
  if (op.type === 'delete') { into.type = 'delete'; into.uid = op.uid; delete into.row; delete into.orig; return; }
  if (into.type === 'delete') { into.type = 'upsert'; into.row = op.row; into.orig = op.orig; delete into.uid; return; }
  into.row = Object.assign({}, into.row, op.row);
  if (into.orig || op.orig) into.orig = Object.assign({}, op.orig || {}, into.orig || {});
}
function applyLocal(op) {
  if (op.table === 'settings') { if (op.type === 'upsert') DB.settings[op.row.key] = op.row.value; return; }
  const map = DB[op.table];
  if (op.type === 'delete') { map.delete(op.uid); return; }
  const cur = map.get(op.row.uid);
  map.set(op.row.uid, Object.assign({}, cur || {}, op.row, { updated: cur ? cur.updated : '' }));
}
function scheduleSync(ms) {
  clearTimeout(syncTimer);
  if (ms === null || ms === undefined) return;
  syncTimer = setTimeout(() => sync(false), ms);
}
async function sync(manual) {
  if (syncing) return;
  if (!manual && !conf.autosave) return renderSync();
  const batch = outbox.filter(o => !o.sent && !o.conflict && !o.waitFor).slice(0, 60);
  if (!batch.length) return renderSync();
  syncing = true; batch.forEach(o => o.sent = true); renderSync();
  try {
    const res = await Api.call({ action: 'apply', ops: batch.map(o => ({ id: o.id, type: o.type, table: o.table, row: o.row, uid: o.uid, base: o.table === 'settings' ? undefined : o.base, action: o.action, label: o.label, force: o.force })) });
    if (!res.ok) throw apiError(res);
    lastSyncError = null; retryDelay = 3000;
    if (ui.connError) setTimeout(() => refresh(true), 100);   // we are back online: get other devices' changes too
    (res.results || []).forEach(r => handleResult(batch.find(o => o.id === r.id), r));
    batch.forEach(o => { if (outbox.includes(o) && o.sent) o.sent = false; }); // no answer for it: send again
    foldWaiting(outbox);
  } catch (e) {
    batch.forEach(o => { if (outbox.includes(o)) o.sent = false; });
    foldWaiting(outbox);
    lastSyncError = e;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => sync(manual), retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000);
  } finally {
    syncing = false; saveOutbox(); renderSync();
    if (!lastSyncError && outbox.some(o => !o.sent && !o.conflict && !o.waitFor) && (conf.autosave || manual)) setTimeout(() => sync(manual), 50);
    const c = outbox.find(o => o.conflict);
    if (c && !$('#modal').classList.contains('open')) showConflict(c);
  }
}
function handleResult(op, r) {
  if (!op) return;
  if (r.status === 'ok') {
    if (outbox.includes(op)) outbox.splice(outbox.indexOf(op), 1);
    const k = opKey(op);
    const next = outbox.find(o => !o.sent && opKey(o) === k);
    if (op.table !== 'settings' && r.row) {
      if (next) { next.base = r.row.updated; delete next.waitFor; DB[op.table].set(r.row.uid, Object.assign({}, r.row, next.type === 'upsert' ? next.row : {}, { updated: r.row.updated })); }
      else DB[op.table].set(r.row.uid, r.row);
      serverPut(op.table, r.row);
      if (ui.drawer && ui.drawer.kind === 'spool' && ui.drawer.id === r.row.uid) { clearTimeout(histTimer); histTimer = setTimeout(() => loadHistory(r.row.uid), 400); }
    } else if (op.table !== 'settings' && (r.deleted || r.gone)) {
      if (next) { next.base = null; delete next.waitFor; }
      serverDel(op.table, op.uid);
    } else if (op.table === 'settings') {
      SERVER.settings = Object.assign({}, SERVER.settings, { [op.row.key]: op.row.value });
    }
    if (op.table === 'spools') usage.stale = true;
    if (r.renumbered) toast(`Stock ID ${r.renumbered.from} was taken, so this spool is now ${r.renumbered.to}.`);
    LS.set('cache', { tables: SERVER.tables, settings: SERVER.settings, at: Date.now() });
    renderSoon();
  } else if (r.status === 'conflict') {
    // Same content on both sides (e.g. a save whose answer got lost) is not a real conflict.
    if (r.current && op.type === 'upsert' && Object.keys(op.row).every(f => ['updated', 'created'].includes(f) || String(op.row[f] ?? '') === String(r.current[f] ?? ''))) {
      return handleResult(op, { id: op.id, status: 'ok', row: r.current });
    }
    if (!r.current && op.type === 'delete') return handleResult(op, { id: op.id, status: 'ok', gone: true });
    // The other device changed other fields than I did: apply my fields on top of its version.
    const mineOnly = r.current && op.type === 'upsert' && op.orig && Object.keys(op.row).every(f => f === 'uid' || String(r.current[f] ?? '') === String(op.orig[f] ?? ''));
    if (mineOnly && (op.merges = (op.merges || 0) + 1) <= 3) {
      op.sent = false; op.base = r.current.updated;
      DB[op.table].set(r.current.uid, Object.assign({}, r.current, op.row));
      serverPut(op.table, r.current);
      return;
    }
    op.sent = false; op.conflict = { current: r.current || null };
  } else {
    op.sent = false; op.error = r.error;
    lastSyncError = new Error(r.error || 'Save failed');
  }
}
function serverPut(table, row) {
  if (!SERVER.tables) return;
  const list = SERVER.tables[table] || (SERVER.tables[table] = []);
  const i = list.findIndex(x => x.uid === row.uid);
  if (i >= 0) list[i] = row; else list.push(row);
}
function serverDel(table, id) { if (SERVER.tables && SERVER.tables[table]) SERVER.tables[table] = SERVER.tables[table].filter(x => x.uid !== id); }

function renderSync() {
  const el = $('#sync');
  const pending = outbox.length, conflicts = outbox.filter(o => o.conflict).length;
  let cls = '', txt = 'All saved';
  if (!DB.loaded && !ui.connError) { cls = 'waiting'; txt = 'Loading…'; }
  else if (ui.connError && !DB.loaded) { cls = 'error'; txt = 'Not connected'; }
  else if (conflicts) { cls = 'error'; txt = conflicts + ' conflict' + (conflicts > 1 ? 's' : ''); }
  else if (syncing) { cls = 'saving'; txt = 'Saving…'; }
  else if ((lastSyncError || ui.connError) && pending) { const off = (lastSyncError || ui.connError).network; cls = off ? 'offline' : 'error'; txt = (off ? 'Offline · ' : 'Error · ') + pending + ' waiting'; }
  else if (pending) { cls = 'waiting'; txt = conf.autosave ? pending + ' waiting' : 'Sync now (' + pending + ')'; }
  else if (ui.connError) { cls = 'offline'; txt = 'Offline'; }
  el.className = 'sync ' + cls;
  el.querySelector('.txt').textContent = txt;
  el.title = lastSyncError ? lastSyncError.message : (ui.connError ? ui.connError.message : 'Changes are saved to Google Sheets');
}

function showConflict(op) {
  const cur = op.conflict.current;
  const mine = op.row || {};
  const label = op.label || (op.table === 'spools' ? (mine.stock_id || '') : (mine.name || mine.color_name || ''));
  let body;
  if (!cur) body = `<p>This item was deleted on another device after you started editing it.</p>`;
  else if (op.type === 'delete') body = `<p>You deleted this item, but it was changed on another device in the meantime.</p>`;
  else {
    const fields = Object.keys(mine).filter(f => !['updated', 'created', 'uid'].includes(f) && String(mine[f] ?? '') !== String(cur[f] ?? ''));
    body = `<p>It was changed on another device while you edited it here.</p>
      <table class="diff"><tr><th>Field</th><th>Your version</th><th>In the sheet</th></tr>
      ${fields.map(f => `<tr><td>${esc(FIELD_NAMES[f] || f)}</td><td>${esc(fieldText(f, mine[f]))}</td><td>${esc(fieldText(f, cur[f]))}</td></tr>`).join('') || '<tr><td colspan="3">No visible differences</td></tr>'}</table>`;
  }
  openModal(`<h3>Conflict: ${esc(label)}</h3>${body}
    <div class="modal-actions">
      <button class="btn" data-act="conflict-theirs" data-id="${op.id}">Use the sheet's version</button>
      <button class="btn primary" data-act="conflict-mine" data-id="${op.id}">Keep mine</button>
    </div>`);
}
function fieldText(f, v) {
  if (v === '' || v === undefined || v === null) return '–';
  if (f === 'location') return locName(v) || v;
  if (f === 'spool_type') return (DB.spoolTypes.get(v) || {}).name || v;
  if (f === 'profile') return profFull(DB.profiles.get(v));
  return v;
}
function resolveConflict(id, keepMine) {
  const op = outbox.find(o => o.id === id);
  if (!op) return closeModal();
  const cur = op.conflict.current;
  if (keepMine) {
    if (!cur && op.type === 'delete') outbox.splice(outbox.indexOf(op), 1);
    else {
      delete op.conflict;
      if (cur) {
        op.base = cur.updated;
        if (op.type === 'upsert') { op.orig = {}; Object.keys(op.row).forEach(f => op.orig[f] = cur[f] ?? ''); DB[op.table].set(cur.uid, Object.assign({}, cur, op.row)); }
        serverPut(op.table, cur);
      } else {   // deleted on the other device: put my whole row back
        const full = Object.assign({}, DB[op.table].get(op.row.uid) || {}, op.row);
        delete full.updated; op.row = full; op.base = null; delete op.orig;
      }
    }
  } else {
    const k = opKey(op);
    outbox = outbox.filter(o => opKey(o) !== k || o.sent);   // later edits of this row were built on my version
    if (cur) { DB[op.table].set(cur.uid, cur); serverPut(op.table, cur); }
    else { DB[op.table].delete(op.uid || op.row.uid); serverDel(op.table, op.uid || op.row.uid); }
  }
  saveOutbox(); closeModal(); render(); renderSync();
  const next = outbox.find(o => o.conflict);
  if (next) showConflict(next); else sync(true);
}

// ---------------- derived values ----------------
const profileOf = s => DB.profiles.get(s.profile) || null;
const typeOf = s => DB.spoolTypes.get(s.spool_type) || null;
const tareOf = s => { const t = typeOf(s); return t ? (num(t.tare_g) || 0) : 0; };
const nominalOf = s => num(s.nominal_g) || num((profileOf(s) || {}).nominal_g) || 1000;
function netOf(s) {
  if (s.status === 'Used up') return 0;
  const gross = num(s.gross_g);
  if (gross === null) return nominalOf(s);   // not weighed yet: counted as full
  return Math.max(0, gross - tareOf(s));
}
function levelOf(s) {
  if (s.status === 'Used up') return 'none';
  const net = netOf(s), pct = net / nominalOf(s) * 100;
  if (pct < SN('low_pct') || net < SN('low_g')) return 'low';
  if (pct < SN('mid_pct')) return 'mid';
  return 'ok';
}
const isFreshDry = s => s.dried && daysSince(s.dried) <= SN('dry_days');
const profName = p => p ? [p.color_name].filter(Boolean).join(' ') : 'Unknown profile';
const profFull = p => p ? [p.manufacturer, p.material, p.color_name].filter(Boolean).join(' ') : 'Unknown profile';
// A shop link typed without https:// would open as a file next to this app, so add it.
const shopUrl = u => { u = String(u || '').trim(); if (!u) return ''; if (/^https?:\/\//i.test(u)) return u; if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return ''; return 'https://' + u.replace(/^\/+/, ''); };
function profilePrice(p) {   // price of one spool: the profile price, or else the last price paid for one
  if (!p) return null;
  const v = num(p.price); if (v !== null) return v;
  const paid = [...DB.spools.values()].filter(s => s.profile === p.uid && num(s.price_paid) !== null).sort((a, b) => String(b.purchased || b.created || '').localeCompare(String(a.purchased || a.created || '')));
  return paid.length ? num(paid[0].price_paid) : null;
}
function reorderBtn(p) {
  const url = p && shopUrl(p.product_url); if (!url) return '';
  const pr = profilePrice(p);
  return `<a class="btn sm reorder" href="${esc(url)}" target="_blank" rel="noopener" title="Open the shop page"><span class="ms">shopping_cart</span>${pr !== null ? `<span class="rl">Reorder · </span>${esc(money(pr))}` : 'Reorder'}</a>`;
}
const tagsOf = p => p && p.tags ? String(p.tags).split(',').map(t => t.trim()).filter(Boolean) : [];
const locName = id => { const l = DB.locations.get(id); return l ? l.name : ''; };
const isDryBox = id => { const l = DB.locations.get(id); return !!l && /dry/i.test(l.kind || ''); };
const locKindOptions = v => [['', 'Normal'], ['Dry box', 'Dry box'], ...(v && !/^dry box$/i.test(v) ? [[v, v]] : [])]
  .map(([k, l]) => `<option value="${esc(k)}" ${String(v || '').toLowerCase() === k.toLowerCase() ? 'selected' : ''}>${esc(l)}</option>`).join('');
const money = v => { const n = num(v); return n === null ? '' : n.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' ' + S('currency'); };

function hexToRgb(h) { h = String(h || '').replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); const n = parseInt(h || 'aaaaaa', 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function shade(h, f) { const [r, g, b] = hexToRgb(h); const m = c => Math.round(f < 0 ? c * (1 + f) : c + (255 - c) * f); return `rgb(${m(r)},${m(g)},${m(b)})`; }
function swatchCss(p) {
  const hex = p && /^#[0-9a-f]{6}$/i.test(p.hex) ? p.hex : '#aaaaaa';
  const extra = p ? [p.hex2, p.hex3].filter(h => /^#[0-9a-f]{6}$/i.test(h || '')) : [];
  const fin = (p && p.finish) || '';
  if (extra.length && /dual|tri|chameleon|marble/i.test(fin)) return `conic-gradient(${[hex, ...extra, hex].join(',')})`;
  if (extra.length) return `linear-gradient(135deg, ${[hex, ...extra].join(',')})`;
  switch (fin) {
    case 'Silk': return `linear-gradient(135deg, ${shade(hex, -0.35)} 0%, ${hex} 35%, ${shade(hex, 0.55)} 50%, ${hex} 65%, ${shade(hex, -0.35)} 100%)`;
    case 'Sparkle': return `radial-gradient(circle at 30% 30%, rgba(255,255,255,.95) 0 1px, transparent 1.6px) 0 0/7px 7px, radial-gradient(circle at 70% 60%, rgba(255,255,255,.7) 0 0.8px, transparent 1.4px) 0 0/5px 5px, ${hex}`;
    case 'Chameleon': return `linear-gradient(135deg, ${hex}, ${shade(hex, 0.35)} 45%, ${`hsl(${(rgbHue(hex) + 140) % 360} 70% 45%)`})`;
    case 'Translucent': case 'Transparent': return `linear-gradient(${hexA(hex, 0.55)}, ${hexA(hex, 0.55)}), repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0/8px 8px`;
    case 'Glow': return `radial-gradient(circle, ${shade(hex, 0.6)} 0%, ${hex} 70%)`;
    case 'Metal': return `linear-gradient(160deg, ${shade(hex, 0.45)}, ${hex} 50%, ${shade(hex, -0.3)})`;
    case 'Matte': return hex;
    default: return hex;
  }
}
function hexA(h, a) { const [r, g, b] = hexToRgb(h); return `rgba(${r},${g},${b},${a})`; }
function rgbHue(h) { let [r, g, b] = hexToRgb(h).map(c => c / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx === mn) return 0; const d = mx - mn; let hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return hh * 60; }
const swatch = (p, cls = '') => `<span class="swatch ${cls}" style="--sw:${esc(swatchCss(p))}"></span>`;
const spoolIcon = p => `<span class="spool"><span class="fil" style="--sw:${esc(swatchCss(p))}"></span></span>`;
function badges(p, s) {
  let h = '';
  if (p && p.finish) h += `<span class="badge fin">${esc(p.finish)}</span>`;
  tagsOf(p).forEach(t => h += `<span class="badge">${esc(t)}</span>`);
  if (s) {
    if (s.status === 'Sealed') h += `<span class="badge sealed">Sealed</span>`;
    if (s.status === 'Used up') h += `<span class="badge used">Used up</span>`;
    if (isFreshDry(s)) h += `<span class="badge dry">Dry</span>`;
  }
  return h;
}

// ---------------- stock IDs ----------------
function nextStockIds(prefix, count, ignoreUid) {
  const used = new Set();
  DB.spools.forEach(s => {
    if (s.uid === ignoreUid) return;
    const id = String(s.stock_id || '');
    if (!id.startsWith(prefix + '.')) return;
    const n = parseInt(id.slice(prefix.length + 1), 10);
    if (!isNaN(n)) used.add(n);
  });
  const out = [], digits = SN('id_digits') || 2;
  for (let n = 1; out.length < count; n++) if (!used.has(n)) out.push(prefix + '.' + String(n).padStart(digits, '0'));
  return out;
}
function duplicateIds() {
  const seen = new Map(), dups = new Set();
  DB.spools.forEach(s => { const id = s.stock_id; if (!id) return; if (seen.has(id)) dups.add(id); seen.set(id, s.uid); });
  return dups;
}

// ---------------- theme ----------------
function applyTheme() {
  let t = S('theme');
  if (t === 'system') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark';
  $('#theme-ic').textContent = t === 'light' ? 'dark_mode' : 'light_mode';
  document.body.classList.toggle('compact', conf.density === 'compact');
}

