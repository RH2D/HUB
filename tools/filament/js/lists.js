'use strict';
// ======================================================================
// Rendering
// ======================================================================
// Changes re-draw the page a moment later, after the browser has moved focus to the
// field the person just clicked, so that field survives the re-draw.
let renderTimer = null, restoringFocus = false;
function renderSoon() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 0); }
function render() {
  clearTimeout(renderTimer);
  document.querySelectorAll('[data-act="nav"]').forEach(b => b.classList.toggle('active', b.dataset.view === ui.view));
  applyTheme();
  const v = $('#view');
  if (!DB.loaded) { keepEdits(v, () => { v.innerHTML = renderSetup(); }); return; }
  const scroll = window.scrollY;
  const views = { dash: renderDash, stock: renderStock, profiles: renderProfiles, types: renderTypes, settings: renderSettings };
  keepEdits(v, () => { v.innerHTML = (views[ui.view] || renderStock)(); });
  window.scrollTo(0, scroll);
  measureToolbar();
  if (ui.view === 'settings') drawLabelPreview();
  if (ui.view === 'dash') { balanceDash(); loadUsage(); }
  if (ui.drawer) refreshDrawer();
}
// Re-draw a part of the page without disturbing the person typing in it:
// fields they changed keep their text, and the focused field keeps its cursor.
function keepEdits(root, draw) {
  const ae = document.activeElement;
  const focusId = ae && ae !== document.body && root.contains(ae) && ae.id ? ae.id : null;
  let sel = null;
  if (focusId) { try { sel = [ae.selectionStart, ae.selectionEnd, ae.selectionDirection]; } catch (e) { sel = null; } }
  const edited = {};
  root.querySelectorAll('input[id], textarea[id], select[id]').forEach(el => {
    if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== el.defaultChecked) edited[el.id] = { checked: el.checked }; }
    else if (el.tagName === 'SELECT') { if ([...el.options].some(o => o.selected !== o.defaultSelected)) edited[el.id] = { value: el.value }; }
    else if (el.value !== el.defaultValue || el.id === focusId) edited[el.id] = { value: el.value, optional: el.dataset.optional };
  });
  const scrolls = [...root.querySelectorAll('[data-keep-scroll]')].map(el => el.scrollTop);
  const comboOpen = focusId && ae.dataset.combo && ae.getAttribute('aria-expanded') === 'true';
  draw();
  Object.keys(edited).forEach(id => {
    const el = document.getElementById(id), e = edited[id];
    if (!el || !root.contains(el)) return;
    if ('checked' in e) el.checked = e.checked; else el.value = e.value;
    if (e.optional !== undefined) el.dataset.optional = e.optional;
  });
  root.querySelectorAll('[data-keep-scroll]').forEach((el, i) => { if (scrolls[i] !== undefined) el.scrollTop = scrolls[i]; });
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el && root.contains(el)) {
      restoringFocus = true; el.focus({ preventScroll: true }); restoringFocus = false;
      if (sel && sel[0] !== null && sel[0] !== undefined) { try { el.setSelectionRange(sel[0], sel[1], sel[2]); } catch (e) {} }
      if (comboOpen) openCombo(el, false);
    }
  }
}
// While typing in a search box only the list below it is re-drawn, never the box itself.
function renderList() {
  if (ui.view === 'dash') { const r = $('#dash-results'); return r ? void (r.innerHTML = dashResults()) : render(); }
  const list = $('#list'); if (!list) return render();
  if (ui.view === 'stock') { list.innerHTML = stockList(); document.querySelectorAll('.summary, .summary-phone').forEach(e => e.innerHTML = stockSummary()); }
  else if (ui.view === 'profiles') list.innerHTML = profilesList();
  else return render();
  measureToolbar();
}
function measureToolbar() {
  const tb = $('.toolbar');
  document.documentElement.style.setProperty('--toolbar-h', tb && getComputedStyle(tb).position === 'sticky' ? tb.offsetHeight + 'px' : '0px');
}

