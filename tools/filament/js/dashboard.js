'use strict';
// ---------------- dashboard (start page) ----------------
// Usage comes from the Log tab: every weigh / use / used-up change lowers a spool's net weight.
const usage = { entries: null, at: 0, loading: false, error: null, stale: false };
async function loadUsage(force) {
  if (usage.loading) return;
  if (!force && !usage.stale && Date.now() - usage.at < (usage.error ? 10000 : 60000)) return;
  usage.loading = true; usage.stale = false;
  try {
    const r = await Api.call({ action: 'history', limit: 5000 });
    if (!r.ok) throw apiError(r);
    usage.entries = r.entries; usage.error = null;
  } catch (e) { usage.error = e; }
  usage.at = Date.now(); usage.loading = false;
  if (ui.view === 'dash') render();
}
const priceOf = r => { const p = num(r.price_paid); return p !== null ? p : num((DB.profiles.get(r.profile) || {}).price); };
const perGram = r => { const pr = priceOf(r); return pr === null ? null : pr / nominalOf(r); };   // price of one gram, or null
const logNet = r => r ? netOf(r) : 0;   // net grams of a spool row as stored in the Log
function usageEvents() {
  const out = [];
  (usage.entries || []).forEach(e => {
    if (e.table !== 'spools' || !e.before || !e.after) return;
    let b, a; try { b = JSON.parse(e.before); a = JSON.parse(e.after); } catch (x) { return; }
    const d = logNet(b) - logNet(a), t = Date.parse(e.time);
    if (d && !isNaN(t)) out.push({ spool: e.uid, profile: a.profile, t, d, ppg: perGram(a), label: e.label || a.stock_id });
  });
  return out;
}
// Sum per spool first and never below zero, so an undo or a re-weigh up cancels out instead of counting twice.
function usedIn(events, from, to) {
  const per = new Map();
  events.forEach(e => { if (e.t >= from && e.t < to) { const x = per.get(e.spool) || { g: 0 }; x.g += e.d; x.profile = e.profile; x.ppg = e.ppg; x.label = e.label; per.set(e.spool, x); } });
  const r = { g: 0, money: 0, unpriced: 0, byProfile: new Map(), bySpool: new Map() };
  per.forEach((x, spool) => {
    if (x.g <= 0) return;
    const m = x.ppg === null ? 0 : x.g * x.ppg;
    r.g += x.g; r.money += m; if (x.ppg === null) r.unpriced += x.g;
    r.bySpool.set(spool, { g: x.g, money: m, priced: x.ppg !== null, profile: x.profile, label: x.label });
    const p = r.byProfile.get(x.profile) || { g: 0, money: 0 }; p.g += x.g; p.money += m; r.byProfile.set(x.profile, p);
  });
  return r;
}
const boughtList = (from, to) => [...DB.spools.values()].filter(s => { const t = s.purchased ? Date.parse(s.purchased + 'T00:00:00') : NaN; return t >= from && t < to; });
function boughtIn(from, to) {   // spools with a Purchased date in [from, to)
  const r = { money: 0, n: 0, unpriced: 0 };
  boughtList(from, to).forEach(s => { r.n++; const p = priceOf(s); if (p === null) r.unpriced++; else r.money += p; });
  return r;
}
const fmtG = g => g >= 1000 ? (g / 1000).toFixed(g >= 10000 ? 1 : 2) + ' kg' : Math.round(g) + ' g';
const fmtMoney = v => (v < 10 && v > 0 ? v.toFixed(1) : Math.round(v).toLocaleString()) + ' ' + S('currency');
const fmtMoneyShort = v => v >= 10000 ? Math.round(v / 1000) + 'k' : v >= 1000 ? (v / 1000).toFixed(1) + 'k' : String(Math.round(v));   // chart labels; the panel says the currency
function agoTime(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60); if (h < 24) return h + ' h ago';
  const d = Math.round(h / 24); return d === 1 ? 'yesterday' : d < 60 ? d + ' days ago' : Math.round(d / 30.4) + ' months ago';
}
function last12Months() {
  const d0 = new Date(); d0.setDate(1); d0.setHours(0, 0, 0, 0);
  const out = [];
  for (let i = 11; i >= 0; i--) {
    const a = new Date(d0.getFullYear(), d0.getMonth() - i, 1), b = new Date(d0.getFullYear(), d0.getMonth() - i + 1, 1);
    out.push({ from: a.getTime(), to: b.getTime(), label: a.toLocaleDateString(undefined, { month: 'short' }), long: a.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) });
  }
  return out;
}
function colChart(cols, short, long) {   // cols: [{label, long, v, extra}]
  const max = Math.max(1e-9, ...cols.map(c => c.v));
  const maxI = cols.reduce((bi, c, i) => c.v > cols[bi].v ? i : bi, 0), last = cols.length - 1;
  return `<div class="cols">${cols.map((c, i) => `<div class="col" tabindex="0" data-tip="${esc(c.long + '|' + long(c.v) + '|' + (c.extra || '') + (c.kind ? '|Click to see the spools' : ''))}" ${c.kind ? `data-act="month-detail" data-kind="${c.kind}" data-from="${c.from}" data-to="${c.to}"` : ''}>
      ${i === last || (i === maxI && c.v > 0) ? `<span class="cv" style="bottom:calc(${(c.v / max * 100).toFixed(1)}% + 3px)">${esc(short(c.v))}</span>` : ''}
      <i style="height:${(c.v / max * 100).toFixed(1)}%"></i></div>`).join('')}</div>
    <div class="col-labels">${cols.map(c => `<span>${esc(c.label)}</span>`).join('')}</div>`;
}
function hbars(rows, fmt) {   // rows: [{label, value, sub, tip, swatch, act, uid}]
  const max = Math.max(1e-9, ...rows.map(r => r.value));
  return `<div class="hbars">${rows.map(r => `<div class="hbar" tabindex="0" data-tip="${esc(r.tip || '')}" ${r.act ? `data-act="${r.act}" data-uid="${esc(r.uid)}"` : ''}>
    <div class="hl">${r.swatch || ''}<span>${esc(r.label)}</span></div>
    <div class="hv"><i style="width:calc(${(r.value / max * 100).toFixed(1)}% - ${Math.round(r.value / max * 130)}px)"></i><span><b>${fmt(r.value)}</b>${r.sub ? ' · ' + esc(r.sub) : ''}</span></div>
  </div>`).join('')}</div>`;
}
function groupStock(keyFn) {
  const m = new Map();
  DB.spools.forEach(s => {
    if (s.status === 'Used up') return;
    const k = keyFn(s) || 'Unknown', e = m.get(k) || { g: 0, n: 0, sealed: 0, low: 0 };
    e.g += netOf(s); e.n++; if (s.status === 'Sealed') e.sealed++; if (levelOf(s) === 'low') e.low++;
    m.set(k, e);
  });
  return [...m.entries()].sort((a, b) => b[1].g - a[1].g).map(([label, e]) => ({
    label, value: e.g, sub: `${e.n} spool${e.n === 1 ? '' : 's'}`,
    tip: `${label}|${fmtG(e.g)}|${e.n} spools · ${e.sealed} sealed · ${e.low} low`
  }));
}

