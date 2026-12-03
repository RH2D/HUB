'use strict';
// ======================================================================
// Drawer
// ======================================================================
function openDrawer(kind, id, extra) { ui.drawer = { kind, id, extra: extra || {} }; refreshDrawer(true); }
function closeDrawer() {
  ui.drawer = null;
  $('#drawer').classList.remove('open'); $('#overlay').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  if (location.search.includes('s=')) history.replaceState(null, '', location.pathname);
}
function refreshDrawer(first) {
  const d = ui.drawer; if (!d) return;
  const el = $('#drawer');
  let html = '';
  if (d.kind === 'spool') { const s = DB.spools.get(d.id); if (!s) return closeDrawer(); html = drawerSpool(s); }
  else if (d.kind === 'add') html = drawerAdd(d.extra);
  else if (d.kind === 'profile') html = drawerProfile(d.id ? DB.profiles.get(d.id) : null, d.extra);
  else if (d.kind === 'type') html = drawerType(d.id ? DB.spoolTypes.get(d.id) : null);
  if (first) el.innerHTML = html;
  else keepEdits(el, () => { el.innerHTML = html; });   // keep what the person is typing
  el.classList.add('open'); $('#overlay').classList.add('open'); el.setAttribute('aria-hidden', 'false');
  if (first) {
    el.querySelector('.dr-body') && (el.querySelector('.dr-body').scrollTop = 0);
    const f = d.extra.focus && el.querySelector('#' + d.extra.focus);
    if (f) setTimeout(() => f.focus(), 230);
    if (d.kind === 'spool') loadHistory(d.id);
    if (d.kind === 'add') updateAddPreview();
  }
}
const drHead = (title, sub, left, right) => `<div class="dr-head">${left || ''}<div style="flex:1;min-width:0"><h3>${title}</h3>${sub ? `<div class="small muted" style="margin-top:3px">${sub}</div>` : ''}</div>${right || ''}<button class="icon-btn" data-act="close-drawer" title="Close"><span class="ms">close</span></button></div>`;