// ---------------- first load / connection problem ----------------
// Shown until the sheet has been read once on this device. Sign-in itself is the hub's screen.
function renderSetup() {
  const err = ui.connError;
  if (!err) return `<div class="setup panel"><h3><span class="ms">sync</span>Loading your inventory…</h3><p class="hint">Reading the Google Sheet.</p></div>`;
  const hint = {
    not_migrated: 'Open the sheet and use the menu Filament Manager → Run migration.',
    AUTH_SETUP: 'In the Apps Script editor: Project Settings → Script Properties, add OAUTH_CLIENT_ID and ALLOWED_EMAILS (the same values as the Ledger), then deploy a new version.'
  }[err.code] || (/Unknown action|bad_key|no_key|secret key/i.test(err.message) ? 'The Apps Script is still the old version. Paste the new Code.gs and Auth.gs and deploy a new version (see the steps in apps-script/filament/README.md).' : '');
  return `<div class="setup panel">
    <h3><span class="ms">link</span>Can't read your Google Sheet</h3>
    <div class="notice"><span class="ms">error</span><div>${esc(err.message)}${hint ? `<br><span class="small">${esc(hint)}</span>` : ''}</div></div>
    <div class="modal-actions"><button class="btn primary" data-act="reload"><span class="ms">refresh</span>Try again</button></div>
  </div>`;
}