// What the dashboard shows is chosen per device (Customize), so the phone can show less.
const TILES = [['scan', 'Scan label (button)'], ['add_spool', 'Add spool (button)'], ['add_profile', 'Add profile (button)'], ['stock', 'In stock'], ['used_g', 'Used, 30 days'], ['used_money', 'Used value, 30 days'], ['paid', 'Paid, 30 days'], ['low', 'Low spools'], ['value', 'Stock value'], ['usedup', 'Used-up spools']];
const PANELS = [['search', 'Quick search'], ['usage', 'Used per month'], ['spend', 'Spent per month'], ['attention', 'Needs attention'], ['most', 'Most used'], ['recent', 'Recent changes'], ['runway', 'How long stock lasts'], ['favorites', 'Favorites'], ['material', 'Stock by material'], ['brand', 'Stock by brand'], ['location', 'Stock by location']];
const DASH_DEFAULT = { v: 3, tiles: ['scan', 'add_spool', 'add_profile', 'stock', 'used_g', 'used_money', 'paid', 'low', 'value'], panels: PANELS.map(p => p[0]) };
function dashConf() {
  let d = conf.dash || DASH_DEFAULT;
  // Buttons added in later versions show up for people who had already customized the dashboard.
  if (!d.v) d = { v: 2, tiles: ['add_spool', 'add_profile', ...(d.tiles || [])], panels: d.panels };
  if (d.v < 3) { d = { v: 3, tiles: ['scan', ...d.tiles.filter(t => t !== 'scan')], panels: d.panels }; saveDash(d); }
  const ok = (list, all) => (list || []).filter(id => all.some(x => x[0] === id));
  return { v: 3, tiles: ok(d.tiles, TILES), panels: ok(d.panels, PANELS) };
}
function saveDash(d) { saveConf('dash', d); }