function drawerSpool(s) {
  const p = profileOf(s), t = typeOf(s);
  const net = netOf(s), nom = nominalOf(s), pct = Math.min(100, Math.round(net / nom * 100));
  const locs = [...DB.locations.values()].sort((a, b) => (num(a.sort) ?? 999) - (num(b.sort) ?? 999));
  const types = [...DB.spoolTypes.values()].sort((a, b) => a.name.localeCompare(b.name));
  const used = s.status === 'Used up';
  return drHead(esc(profName(p)), `${esc(p ? p.manufacturer + ' · ' + p.material : '')} ${s.stock_id ? `· <span class="idchip">${esc(s.stock_id)}</span>` : ''}`,
    `<span class="spool" style="width:48px;height:48px"><span class="fil" style="--sw:${esc(swatchCss(p))}"></span></span>`,
    p ? `<button class="icon-btn ${p.favorite === 'yes' ? 'on' : ''}" data-act="fav" data-uid="${esc(p.uid)}" title="Favorite (all spools of this filament)"><span class="ms ${p.favorite === 'yes' ? 'fill' : ''}">star</span></button>` : '') +
  `<div class="dr-body" data-keep-scroll>
    <div class="lvl-${levelOf(s)}">
      <div class="bigweight"><span class="g">${net} g</span><span class="muted">of ${nom} g · ${pct}%</span><span style="display:flex;gap:4px;flex-wrap:wrap">${badges(p, s)}</span></div>
      <div class="bar" style="height:6px"><i style="width:${pct}%"></i></div>
      ${moistureText(s) ? `<div class="small" style="margin-top:8px;display:flex;gap:6px;align-items:center;color:${isFreshDry(s) ? 'var(--info)' : 'var(--muted)'}"><span class="ms" style="font-size:16px">humidity_mid</span>${esc(moistureText(s))}</div>` : ''}
      <div class="small muted" style="margin-top:6px">${num(s.gross_g) !== null ? `Gross ${s.gross_g} g − ${t ? esc(t.name) + ' ' : ''}spool ${tareOf(s)} g` : (s.status === 'Sealed' ? 'Sealed: counted as full until you weigh it' : 'Not weighed yet: counted as full')}${s.location ? ` · <span class="ms" style="font-size:14px">location_on</span> ${esc(locName(s.location))}` : ''}</div>
    </div>
    ${used ? '' : `<div class="section"><h4>Quick update</h4>
      <div class="form-grid">
        <div class="field"><label for="q-gross">Weigh (scale reading, g)</label><div class="row-inline"><input id="q-gross" type="text" inputmode="decimal" autocomplete="off" placeholder="${esc(num(s.gross_g) ?? nom + tareOf(s))}"><button class="btn primary" data-act="do-weigh" data-uid="${esc(s.uid)}">Save</button></div></div>
        <div class="field"><label for="q-use">Used for a print (g)</label><div class="row-inline"><input id="q-use" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 85"><button class="btn" data-act="do-use" data-uid="${esc(s.uid)}">Save</button></div></div>
      </div>
      <div class="actions-grid" style="margin-top:10px">
        <button class="btn sm" data-act="dry" data-uid="${esc(s.uid)}"><span class="ms">heat</span>${isFreshDry(s) ? 'Dried again today' : 'Dried today'}</button>
        <button class="btn sm" data-act="open-today" data-uid="${esc(s.uid)}" ${s.status === 'Sealed' || !s.opened ? '' : 'disabled'}><span class="ms">package_2</span>Opened today</button>
        <select class="compact" data-act-change="move" data-uid="${esc(s.uid)}" style="width:100%"><option value="">Move to…</option>${locs.map(l => `<option value="${esc(l.uid)}" ${s.location === l.uid ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}<option value="-">No location</option></select>
        <button class="btn sm" data-act="add-another" data-uid="${esc(s.uid)}"><span class="ms">add</span>Add another</button>
      </div></div>`}
    ${p ? `<div class="section"><h4>Print settings</h4><div class="tiles">
      ${[['nozzle_c', 'Nozzle'], ['bed_c', 'Bed'], ['chamber_c', 'Chamber'], ['softening_c', 'Softening']].map(([f, l]) => `<div class="tile"><b>${num(p[f]) ? p[f] + ' °C' : '–'}</b><span>${l}</span></div>`).join('')}</div>
      ${p.note ? `<p class="small" style="margin:10px 0 0"><span class="ms note-ic">sticky_note_2</span> ${esc(p.note)}</p>` : ''}
      <div class="row-inline" style="margin-top:10px;flex-wrap:wrap"><button class="btn sm" data-act="open-profile" data-uid="${esc(p.uid)}"><span class="ms">edit</span>Edit profile</button>${reorderBtn(p)}<button class="btn sm" data-act="label" data-uid="${esc(s.uid)}"><span class="ms">print</span>Label</button></div></div>` : ''}
    <div class="section"><h4>Details</h4><div class="form-grid">
      <div class="field"><label for="e-stock_id">Stock ID</label><input id="e-stock_id" value="${esc(s.stock_id)}"></div>
      <div class="field"><label for="e-status">Status</label><select id="e-status">${['Sealed', 'Open', 'Used up'].map(v => `<option ${s.status === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="field"><label for="e-spool_type">Spool type</label><select id="e-spool_type"><option value="">–</option>${types.map(x => `<option value="${esc(x.uid)}" ${s.spool_type === x.uid ? 'selected' : ''}>${esc(x.name)} (${num(x.tare_g) ?? 0} g)</option>`).join('')}</select></div>
      <div class="field"><label for="e-location">Location</label><select id="e-location"><option value="">–</option>${locs.map(l => `<option value="${esc(l.uid)}" ${s.location === l.uid ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="e-gross_g">Gross weight (g)</label><input id="e-gross_g" type="text" inputmode="decimal" autocomplete="off" value="${esc(s.gross_g)}"></div>
      <div class="field"><label for="e-nominal_g">Full net weight (g)</label><input id="e-nominal_g" type="text" inputmode="decimal" autocomplete="off" value="${esc(s.nominal_g)}"></div>
      <div class="field"><label for="e-purchased">Purchased</label><input id="e-purchased" type="date" value="${esc(s.purchased)}"></div>
      <div class="field"><label for="e-opened">Opened</label><input id="e-opened" type="date" value="${esc(s.opened)}"></div>
      <div class="field"><label for="e-dried">Last dried</label><input id="e-dried" type="date" value="${esc(s.dried)}"></div>
      <div class="field"><label for="e-price_paid">Price paid (${esc(S('currency'))})</label><input id="e-price_paid" type="text" inputmode="decimal" autocomplete="off" value="${esc(s.price_paid)}"></div>
      <div class="field full"><label for="e-note">Note</label><textarea id="e-note">${esc(s.note)}</textarea></div>
    </div>
    <div class="modal-actions"><button class="btn primary" data-act="save-spool" data-uid="${esc(s.uid)}"><span class="ms">check</span>Save details</button></div></div>
    <div class="section"><h4>History</h4><div class="hist" id="hist">${ui.hist && ui.hist.uid === s.uid ? ui.hist.html : '<span class="muted small">Loading…</span>'}</div></div>
  </div>
  <div class="dr-foot">
    ${used ? `<button class="btn" data-act="restore" data-uid="${esc(s.uid)}"><span class="ms">undo</span>Back in stock</button>` : `<button class="btn" data-act="archive" data-uid="${esc(s.uid)}"><span class="ms">inventory</span>Used up</button>`}
    <button class="btn danger" data-act="delete-spool" data-uid="${esc(s.uid)}"><span class="ms">delete</span>Delete</button>
  </div>`;
}
let histTimer = null;
async function loadHistory(id) {
  let html;
  try {
    const r = await Api.call({ action: 'history', uid: id, limit: 30 });
    if (!r.ok) throw apiError(r);
    html = r.entries.length ? r.entries.map(e => `<div class="h"><span class="t">${esc(new Date(e.time).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span><span><b>${esc(e.action)}</b> ${esc(historyText(e))}</span></div>`).join('') : '<span class="muted small">No changes recorded yet.</span>';
  } catch (e) { html = `<span class="muted small">History needs a connection.</span>`; }
  ui.hist = { uid: id, html };
  const el = $('#hist'); if (el && ui.drawer && ui.drawer.id === id) el.innerHTML = html;
}
function historyText(e) {
  let b = null, a = null;
  try { b = e.before ? JSON.parse(e.before) : null; a = e.after ? JSON.parse(e.after) : null; } catch (x) {}
  if (!a || !b) return '';
  const names = { gross_g: 'gross', status: 'status', location: 'location', dried: 'dried', opened: 'opened', stock_id: 'ID', note: 'note', spool_type: 'spool type', nominal_g: 'full weight', price_paid: 'price' };
  return Object.keys(names).filter(k => String(a[k] ?? '') !== String(b[k] ?? '')).map(k => {
    const f = v => k === 'location' ? (locName(v) || '–') : k === 'spool_type' ? ((DB.spoolTypes.get(v) || {}).name || '–') : (v === '' || v === undefined ? '–' : v);
    return `${names[k]} ${f(b[k])} → ${f(a[k])}`;
  }).join(', ');
}

const uniqSorted = list => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));
// Color choices in Add spool: "Red", or "Red (Silk)", "Red (CF)", "Red (plain)" when one color has variants.
// Manufacturer and material are added to the name only while they are not chosen yet.
function variantLabels(list, mfg, mat) {
  const base = q => [mfg ? '' : q.manufacturer, mat ? '' : q.material, q.color_name || '?'].filter(Boolean).join(' ');
  const count = new Map(); list.forEach(q => { const k = base(q).toLowerCase(); count.set(k, (count.get(k) || 0) + 1); });
  const out = new Map();
  list.forEach(q => {
    const extras = [q.finish, ...tagsOf(q)].filter(Boolean);
    out.set(q.uid, base(q) + (extras.length ? ` (${extras.join(', ')})` : count.get(base(q).toLowerCase()) > 1 ? ' (plain)' : ''));
  });
  const seen = new Map(); out.forEach(v => seen.set(v, (seen.get(v) || 0) + 1));
  list.forEach(q => { if (seen.get(out.get(q.uid)) > 1) out.set(q.uid, out.get(q.uid) + ' · ' + (q.master_id || q.uid)); });   // still twins: show the Master ID
  return out;
}
function drawerAdd(x) {
  const all = [...DB.profiles.values()], start = x.profile ? DB.profiles.get(x.profile) : null;
  let mfg = x.mfg ?? (start ? start.manufacturer : ''), mat = x.mat ?? (start ? start.material : '');
  const mfgs = uniqSorted(all.map(q => q.manufacturer));
  if (!mfgs.includes(mfg)) mfg = '';
  const mats = uniqSorted(all.filter(q => !mfg || q.manufacturer === mfg).map(q => q.material));
  if (!mats.includes(mat)) mat = '';
  if (mfg && !mat && mats.length === 1) mat = mats[0];
  const variants = all.filter(q => (!mfg || q.manufacturer === mfg) && (!mat || q.material === mat));
  const labels = variantLabels(variants, mfg, mat);
  variants.sort((a, b) => labels.get(a.uid).localeCompare(labels.get(b.uid)));
  let pid = variants.some(q => q.uid === x.profile) ? x.profile : '';
  if (!pid && mfg && mat && variants.length === 1) pid = variants[0].uid;
  // Another profile was picked: its own spool type, weight and price replace the old ones.
  if (x.shownProfile !== undefined && pid !== x.shownProfile) { delete x.spool_type; delete x.nominal_g; delete x.price_paid; }
  Object.assign(x, { mfg, mat, profile: pid, shownProfile: pid });
  const p = pid ? DB.profiles.get(pid) : null;
  const types = [...DB.spoolTypes.values()].sort((a, b) => a.name.localeCompare(b.name));
  const locs = [...DB.locations.values()].sort((a, b) => (num(a.sort) ?? 999) - (num(b.sort) ?? 999));
  const typeSel = x.spool_type ?? (p ? p.default_spool_type : '');
  return drHead('Add spool', 'New spools get the next free stock ID.') + `<div class="dr-body" data-keep-scroll><div class="form-grid">
    <div class="field"><label for="a-mfg">Manufacturer</label><select id="a-mfg" data-act-change="add-filter"><option value="">Choose…</option>${mfgs.map(v => `<option ${v === mfg ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
    <div class="field"><label for="a-mat">Material</label><select id="a-mat" data-act-change="add-filter"><option value="">${mfg ? 'Choose…' : 'Any'}</option>${mats.map(v => `<option ${v === mat ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
    <div class="field full"><label for="a-profile">Color</label><select id="a-profile" data-act-change="add-profile"><option value="">Choose from ${variants.length}…</option>${variants.map(q => `<option value="${esc(q.uid)}" ${q.uid === pid ? 'selected' : ''}>${esc(labels.get(q.uid))}</option>`).join('')}</select>
      ${p ? `<div class="add-pick">${swatch(p)}<b>${esc(profFull(p))}</b>${badges(p)}${p.master_id ? `<span class="idchip">${esc(p.master_id)}</span>` : ''}</div>` : ''}
      <span class="hint">Not in the list? <a href="#" data-act="new-profile">Create a profile</a></span></div>
    <div class="field"><label for="a-status">Status</label><select id="a-status" data-act-change="add-refresh">${['Sealed', 'Open'].map(v => `<option ${(x.status || 'Sealed') === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div class="field"><label for="a-qty">How many</label><input id="a-qty" type="text" inputmode="numeric" autocomplete="off" value="${esc(x.qty || 1)}" data-input="add-preview"></div>
    <div class="field"><label for="a-type">Spool type</label><select id="a-type"><option value="">–</option>${types.map(t => `<option value="${esc(t.uid)}" ${typeSel === t.uid ? 'selected' : ''}>${esc(t.name)} (${num(t.tare_g) ?? 0} g)</option>`).join('')}</select></div>
    <div class="field"><label for="a-nominal">Full net weight (g)</label><input id="a-nominal" type="text" inputmode="decimal" autocomplete="off" value="${esc(x.nominal_g ?? (p ? p.nominal_g || 1000 : 1000))}"></div>
    <div class="field"><label for="a-gross">Gross weight (g)</label><input id="a-gross" type="text" inputmode="decimal" autocomplete="off" placeholder="${(x.status || 'Sealed') === 'Sealed' ? 'optional' : 'scale reading'}" value="${esc(x.gross_g ?? '')}"></div>
    <div class="field"><label for="a-location">Location</label><select id="a-location"><option value="">–</option>${locs.map(l => `<option value="${esc(l.uid)}" ${x.location === l.uid ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="a-purchased">Purchased</label><input id="a-purchased" type="date" value="${esc(x.purchased ?? today())}"></div>
    <div class="field"><label for="a-price">Price per spool (${esc(S('currency'))})</label><input id="a-price" type="text" inputmode="decimal" autocomplete="off" value="${esc(x.price_paid ?? (p ? p.price : ''))}"></div>
    <div class="field full"><label for="a-note">Note</label><textarea id="a-note">${esc(x.note || '')}</textarea></div>
  </div><p class="hint" id="add-preview"></p></div>
  <div class="dr-foot"><button class="btn" data-act="close-drawer">Cancel</button><button class="btn primary" data-act="do-add"><span class="ms">check</span>Add to stock</button></div>`;
}
function updateAddPreview() {
  const el = $('#add-preview'); if (!el) return;
  const p = DB.profiles.get(($('#a-profile') || {}).value);
  const qty = Math.max(1, Math.min(20, parseInt(($('#a-qty') || {}).value) || 1));
  if (!p) { el.textContent = ''; return; }
  if (!p.master_id) { el.innerHTML = `<span style="color:var(--bad)">This profile has no Master ID (Zkratka) yet, so no stock ID can be made. Set it in the profile first.</span>`; return; }
  el.textContent = 'Stock ID' + (qty > 1 ? 's' : '') + ': ' + nextStockIds(p.master_id, qty).join(', ');
}
function drawerProfile(p, x) {
  const isNew = !p;
  p = p || Object.assign({ uid: '', master_id: '', manufacturer: '', material: '', color_name: '', hex: '#888888', hex2: '', hex3: '', finish: '', tags: '', nozzle_c: '', bed_c: '', chamber_c: '', softening_c: '', nominal_g: 1000, default_spool_type: '', price: '', product_url: '', favorite: '', min_stock_g: '', note: '' }, x.copy || {});
  const types = [...DB.spoolTypes.values()].sort((a, b) => a.name.localeCompare(b.name));
  const spools = isNew ? [] : [...DB.spools.values()].filter(s => s.profile === p.uid);
  const f = (k, label, type = 'text', extra = '') => `<div class="field"><label for="p-${k}">${label}</label><input id="p-${k}" type="${type}" value="${esc(p[k])}" ${extra}></div>`;
  const combo = (k, label, extra = '') => `<div class="field"><label for="p-${k}">${label}</label><div class="combo"><input id="p-${k}" type="text" value="${esc(p[k])}" data-combo="${k}" autocomplete="off" role="combobox" aria-expanded="false" ${extra}><span class="ms chev">expand_more</span><div class="combo-list" role="listbox"></div></div></div>`;
  return drHead(isNew ? 'New profile' : esc(p.color_name || 'Profile'), isNew ? '' : esc(p.manufacturer + ' · ' + p.material), swatch(p, 'lg'),
    isNew ? '' : `<button class="icon-btn ${p.favorite === 'yes' ? 'on' : ''}" data-act="fav" data-uid="${esc(p.uid)}" title="Favorite"><span class="ms ${p.favorite === 'yes' ? 'fill' : ''}">star</span></button>`) +
  `<div class="dr-body" data-keep-scroll><div class="form-grid">
    ${combo('manufacturer', 'Manufacturer')}${combo('material', 'Material')}
    ${f('color_name', 'Color name')}${f('master_id', 'Master ID (Zkratka)', 'text', 'autocapitalize="characters" placeholder="PM.ABS.RD-S"')}
    <div class="field full"><label>Colors</label><div class="row-inline"><input type="color" id="p-hex" value="${esc(/^#[0-9a-f]{6}$/i.test(p.hex) ? p.hex : '#888888')}" title="Main color"><input type="color" id="p-hex2" value="${esc(/^#[0-9a-f]{6}$/i.test(p.hex2) ? p.hex2 : '#888888')}" title="Second color" data-optional="${p.hex2 ? '' : 'unset'}"><input type="color" id="p-hex3" value="${esc(/^#[0-9a-f]{6}$/i.test(p.hex3) ? p.hex3 : '#888888')}" title="Third color" data-optional="${p.hex3 ? '' : 'unset'}"><span class="hint">2nd and 3rd only for dual/tri-color or chameleon. <a href="#" data-act="clear-hex">Clear them</a></span></div></div>
    <div class="field"><label for="p-finish">Finish</label><select id="p-finish">${FINISHES.map(v => `<option value="${v}" ${p.finish === v ? 'selected' : ''}>${v || 'Plain'}</option>`).join('')}</select></div>
    ${combo('tags', 'Tags (comma separated)', 'placeholder="CF, Support, High speed"')}
    ${f('nozzle_c', 'Nozzle (°C)', 'text', 'inputmode="decimal"')}${f('bed_c', 'Bed (°C)', 'text', 'inputmode="decimal"')}
    ${f('chamber_c', 'Chamber (°C)', 'text', 'inputmode="decimal"')}${f('softening_c', 'Softening (°C)', 'text', 'inputmode="decimal"')}
    ${f('nominal_g', 'Full net weight (g)', 'text', 'inputmode="decimal"')}
    <div class="field"><label for="p-default_spool_type">Default spool type</label><select id="p-default_spool_type"><option value="">–</option>${types.map(t => `<option value="${esc(t.uid)}" ${p.default_spool_type === t.uid ? 'selected' : ''}>${esc(t.name)} (${num(t.tare_g) ?? 0} g)</option>`).join('')}</select></div>
    ${f('price', 'Price per spool (' + esc(S('currency')) + ')', 'text', 'inputmode="decimal"')}${f('min_stock_g', 'Keep in stock (g)', 'text', 'inputmode="decimal" placeholder="optional"')}
    <div class="field full"><label for="p-product_url">Product link (for reordering)</label><input id="p-product_url" type="url" value="${esc(p.product_url)}" placeholder="https://"></div>
    <div class="field full"><label for="p-note">Note</label><textarea id="p-note">${esc(p.note)}</textarea></div>
  </div>
  ${isNew ? '' : `<div class="section"><h4>Spools of this profile (${spools.length})</h4>${spools.length ? spools.map(s => `<div class="row-inline" style="justify-content:space-between;padding:4px 0;cursor:pointer" data-act="open-spool" data-uid="${esc(s.uid)}"><span><span class="idchip">${esc(s.stock_id || 'no ID')}</span> ${esc(s.status)}</span><b>${netOf(s)} g</b></div>`).join('') : '<span class="muted small">None</span>'}
    <div style="margin-top:10px"><button class="btn sm" data-act="add-spool" data-profile="${esc(p.uid)}"><span class="ms">add</span>Add spool of this</button> <button class="btn sm" data-act="copy-profile" data-uid="${esc(p.uid)}"><span class="ms">content_copy</span>Duplicate profile</button></div></div>`}
  </div>
  <div class="dr-foot">${isNew ? '' : `<button class="btn danger" data-act="delete-profile" data-uid="${esc(p.uid)}" style="margin-right:auto"><span class="ms">delete</span>Delete</button>`}<button class="btn" data-act="close-drawer">Cancel</button><button class="btn primary" data-act="save-profile" data-uid="${esc(p.uid)}"><span class="ms">check</span>Save</button></div>`;
}
function drawerType(t) {
  const isNew = !t;
  t = t || { uid: '', name: '', tare_g: '', note: '' };
  const used = isNew ? 0 : [...DB.spools.values()].filter(s => s.spool_type === t.uid).length;
  return drHead(isNew ? 'New spool type' : esc(t.name), isNew ? '' : `Used by ${used} spool${used === 1 ? '' : 's'}`) + `<div class="dr-body" data-keep-scroll><div class="form-grid">
    <div class="field full"><label for="t-name">Name</label><input id="t-name" value="${esc(t.name)}" placeholder="e.g. Bambu Lab reusable"></div>
    <div class="field"><label for="t-tare">Empty weight (g)</label><input id="t-tare" type="text" inputmode="decimal" autocomplete="off" value="${esc(t.tare_g)}"></div>
    <div class="field full"><label for="t-note">Note</label><textarea id="t-note">${esc(t.note)}</textarea></div>
  </div><p class="hint">Weigh an empty spool of this kind once on your own scale; makers change their spools.</p></div>
  <div class="dr-foot">${isNew ? '' : `<button class="btn danger" data-act="delete-type" data-uid="${esc(t.uid)}" style="margin-right:auto"><span class="ms">delete</span>Delete</button>`}<button class="btn" data-act="close-drawer">Cancel</button><button class="btn primary" data-act="save-type" data-uid="${esc(t.uid)}"><span class="ms">check</span>Save</button></div>`;
}