// ---------------- stock ----------------
function stockRows() {
  const q = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const f = ui.filters;
  let list = [...DB.spools.values()].filter(s => f.used ? s.status === 'Used up' : s.status !== 'Used up');
  if (f.fav) list = list.filter(s => (profileOf(s) || {}).favorite === 'yes');
  if (f.low) list = list.filter(s => levelOf(s) === 'low');
  if (f.sealed) list = list.filter(s => s.status === 'Sealed');
  if (ui.location) list = list.filter(s => ui.location === '-' ? !s.location : s.location === ui.location);
  if (q.length) list = list.filter(s => spoolMatches(s, q));
  return list;
}
function spoolMatches(s, words) {
  const p = profileOf(s) || {}, t = typeOf(s) || {};
  const hay = [s.stock_id, p.manufacturer, p.material, p.color_name, p.finish, p.tags, p.master_id, p.note, s.note, t.name, locName(s.location), s.status].join(' ').toLowerCase();
  return words.every(w => hay.includes(w));
}
function sortSpools(list) {
  const fit = gramsNeeded();
  const key = {
    name: s => profFull(profileOf(s)).toLowerCase(),
    weight_asc: s => netOf(s), weight_desc: s => -netOf(s),
    brand: s => ((profileOf(s) || {}).manufacturer || '').toLowerCase() + ' ' + profName(profileOf(s)).toLowerCase(),
    color: s => ((profileOf(s) || {}).color_name || '').toLowerCase() + ' ' + profFull(profileOf(s)).toLowerCase(),
    id: s => String(s.stock_id || ''), recent: s => -(Date.parse(s.updated || 0) || 0),
    price_desc: s => -(priceOf(s) ?? -1e9), price_asc: s => priceOf(s) ?? 1e9   // no price: last
  }[conf.sort] || (s => 0);
  return list.sort((a, b) => {
    if (fit) { const oa = netOf(a) >= fit ? 0 : 1, ob = netOf(b) >= fit ? 0 : 1; if (oa !== ob) return oa - ob; if (!oa) return netOf(a) - netOf(b); }
    const ka = key(a), kb = key(b);
    return typeof ka === 'number' ? ka - kb : String(ka).localeCompare(String(kb));
  });
}
function gramsNeeded() { const g = num(ui.grams); return g && g > 0 ? g * (1 + SN('print_margin_pct') / 100) : 0; }
function groupKey(s) {
  const p = profileOf(s) || {};
  if (conf.groupBy === 'location') return locName(s.location) || 'No location';
  if (conf.groupBy === 'brand') return p.manufacturer || 'Unknown';
  if (conf.groupBy === 'none') return 'All spools';
  return p.material || 'Unknown';
}
const stockValue = list => list.reduce((t, s) => { const p = num(s.price_paid) ?? num((profileOf(s) || {}).price); return p === null ? t : t + p * netOf(s) / nominalOf(s); }, 0);
const stockLayout = () => conf.layout === 'auto' ? (innerWidth < 760 ? 'cards' : 'table') : conf.layout;
function stockSummary() {
  const fit = gramsNeeded();
  const active = [...DB.spools.values()].filter(s => s.status !== 'Used up');
  const totalNet = active.reduce((t, s) => t + netOf(s), 0);
  const value = stockValue(active);
  const fitCount = fit ? stockRows().filter(s => netOf(s) >= fit).length : 0;
  return `${fit ? `<span class="fit-note">${fitCount} spool${fitCount === 1 ? '' : 's'} can print ${esc(ui.grams)} g (+${SN('print_margin_pct')}%)</span> · ` : ''}${active.length} spools · ${fmtKg(totalNet)}${value ? ' · ' + Math.round(value).toLocaleString() + ' ' + esc(S('currency')) : ''}`;
}
function renderStock() { return stockToolbar() + `<div id="list">${stockList()}</div>`; }
function stockToolbar() {
  const layout = stockLayout();
  const summary = stockSummary();
  const locOpts = [...DB.locations.values()].sort((a, b) => (num(a.sort) ?? 999) - (num(b.sort) ?? 999) || a.name.localeCompare(b.name));
  return `<div class="toolbar" id="toolbar">
    <div class="tb-row">
      <div class="search"><span class="ms">search</span><input id="q" type="search" placeholder="${innerWidth < 760 ? 'Search…' : 'Search brand, color, ID, tag, location, note…'}" value="${esc(ui.q)}" data-input="q" autocomplete="off"></div>
      <div class="grams" title="Can I print this? Enter the grams your slicer says"><span class="ms">scale</span><input id="grams" type="text" inputmode="decimal" autocomplete="off" placeholder="Print g" value="${esc(ui.grams)}" data-input="grams"></div>
      <button class="btn primary" data-act="add-spool" title="Add spool"><span class="ms">add</span><span class="lbl">Add spool</span></button>
    </div>
    <div class="tb-row scroll">
      <button class="chip ${ui.filters.fav ? 'active' : ''}" data-act="filter" data-f="fav"><span class="ms">star</span>Favorites</button>
      <button class="chip ${ui.filters.low ? 'active' : ''}" data-act="filter" data-f="low"><span class="ms">battery_1_bar</span>Low</button>
      <button class="chip ${ui.filters.sealed ? 'active' : ''}" data-act="filter" data-f="sealed"><span class="ms">inventory</span>Sealed</button>
      <button class="chip ${ui.filters.used ? 'active' : ''}" data-act="filter" data-f="used"><span class="ms">history</span>Used up</button>
      <select class="compact" data-change="location" title="Location"><option value="">All locations</option>${locOpts.map(l => `<option value="${esc(l.uid)}" ${ui.location === l.uid ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}<option value="-" ${ui.location === '-' ? 'selected' : ''}>No location</option></select>
      <select class="compact" data-change="groupBy" title="Group by">${[['material', 'By material'], ['brand', 'By brand'], ['location', 'By location'], ['none', 'No groups']].map(([v, l]) => `<option value="${v}" ${conf.groupBy === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${conf.groupBy === 'none' ? '' : groupButtons('stock')}
      <select class="compact" data-change="sort" title="Sort">${[['name', 'Name'], ['color', 'Color'], ['brand', 'Brand'], ['weight_desc', 'Most left'], ['weight_asc', 'Least left'], ['id', 'Stock ID'], ['price_desc', 'Price, highest'], ['price_asc', 'Price, lowest'], ['recent', 'Recently changed']].map(([v, l]) => `<option value="${v}" ${conf.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="seg" title="Layout"><button class="${layout === 'table' ? 'active' : ''}" data-act="layout" data-v="table" title="Table"><span class="ms">table_rows</span></button><button class="${layout === 'cards' ? 'active' : ''}" data-act="layout" data-v="cards" title="Cards"><span class="ms">grid_view</span></button></div>
      <div class="seg" title="Detail"><button class="${conf.density === 'compact' ? 'active' : ''}" data-act="density" data-v="compact" title="Compact"><span class="ms">density_small</span></button><button class="${conf.density === 'detailed' ? 'active' : ''}" data-act="density" data-v="detailed" title="Detailed"><span class="ms">density_medium</span></button></div>
      <span class="summary">${summary}</span>
    </div>
    <div class="summary-phone">${summary}</div>
  </div>`;
}
const groupButtons = scope => `<div class="seg" title="All groups"><button data-act="collapse-all" data-scope="${scope}" data-v="expand" title="Expand all"><span class="ms">unfold_more</span><span class="gl">Expand</span></button><button data-act="collapse-all" data-scope="${scope}" data-v="collapse" title="Collapse all"><span class="ms">unfold_less</span><span class="gl">Collapse</span></button></div>`;
function groupKeys(scope) {
  if (scope === 'profiles') return [...new Set([...DB.profiles.values()].map(p => 'profiles:' + (p.material || 'Unknown')))];
  return [...new Set([...DB.spools.values()].map(s => conf.groupBy + ':' + groupKey(s)))];
}
function stockList() {
  const all = stockRows();
  const layout = stockLayout();
  const fit = gramsNeeded();
  const groups = new Map();
  sortSpools(all).forEach(s => { const k = groupKey(s); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); });
  const keys = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  const dups = duplicateIds();
  const searching = ui.q.trim() || fit || Object.values(ui.filters).some(Boolean) || ui.location;
  let h = '';
  if (dups.size) h += `<div class="notice"><span class="ms">warning</span><div>These stock IDs are used twice: <b>${[...dups].map(esc).join(', ')}</b>. Open one of them and change its ID.</div></div>`;
  if (!all.length) h += `<div class="empty">${searching ? 'Nothing matches. Clear the search or filters.' : 'No spools yet. Use “Add spool”.'}</div>`;
  keys.forEach(k => {
    const items = groups.get(k);
    const net = items.reduce((t, s) => t + netOf(s), 0);
    const full = items.filter(s => netOf(s) >= 0.9 * nominalOf(s)).length;
    const low = items.filter(s => levelOf(s) === 'low').length;
    const ck = conf.groupBy + ':' + k;
    const collapsed = !searching && conf.collapsed[ck];
    h += `<section class="group ${collapsed ? 'collapsed' : ''}">
      <div class="group-head" data-act="toggle-group" data-k="${esc(ck)}">
        <span class="ms chev">expand_more</span><span class="group-title">${esc(k)}</span>
        <div class="group-stats"><span class="pill"><span class="ms">tag</span>${items.length}</span><span class="pill"><span class="ms">scale</span>${fmtKg(net)}</span><span class="pill ok" title="90% or more left"><span class="ms">battery_full</span>${full}</span><span class="pill bad" title="Low"><span class="ms">battery_1_bar</span>${low}</span></div>
      </div><div class="group-body">`;
    h += layout === 'cards' ? `<div class="cards">${items.map(s => stockCard(s, fit, dups)).join('')}</div>` : items.map(s => stockRow(s, fit, dups)).join('');
    h += `</div></section>`;
  });
  return h;
}
function weightBlock(s) {
  const net = netOf(s), nom = nominalOf(s), pct = Math.min(100, Math.round(net / nom * 100));
  return `<div class="weight"><span class="g">${net} g</span> <span class="of">/ ${nom} g</span><div class="bar"><i style="width:${pct}%"></i></div></div>`;
}
function ago(d) {
  const n = daysSince(d);
  if (n === null || isNaN(n)) return '';
  if (n <= 0) return 'today';
  if (n === 1) return 'yesterday';
  if (n < 60) return n + ' days ago';
  return Math.round(n / 30.4) + ' months ago';
}
function metaLine(s, withId) {
  const p = profileOf(s) || {}, t = typeOf(s);
  const parts = [];
  if (withId && s.stock_id) parts.push(`<span class="idchip">${esc(s.stock_id)}</span>`);
  if (num(s.gross_g) !== null) parts.push(`gross ${s.gross_g} g`);
  if (t) parts.push(`spool ${esc(t.name)} (${num(t.tare_g) ?? 0} g)`);
  if (s.location) parts.push(`<span class="ms" style="font-size:14px">${isDryBox(s.location) ? 'humidity_low' : 'location_on'}</span>${esc(locName(s.location))}`);
  const pr = priceOf(s); if (pr !== null) parts.push(esc(money(pr)));
  if (s.opened) parts.push(`opened ${ago(s.opened)}`);
  if (s.dried) parts.push(`dried ${ago(s.dried)}`);
  const temps = [p.nozzle_c, p.bed_c].filter(v => num(v)).join(' / ');
  if (temps) parts.push(`${temps} °C`);
  return parts.map(x => `<span>${x}</span>`).join('');
}
// Moisture hint: when was this spool last dried, and has it been open since?
function moistureText(s) {
  if (s.status === 'Sealed') return '';
  if (isDryBox(s.location)) return `Kept in a dry box (${locName(s.location)})${s.dried ? `, last dried ${ago(s.dried)}` : ''}.`;
  if (isFreshDry(s)) return `Freshly dried ${ago(s.dried)}.`;
  if (s.dried && (!s.opened || s.dried >= s.opened)) return `Last dried ${ago(s.dried)}.`;
  if (s.opened) return `Open since ${fmtDate(s.opened)} (${ago(s.opened)})${s.dried ? `, last dried ${ago(s.dried)}` : ', not dried since'}.`;
  return s.dried ? `Last dried ${ago(s.dried)}.` : 'No drying recorded.';
}
const priceTag = s => { const v = priceOf(s); return `<span class="price-tag">${v === null ? 'no price' : esc(money(v))}</span>`; };
function stockRow(s, fit, dups) {
  const p = profileOf(s);
  const lvl = levelOf(s);
  const dim = fit && netOf(s) < fit ? 'dim' : '';
  return `<div class="srow lvl-${lvl} ${dim}" data-act="open-spool" data-uid="${esc(s.uid)}">
    ${swatch(p)}
    <div style="min-width:0">
      <div class="name">${p && p.favorite === 'yes' ? '<span class="ms fill star">star</span>' : ''}${esc(profName(p))} ${badges(p, s)}${(s.note || (p && p.note)) ? '<span class="ms note-ic" title="Has a note">sticky_note_2</span>' : ''}${conf.density === 'compact' && s.stock_id ? `<span class="idchip ${dups.has(s.stock_id) ? 'dup' : ''}">${esc(s.stock_id)}</span>` : ''}${conf.density === 'compact' && conf.sort.startsWith('price') ? priceTag(s) : ''}</div>
      <div class="meta detail">${metaLine(s, true)}</div>
    </div>
    <div class="brand-col">${esc(p ? p.manufacturer : '')}</div>
    ${weightBlock(s)}
    <div class="acts"><button class="icon-btn" data-act="quick-weigh" data-uid="${esc(s.uid)}" title="Weigh"><span class="ms">scale</span></button><button class="icon-btn" data-act="open-spool" data-uid="${esc(s.uid)}" title="Details"><span class="ms">chevron_right</span></button></div>
  </div>`;
}
function stockCard(s, fit, dups) {
  const p = profileOf(s);
  const dim = fit && netOf(s) < fit ? 'dim' : '';
  return `<div class="card lvl-${levelOf(s)} ${dim}" data-act="open-spool" data-uid="${esc(s.uid)}">
    <div class="top">${spoolIcon(p)}<div style="min-width:0">
      <div class="nm">${p && p.favorite === 'yes' ? '<span class="ms fill star">star</span> ' : ''}${esc(profName(p))}${(s.note || (p && p.note)) ? ' <span class="ms note-ic">sticky_note_2</span>' : ''}</div>
      <div class="sub">${esc(p ? p.manufacturer + ' · ' + p.material : '')}${conf.sort.startsWith('price') ? priceTag(s) : ''}</div>
      <div class="badges">${badges(p, s)}</div></div></div>
    <div class="wt"><span class="g">${netOf(s)} g</span><span class="idchip ${dups.has(s.stock_id) ? 'dup' : ''}">${esc(s.stock_id || 'no ID')}</span></div>
    <div class="bar" style="margin-top:-4px"><i style="width:${Math.min(100, Math.round(netOf(s) / nominalOf(s) * 100))}%"></i></div>
    ${conf.density === 'detailed' ? `<div class="meta">${metaLine(s, false)}</div>` : (s.location ? `<div class="meta"><span><span class="ms" style="font-size:14px">location_on</span>${esc(locName(s.location))}</span></div>` : '')}
    <div class="quick">
      <button class="btn sm" data-act="quick-weigh" data-uid="${esc(s.uid)}"><span class="ms">scale</span>Weigh</button>
      <button class="btn sm" data-act="quick-use" data-uid="${esc(s.uid)}"><span class="ms">remove</span>Use</button>
      <button class="btn sm" data-act="dry" data-uid="${esc(s.uid)}"><span class="ms">heat</span>Dry</button>
    </div>
  </div>`;
}

// ---------------- profiles page ----------------
function renderProfiles() {
  return `<div class="toolbar"><div class="tb-row">
    <div class="search"><span class="ms">search</span><input id="pq" type="search" placeholder="Search profiles…" value="${esc(ui.pq || '')}" data-input="pq" autocomplete="off"></div>
    ${groupButtons('profiles')}
    <button class="btn primary" data-act="new-profile" title="Add profile"><span class="ms">add</span><span class="lbl">Add profile</span></button>
    <span class="summary">${DB.profiles.size} profiles</span></div></div><div id="list">${profilesList()}</div>`;
}
function profilesList() {
  const q = (ui.pq || '').toLowerCase().split(/\s+/).filter(Boolean);
  let list = [...DB.profiles.values()];
  if (q.length) list = list.filter(p => q.every(w => [p.manufacturer, p.material, p.color_name, p.finish, p.tags, p.master_id, p.note].join(' ').toLowerCase().includes(w)));
  const stockBy = new Map();
  DB.spools.forEach(s => { if (s.status === 'Used up') return; const e = stockBy.get(s.profile) || { n: 0, g: 0 }; e.n++; e.g += netOf(s); stockBy.set(s.profile, e); });
  const groups = new Map();
  list.sort((a, b) => (a.manufacturer + a.color_name).localeCompare(b.manufacturer + b.color_name))
    .forEach(p => { const k = p.material || 'Unknown'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); });
  let h = '';
  if (!list.length) h += `<div class="empty">No profiles${q.length ? ' match' : ' yet'}.</div>`;
  [...groups.keys()].sort().forEach(k => {
    const ck = 'profiles:' + k, collapsed = !q.length && conf.collapsed[ck];
    h += `<section class="group ${collapsed ? 'collapsed' : ''}"><div class="group-head" data-act="toggle-group" data-k="${esc(ck)}"><span class="ms chev">expand_more</span><span class="group-title">${esc(k)}</span><div class="group-stats"><span class="pill">${groups.get(k).length} profiles</span></div></div><div class="group-body">`;
    groups.get(k).forEach(p => {
      const st = stockBy.get(p.uid);
      h += `<div class="prow" data-act="open-profile" data-uid="${esc(p.uid)}">
        <button class="icon-btn ${p.favorite === 'yes' ? 'on' : ''}" data-act="fav" data-uid="${esc(p.uid)}" title="Favorite"><span class="ms ${p.favorite === 'yes' ? 'fill' : ''}">star</span></button>
        ${swatch(p)}
        <div style="min-width:0"><div class="name" style="font-weight:600;display:flex;gap:6px;flex-wrap:wrap;align-items:center">${esc(p.color_name)} ${badges(p)}${p.note ? '<span class="ms note-ic">sticky_note_2</span>' : ''}</div><div class="small muted">${esc(p.manufacturer)}${p.master_id ? ` · <span class="mono">${esc(p.master_id)}</span>` : ''}</div></div>
        <div class="c-brand muted">${esc(p.manufacturer)}</div>
        <div class="c-temps temps">${['nozzle_c', 'bed_c', 'chamber_c'].map(f => num(p[f]) ? p[f] + '°' : '–').join(' / ')}</div>
        <div class="small" style="text-align:right">${st ? `${st.n} in stock<br><span class="muted">${fmtKg(st.g)}</span>` : '<span class="muted">none in stock</span>'}</div>
      </div>`;
    });
    h += `</div></section>`;
  });
  return h;
}

// ---------------- spool types page ----------------
function renderTypes() {
  const used = new Map();
  DB.spools.forEach(s => used.set(s.spool_type, (used.get(s.spool_type) || 0) + 1));
  const list = [...DB.spoolTypes.values()].sort((a, b) => a.name.localeCompare(b.name));
  let h = `<div class="page-head"><h2>Spool types</h2><span class="muted small">Empty spool weights, used to calculate net weight.</span><div class="spacer"></div><button class="btn primary" data-act="new-type"><span class="ms">add</span>Add spool type</button></div>
    <div class="group"><div class="trow" style="cursor:default;font-size:12px;font-weight:600;color:var(--muted)"><div>Name</div><div>Empty weight</div><div class="c-used">Used by</div></div>`;
  list.forEach(t => h += `<div class="trow" data-act="open-type" data-uid="${esc(t.uid)}"><div><b>${esc(t.name)}</b>${t.note ? `<div class="small muted">${esc(t.note)}</div>` : ''}</div><div>${num(t.tare_g) ?? 0} g</div><div class="c-used muted">${used.get(t.uid) ? used.get(t.uid) + ' spools' : 'not used'}</div></div>`);
  if (!list.length) h += `<div class="empty">No spool types yet.</div>`;
  return h + `</div>`;
}

// ---------------- name suggestions (manufacturer, material, tags) ----------------
// Drawn by the app instead of a <datalist>, which shows nothing on some phones.
function comboOptions(kind) {
  const seen = new Map();   // one entry per name, ignoring upper/lower case
  [...DB.profiles.values()].flatMap(p => kind === 'tags' ? tagsOf(p) : [String(p[kind] || '').trim()])
    .filter(Boolean).forEach(v => { if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v); });
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
function openCombo(input, all) {
  const box = input.parentElement.querySelector('.combo-list'); if (!box) return;
  let q = input.value.trim().toLowerCase(), have = [];
  if (input.dataset.combo === 'tags') { const parts = input.value.split(','); q = parts.pop().trim().toLowerCase(); have = parts.map(t => t.trim().toLowerCase()); }
  const opts = comboOptions(input.dataset.combo).filter(o => !have.includes(o.toLowerCase()) && (all || o.toLowerCase().includes(q)))
    .sort((a, b) => (all || !q ? 0 : (b.toLowerCase().startsWith(q) ? 1 : 0) - (a.toLowerCase().startsWith(q) ? 1 : 0)));
  box.replaceChildren(...opts.map(o => { const b = document.createElement('div'); b.className = 'combo-opt'; b.setAttribute('role', 'option'); b.textContent = o; b.dataset.comboValue = o; return b; }));
  if (!opts.length) { const e = document.createElement('div'); e.className = 'combo-empty'; e.textContent = comboOptions(input.dataset.combo).length ? 'No match, a new name is fine too' : 'No names yet, type a new one'; box.append(e); }
  box.classList.add('open'); input.setAttribute('aria-expanded', 'true');
}
function closeCombos(except) {
  let closed = false;
  document.querySelectorAll('.combo-list.open').forEach(b => { if (b === except) return; b.classList.remove('open'); b.parentElement.querySelector('input').setAttribute('aria-expanded', 'false'); closed = true; });
  return closed;
}
function pickCombo(input, value) {
  if (input.dataset.combo === 'tags') {
    const parts = input.value.split(',').map(t => t.trim()); parts.pop();
    input.value = [...parts.filter(Boolean), value].join(', ') + ', ';
    input.focus(); openCombo(input, true);   // ready for the next tag
  } else { input.value = value; input.focus(); closeCombos(); }
  input.setSelectionRange(input.value.length, input.value.length);
}
function comboKey(e) {   // arrows, Enter and Escape inside a suggestion list; true when handled
  const input = e.target, box = input.parentElement.querySelector('.combo-list');
  if (!box || !box.classList.contains('open')) { if (e.key === 'ArrowDown') { openCombo(input, true); return true; } return false; }
  const opts = [...box.querySelectorAll('.combo-opt')], i = opts.findIndex(o => o.classList.contains('active'));
  if (e.key === 'Escape') { closeCombos(); e.preventDefault(); return true; }
  if (e.key === 'Enter' && i >= 0) { e.preventDefault(); pickCombo(input, opts[i].dataset.comboValue); return true; }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && opts.length) {
    e.preventDefault();
    const j = e.key === 'ArrowDown' ? (i + 1) % opts.length : (i <= 0 ? opts.length - 1 : i - 1);
    opts.forEach((o, k) => o.classList.toggle('active', k === j)); opts[j].scrollIntoView({ block: 'nearest' });
    return true;
  }
  return false;
}
document.addEventListener('focusin', e => { const el = e.target; if (el.dataset && el.dataset.combo) { closeCombos(el.parentElement.querySelector('.combo-list')); if (!restoringFocus) openCombo(el, true); } else closeCombos(); });
document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.combo) openCombo(e.target, false); });
document.addEventListener('mousedown', e => { if (e.target.closest('.combo-list, .combo .chev')) e.preventDefault(); });   // keep the cursor in the field
document.addEventListener('click', e => {
  const o = e.target.closest('[data-combo-value]');
  if (o) return pickCombo(o.closest('.combo').querySelector('input'), o.dataset.comboValue);
  if (e.target.closest('.combo .chev')) {
    const input = e.target.closest('.combo').querySelector('input');
    if (input.getAttribute('aria-expanded') === 'true' && document.activeElement === input) closeCombos(); else { input.focus(); openCombo(input, true); }
    return;
  }
  if (!e.target.closest('.combo')) closeCombos();
});