function matchSpools(text) {
  const q = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return [...DB.spools.values()].filter(s => s.status !== 'Used up' && spoolMatches(s, q));
}
function dashResults() {
  const text = ui.dq || '', g = num(ui.dg);
  if (!text.trim() && !(g > 0)) return `<p class="hint" style="margin:8px 0 0">Type a color, brand, material or stock ID, and/or the grams of a print to see which spools can do it.</p>`;
  const need = g > 0 ? g * (1 + SN('print_margin_pct') / 100) : 0;
  const list = matchSpools(text);
  const fits = need ? list.filter(s => netOf(s) >= need) : list;
  // Spools that fit come first, smallest first (use up partial spools before opening full ones).
  const shown = (need ? [...fits].sort((a, b) => netOf(a) - netOf(b)) : [...list].sort((a, b) => profFull(profileOf(a)).localeCompare(profFull(profileOf(b))))).slice(0, 8);
  let h = `<div class="dres">`;
  if (!shown.length) h += `<p class="hint">${need ? `No spool has ${Math.round(need)} g left${text.trim() ? ' for that search' : ''}.` : 'Nothing matches.'}</p>`;
  shown.forEach(s => {
    const p = profileOf(s);
    h += `<div class="a-row lvl-${levelOf(s)}" data-act="open-spool" data-uid="${esc(s.uid)}">${swatch(p)}<span class="a-main">${esc(profFull(p))} ${badges(p)} <span class="idchip">${esc(s.stock_id)}</span>${s.location ? ` <span class="muted small"><span class="ms" style="font-size:14px">location_on</span>${esc(locName(s.location))}</span>` : ''}</span><b class="small">${netOf(s)} g</b></div>`;
  });
  const total = need ? fits.length : list.length;
  h += `<div class="row-inline" style="justify-content:space-between;margin-top:8px;flex-wrap:wrap"><span class="hint">${need ? `${fits.length} of ${list.length} spool${list.length === 1 ? '' : 's'} can print ${esc(ui.dg)} g (+${SN('print_margin_pct')}%)` : `${total} spool${total === 1 ? '' : 's'}`}${total > shown.length ? ` · showing ${shown.length}` : ''}</span>
    <button class="btn sm" data-act="dash-to-stock"><span class="ms">view_list</span>Open in Stock</button></div></div>`;
  return h;
}

function renderDash() {
  const d = dashConf(), on = id => d.panels.includes(id);
  const active = [...DB.spools.values()].filter(s => s.status !== 'Used up');
  const total = active.reduce((t, s) => t + netOf(s), 0);
  const sealed = active.filter(s => s.status === 'Sealed').length;
  const low = active.filter(s => levelOf(s) === 'low').sort((a, b) => netOf(a) - netOf(b));
  const now = Date.now(), day = 864e5;
  const ev = usage.entries ? usageEvents() : null;
  const u30 = ev ? usedIn(ev, now - 30 * day, now + day) : null;
  const b30 = boughtIn(now - 30 * day, now + day);
  const wait = usage.error ? 'needs a connection' : 'loading…', noPrice = 'add prices to your profiles to see this';
  const money = conf.usageUnit === 'money';
  const cur = esc(S('currency'));

  const tileHtml = {
    stock: () => [fmtKg(total), `${active.length} spools · ${sealed} sealed`],
    used_g: () => u30 ? [fmtG(u30.g), u30.g ? `about ${fmtG(u30.g / 30 * 7)} a week` : 'filament used for prints'] : ['…', wait],
    used_money: () => !u30 ? ['…', wait] : u30.g && !u30.money ? ['–', noPrice] : [fmtMoney(u30.money), u30.unpriced ? `${fmtG(u30.unpriced)} used had no price` : 'what the used filament cost'],
    paid: () => [fmtMoney(b30.money), `new spools: ${b30.n}${b30.unpriced ? `, ${b30.unpriced} without a price` : ''}`],
    low: () => [String(low.length), `under ${SN('low_pct')}% or ${SN('low_g')} g`],
    value: () => active.some(s => priceOf(s) !== null) ? [fmtMoney(stockValue(active)), 'what is left, at purchase price'] : ['–', noPrice],
    usedup: () => [String(DB.spools.size - active.length), 'spools kept as history']
  };
  let h = `<div class="page-head"><h2>Dashboard</h2><div class="spacer"></div>
    <button class="btn sm" data-act="dash-customize"><span class="ms">tune</span>Customize</button>
    <button class="icon-btn" data-act="stats-reload" title="Refresh usage"><span class="ms">refresh</span></button></div>`;
  if (on('search')) h += `<div class="panel dash-search"><div class="tb-row">
      <div class="search"><span class="ms">search</span><input id="dq" type="search" placeholder="${innerWidth < 760 ? 'Color, brand, material…' : 'Quick search: color, brand, material, ID…'}" value="${esc(ui.dq || '')}" data-input="dq" autocomplete="off"></div>
      <div class="grams" title="Can I print this? Enter the grams your slicer says"><span class="ms">scale</span><input id="dg" type="text" inputmode="decimal" autocomplete="off" placeholder="Print g" value="${esc(ui.dg || '')}" data-input="dg"></div>
    </div><div id="dash-results">${dashResults()}</div></div>`;
  const addTile = { scan: ['scan-label', 'qr_code_scanner', 'Scan label', 'open a spool'], add_spool: ['add-spool', 'add_circle', 'Add spool', 'to stock'], add_profile: ['new-profile', 'palette', 'Add profile', 'new filament'] };
  // Up to 6 tiles in one row on a wide screen; more are split into two even rows.
  if (d.tiles.length) h += `<div class="kpis" style="--kc:${d.tiles.length <= 6 ? d.tiles.length : Math.ceil(d.tiles.length / 2)}">${d.tiles.map(id => { if (addTile[id]) { const [act, ic, label, sub] = addTile[id]; return `<button class="kpi kpi-add" data-act="${act}"><span class="ms">${ic}</span><span class="k-value">${label}</span><span class="k-sub">${sub}</span></button>`; } const [v, sub] = tileHtml[id](); return `<div class="kpi"><div class="k-label">${esc(TILES.find(t => t[0] === id)[1])}</div><div class="k-value">${esc(v)}</div><div class="k-sub">${esc(sub)}</div></div>`; }).join('')}</div>`;

  const panel = {};
  panel.usage = () => {
    let x = `<div class="panel"><h3><span>Used per month</span><div class="seg" title="Grams or money"><button class="${money ? '' : 'active'}" data-act="usage-unit" data-v="g">g</button><button class="${money ? 'active' : ''}" data-act="usage-unit" data-v="money">${cur}</button></div></h3>`;
    if (!ev) return x + `<p class="hint">${usage.error ? 'Usage needs a connection to the sheet.' : 'Loading usage from the Log…'}</p></div>`;
    const cols = last12Months().map(m => { const u = usedIn(ev, m.from, m.to); return { label: m.label, long: m.long, kind: 'used', from: m.from, to: m.to, v: money ? u.money : u.g, g: u.g, extra: money ? (u.unpriced ? `${fmtG(u.unpriced)} without a price` : fmtG(u.g)) : (u.money ? fmtMoney(u.money) : '') }; });
    if (!cols.some(c => c.g)) return x + `<p class="hint">Nothing used yet. This fills up as you weigh spools, log prints or mark spools used up.</p></div>`;
    if (money && !cols.some(c => c.v)) return x + `<p class="hint">No prices yet. Fill in “Price per spool” on your profiles (or “Price paid” on a spool) and this shows what the filament you used cost.</p></div>`;
    return x + colChart(cols, money ? fmtMoneyShort : fmtG, money ? fmtMoney : fmtG) +
      `<p class="hint" style="margin-bottom:0">${money ? `Money: grams used × what that spool cost per gram (its price, or the profile price). ` : ''}Counted from weighing, “used for a print” and “used up” since you moved to v3.</p></div>`;
  };
  panel.spend = () => {
    const months = last12Months().map(m => { const b = boughtIn(m.from, m.to); return { label: m.label, long: m.long, kind: 'spent', from: m.from, to: m.to, v: b.money, extra: `${b.n} spool${b.n === 1 ? '' : 's'} bought${b.unpriced ? `, ${b.unpriced} without a price` : ''}` }; });
    const sum = months.reduce((t, m) => t + m.v, 0);
    let x = `<div class="panel"><h3><span>Spent per month</span><span class="hint">${sum ? fmtMoney(sum) + ' in 12 months' : 'last 12 months'}</span></h3>`;
    if (!sum) return x + `<p class="hint">Nothing yet. Spending comes from each spool’s Purchased date and price (or the profile price). New spools get today’s date when you add them.</p></div>`;
    return x + colChart(months, fmtMoneyShort, fmtMoney) + `<p class="hint" style="margin-bottom:0">From each spool’s Purchased date and price paid (or the profile price).</p></div>`;
  };
  panel.most = () => {
    const u90 = ev ? usedIn(ev, now - 90 * day, now + day) : null;
    let x = `<div class="panel"><h3><span>Most used</span><span class="hint">last 90 days${money ? ', ' + cur : ''}</span></h3>`;
    if (!u90) return x + `<p class="hint">${usage.error ? 'Usage needs a connection to the sheet.' : 'Loading…'}</p></div>`;
    if (!u90.byProfile.size) return x + `<p class="hint">Nothing used yet. This fills up as you weigh spools or log prints.</p></div>`;
    return x + hbars([...u90.byProfile.entries()].sort((a, b) => (money ? b[1].money - a[1].money : b[1].g - a[1].g)).slice(0, 8).map(([pid, v]) => {
      const p = DB.profiles.get(pid);
      return { label: p ? `${p.manufacturer} ${p.material} ${p.color_name}` : 'Deleted profile', value: money ? v.money : v.g, swatch: swatch(p), tip: `${profFull(p)}|${fmtG(v.g)}|${v.money ? fmtMoney(v.money) + ' · ' : ''}last 90 days`, act: p ? 'open-profile' : '', uid: pid };
    }), money ? fmtMoney : fmtG) + `</div>`;
  };
  panel.attention = () => {
    const below = [];
    DB.profiles.forEach(p => {
      const min = num(p.min_stock_g); if (!min) return;
      const have = active.filter(s => s.profile === p.uid).reduce((t, s) => t + netOf(s), 0);
      if (have < min) below.push({ p, have, min });
    });
    const damp = active.filter(s => s.status === 'Open' && s.opened && !isDryBox(s.location) && daysSince(s.opened) > 30 && (!s.dried || s.dried < s.opened || daysSince(s.dried) > 30))
      .sort((a, b) => (a.opened || '').localeCompare(b.opened || ''));
    const row = (s, right, buy) => `<div class="a-row" data-act="open-spool" data-uid="${esc(s.uid)}">${swatch(profileOf(s))}<span class="a-main">${esc(profFull(profileOf(s)))} <span class="idchip">${esc(s.stock_id)}</span></span><span class="muted small nowrap">${right}</span>${buy ? reorderBtn(profileOf(s)) : ''}</div>`;
    return `<div class="panel"><h3><span>Needs attention</span></h3><div class="att">
      <h4><span class="ms" style="color:var(--bad)">battery_1_bar</span>Low (${low.length})</h4>
      ${low.length ? low.slice(0, 6).map(s => row(s, netOf(s) + ' g', true)).join('') + (low.length > 6 ? `<div class="a-row" data-act="show-low"><span class="a-main muted">Show all ${low.length} in Stock</span></div>` : '') : '<span class="hint">None.</span>'}
      <h4><span class="ms" style="color:var(--warn)">shopping_cart</span>Below “keep in stock” (${below.length})</h4>
      ${below.length ? below.map(x => `<div class="a-row" data-act="open-profile" data-uid="${esc(x.p.uid)}">${swatch(x.p)}<span class="a-main">${esc(profFull(x.p))}</span><span class="muted small nowrap">${fmtG(x.have)} of ${fmtG(x.min)}</span>${reorderBtn(x.p)}</div>`).join('') : `<span class="hint">None. Set “Keep in stock” on a profile to get reminders here.</span>`}
      <h4><span class="ms" style="color:var(--info)">humidity_mid</span>Open over 30 days without drying (${damp.length})</h4>
      ${damp.length ? damp.slice(0, 6).map(s => row(s, 'opened ' + ago(s.opened))).join('') : '<span class="hint">None (only spools with an “Opened” date are checked).</span>'}
    </div></div>`;
  };
  panel.recent = () => {
    let x = `<div class="panel"><h3><span>Recent changes</span></h3>`;
    if (!usage.entries) return x + `<p class="hint">${usage.error ? 'Needs a connection to the sheet.' : 'Loading…'}</p></div>`;
    const list = usage.entries.filter(e => ['spools', 'profiles'].includes(e.table) && e.action !== 'Migration').slice(0, 8);
    if (!list.length) return x + `<p class="hint">No changes yet.</p></div>`;
    return x + `<div class="att">${list.map(e => {
      const s = e.table === 'spools' ? DB.spools.get(e.uid) : null, p = s ? profileOf(s) : DB.profiles.get(e.uid);
      const what = historyText(e);
      return `<div class="a-row" ${s ? `data-act="open-spool" data-uid="${esc(s.uid)}"` : p ? `data-act="open-profile" data-uid="${esc(p.uid)}"` : ''}>${swatch(p)}<span class="a-main"><b>${esc(e.action)}</b> ${esc(e.label || '')}${what ? ` <span class="muted small">${esc(what)}</span>` : ''}</span><span class="muted small">${esc(agoTime(Date.parse(e.time)))}</span></div>`;
    }).join('')}</div></div>`;
  };
  panel.runway = () => {
    let x = `<div class="panel"><h3><span>How long stock lasts</span><span class="hint">at your last 90 days’ pace</span></h3>`;
    if (!ev) return x + `<p class="hint">${usage.error ? 'Needs a connection to the sheet.' : 'Loading…'}</p></div>`;
    const u90 = usedIn(ev, now - 90 * day, now + day), byMat = new Map(), stockMat = new Map();
    u90.byProfile.forEach((v, pid) => { const m = (DB.profiles.get(pid) || {}).material || 'Unknown'; byMat.set(m, (byMat.get(m) || 0) + v.g); });
    active.forEach(s => { const m = (profileOf(s) || {}).material || 'Unknown'; stockMat.set(m, (stockMat.get(m) || 0) + netOf(s)); });
    const rows = [...byMat.entries()].map(([m, g]) => { const perMonth = g / 90 * 30.4, months = (stockMat.get(m) || 0) / perMonth; return { label: m, value: Math.min(months, 24), months, sub: `${fmtG(perMonth)}/mo`, tip: `${m}|${months > 24 ? 'over 2 years' : '≈ ' + months.toFixed(1) + ' months'}|${fmtG(stockMat.get(m) || 0)} in stock, ${fmtG(perMonth)} used a month` }; })
      .sort((a, b) => a.months - b.months);
    if (!rows.length) return x + `<p class="hint">Shows up once you have used some filament.</p></div>`;
    return x + hbars(rows, v => v >= 24 ? '24+ mo' : v < 1 ? Math.round(v * 30.4) + ' days' : v.toFixed(1) + ' mo') + `<p class="hint" style="margin-bottom:0">Months left (mo) at what you used per month. Only materials you used in the last 90 days.</p></div>`;
  };
  panel.favorites = () => {
    const favs = [...DB.profiles.values()].filter(p => p.favorite === 'yes');
    let x = `<div class="panel"><h3><span>Favorites</span></h3>`;
    if (!favs.length) return x + `<p class="hint">Star a profile and it shows up here.</p></div>`;
    return x + `<div class="att">${favs.map(p => { const mine = active.filter(s => s.profile === p.uid), g = mine.reduce((t, s) => t + netOf(s), 0);
      return `<div class="a-row" data-act="open-profile" data-uid="${esc(p.uid)}">${swatch(p)}<span class="a-main">${esc(profFull(p))}</span><span class="muted small">${mine.length ? `${mine.length} spool${mine.length === 1 ? '' : 's'} · ${fmtG(g)}` : 'none in stock'}</span></div>`; }).join('')}</div></div>`;
  };
  panel.material = () => `<div class="panel"><h3><span>Stock by material</span></h3>${hbars(groupStock(s => (profileOf(s) || {}).material), fmtG)}</div>`;
  panel.brand = () => `<div class="panel"><h3><span>Stock by brand</span></h3>${hbars(groupStock(s => (profileOf(s) || {}).manufacturer), fmtG)}</div>`;
  panel.location = () => DB.locations.size ? `<div class="panel"><h3><span>Stock by location</span></h3>${hbars(groupStock(s => locName(s.location) || 'No location'), fmtG)}</div>` : '';

  // Tapping a panel's title folds it to that one line (remembered on this device).
  const panels = d.panels.filter(id => id !== 'search' && panel[id]).map(id => panel[id]()
    .replace('<div class="panel"><h3><span>', `<div class="panel dpanel ${conf.dashFold[id] ? 'folded' : ''}" data-pid="${id}"><h3 data-act="dash-fold" data-id="${id}" tabindex="0" role="button" aria-expanded="${!conf.dashFold[id]}"><span><span class="ms fold-ic">expand_more</span>`)).join('');
  if (panels) h += `<div class="stats-grid"><div class="dcol">${panels}</div><div class="dcol"></div></div>`;
  if (!d.tiles.length && !d.panels.length) h += `<div class="empty">Everything is hidden. Use “Customize” to choose what to show.</div>`;
  return h;
}
// Two columns on wide screens: panels go in your order, each into the shorter column (no gaps).
// One column, in your order, on narrow screens.
function balanceDash() {
  const g = $('.stats-grid'); if (!g) return;
  const [a, b] = g.querySelectorAll('.dcol'), panels = [...g.querySelectorAll('.dcol > .panel')];
  panels.forEach((p, i) => { if (!p.dataset.i) p.dataset.i = i; });
  panels.sort((x, y) => x.dataset.i - y.dataset.i);
  if (matchMedia('(max-width: 899px)').matches) return panels.forEach(p => a.append(p));
  const h = [0, 0];
  panels.forEach(p => { a.append(p); });
  panels.forEach(p => { const c = h[0] <= h[1] ? 0 : 1; (c ? b : a).append(p); h[c] += p.offsetHeight; });
}
// The spools behind one bar of "Used per month" or "Spent per month".
function monthDetail(kind, from, to) {
  const title = new Date(from).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const row = (s, p, label, right) => `<div class="a-row" ${s ? `data-act="open-spool" data-uid="${esc(s.uid)}"` : ''}>${swatch(p)}<span class="a-main">${esc(profFull(p))} <span class="idchip">${esc(s ? s.stock_id : label || '?')}</span>${!s ? ' <span class="muted small">deleted</span>' : s.status === 'Used up' ? ' <span class="muted small">used up</span>' : ''}</span><span class="small nowrap">${right}</span></div>`;
  let h;
  if (kind === 'used') {
    const u = usedIn(usageEvents(), from, to), list = [...u.bySpool.entries()].sort((a, b) => b[1].g - a[1].g);
    h = `<h3>Used in ${esc(title)}</h3><p class="hint" style="margin:0 0 6px">${fmtG(u.g)}${u.money ? ' · ' + esc(fmtMoney(u.money)) : ''} from ${list.length} spool${list.length === 1 ? '' : 's'}</p>
      <div class="att">${list.map(([uid, x]) => row(DB.spools.get(uid), DB.profiles.get(x.profile), x.label, `<b>${fmtG(x.g)}</b>${x.priced ? ` <span class="muted">· ${esc(fmtMoney(x.money))}</span>` : ''}`)).join('') || '<p class="hint">Nothing used.</p>'}</div>`;
  } else {
    const b = boughtIn(from, to), list = boughtList(from, to).sort((x, y) => y.purchased.localeCompare(x.purchased));
    h = `<h3>Bought in ${esc(title)}</h3><p class="hint" style="margin:0 0 6px">${esc(fmtMoney(b.money))} for ${b.n} spool${b.n === 1 ? '' : 's'}${b.unpriced ? `, ${b.unpriced} without a price` : ''}</p>
      <div class="att">${list.map(s => row(s, profileOf(s), '', `<span class="muted">${esc(fmtDate(s.purchased))} ·</span> <b>${priceOf(s) === null ? 'no price' : esc(money(priceOf(s)))}</b>`)).join('') || '<p class="hint">Nothing bought.</p>'}</div>`;
  }
  openModal(h + `<div class="modal-actions"><button class="btn primary" data-act="close-modal">Close</button></div>`);
}
function renderCustomize() {
  const d = dashConf();
  const section = (title, all, kind) => {
    const shown = d[kind], order = [...shown, ...all.map(x => x[0]).filter(id => !shown.includes(id))];
    return `<h4 class="label" style="margin:16px 0 4px">${title}</h4>` + order.map(id => {
      const on = shown.includes(id), i = shown.indexOf(id), movable = on && id !== 'search';
      return `<div class="cust-row ${on ? '' : 'off'}"><label><input type="checkbox" data-act="cust-toggle" data-kind="${kind}" data-id="${id}" ${on ? 'checked' : ''}> ${esc(all.find(x => x[0] === id)[1])}${id === 'search' ? ' <span class="hint">(always at the top)</span>' : ''}</label>
        ${movable ? `<button class="icon-btn" data-act="cust-move" data-kind="${kind}" data-id="${id}" data-dir="-1" title="Move up" ${i > (kind === 'panels' && shown[0] === 'search' ? 1 : 0) ? '' : 'disabled'}><span class="ms">arrow_upward</span></button><button class="icon-btn" data-act="cust-move" data-kind="${kind}" data-id="${id}" data-dir="1" title="Move down" ${i < shown.length - 1 ? '' : 'disabled'}><span class="ms">arrow_downward</span></button>` : ''}</div>`;
    }).join('');
  };
  return `<h3>Customize dashboard</h3><p class="hint" style="margin:0">Saved on this device, so your phone can show less than your PC.</p>
    ${section('Numbers at the top', TILES, 'tiles')}${section('Panels', PANELS, 'panels')}
    <div class="modal-actions"><button class="btn" data-act="cust-reset">Reset to default</button><button class="btn primary" data-act="close-modal">Done</button></div>`;
}
function customize(act, kind, id, dir) {
  const d = dashConf();
  if (act === 'toggle') { const all = (kind === 'tiles' ? TILES : PANELS).map(x => x[0]); d[kind] = d[kind].includes(id) ? d[kind].filter(x => x !== id) : all.filter(x => d[kind].includes(x) || x === id); if (kind === 'panels' && d.panels.includes('search')) d.panels = ['search', ...d.panels.filter(x => x !== 'search')]; }
  if (act === 'move') { const l = d[kind], i = l.indexOf(id), j = i + dir; if (j >= 0 && j < l.length) [l[i], l[j]] = [l[j], l[i]]; }
  if (act === 'reset') { saveDash(null); conf.dash = null; }
  else saveDash(d);
  $('#modal-box').innerHTML = renderCustomize();
  render();
}
// One tooltip for every chart mark; text is set with textContent (names come from the sheet).
function showTip(el) {
  const tip = $('#tip'), parts = (el.dataset.tip || '').split('|');
  if (!parts[0]) return;
  tip.textContent = '';
  const b = document.createElement('b'); b.textContent = parts[1] || ''; tip.appendChild(b);
  const l = document.createElement('div'); l.textContent = parts[0]; tip.appendChild(l);
  parts.slice(2).filter(Boolean).forEach(t => { const x = document.createElement('div'); x.className = 'muted'; x.textContent = t; tip.appendChild(x); });
  const r = el.getBoundingClientRect();
  tip.classList.add('show');
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2)) + 'px';
  tip.style.top = (r.top - th - 8 < 8 ? r.bottom + 8 : r.top - th - 8) + 'px';
}
const hideTip = () => $('#tip').classList.remove('show');
document.addEventListener('pointerover', e => { const el = e.target.closest('[data-tip]'); if (el) showTip(el); else hideTip(); });
document.addEventListener('focusin', e => { const el = e.target.closest('[data-tip]'); if (el) showTip(el); else hideTip(); });
document.addEventListener('focusout', hideTip);
addEventListener('scroll', hideTip, { passive: true });

