'use strict';
// ---------------- settings page ----------------
function renderSettings() {
  const locs = [...DB.locations.values()].sort((a, b) => (num(a.sort) ?? 999) - (num(b.sort) ?? 999) || a.name.localeCompare(b.name));
  const usedLoc = new Map(); DB.spools.forEach(s => s.location && usedLoc.set(s.location, (usedLoc.get(s.location) || 0) + 1));
  const sf = (k, label, unit, hint) => `<div class="field"><label for="st-${k}">${label}${unit ? ` (${unit})` : ''}</label><input id="st-${k}" type="text" inputmode="decimal" autocomplete="off" value="${esc(S(k))}" data-setting="${k}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  return `<div class="page-head"><h2>Settings</h2></div><div class="settings">
  <div class="panel"><h3><span class="ms">cloud</span>Account</h3>
    <div class="switch-row"><div><b>${esc((Hub.user() || {}).email || 'Signed in')}</b><div class="hint">Signed in with Google through RH3D Tools. The Apps Script checks this account on every request.</div></div><button class="btn sm" data-act="sign-out"><span class="ms">login</span>Sign out</button></div>
    <div class="switch-row"><div><b>All tools</b><div class="hint">Back to the RH3D Tools home page.</div></div><a class="btn sm" href="${esc(Hub.root)}"><span class="ms">grid_view</span>Open</a></div>
  </div>
  <div class="panel"><h3><span class="ms">save</span>Saving</h3>
    <div class="switch-row"><div><b>Auto-save</b><div class="hint">Each change is sent right away. Off: changes wait until you press Sync now.</div></div><input type="checkbox" data-act="autosave" ${conf.autosave ? 'checked' : ''}></div>
    <div class="switch-row"><div><b>${outbox.length} change${outbox.length === 1 ? '' : 's'} waiting</b><div class="hint">Waiting changes are kept on this device until the sheet confirms them.</div></div><button class="btn sm" data-act="sync-now" ${outbox.length ? '' : 'disabled'}><span class="ms">cloud_upload</span>Sync now</button></div>
    <div class="switch-row"><div><b>Reload from the sheet</b><div class="hint">Gets changes made on other devices.</div></div><button class="btn sm" data-act="reload"><span class="ms">refresh</span>Reload</button></div>
    ${outbox.length ? `<div class="switch-row"><div><b>Discard waiting changes</b><div class="hint">Only if a change can't be saved at all.</div></div><button class="btn sm danger" data-act="discard-outbox">Discard</button></div>` : ''}
  </div>
  <div class="panel"><h3><span class="ms">palette</span>Look</h3>
    <div class="form-grid">
      <div class="field"><label>Theme (all devices)</label><select data-setting-select="theme">${[['dark', 'Dark'], ['light', 'Light'], ['system', 'Follow device']].map(([v, l]) => `<option value="${v}" ${S('theme') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Stock layout (this device)</label><select data-change="layout">${[['auto', 'Auto (cards on phone)'], ['table', 'Table'], ['cards', 'Cards']].map(([v, l]) => `<option value="${v}" ${conf.layout === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>Detail (this device)</label><select data-change="density">${[['compact', 'Compact'], ['detailed', 'Detailed']].map(([v, l]) => `<option value="${v}" ${conf.density === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="st-currency">Currency</label><input id="st-currency" value="${esc(S('currency'))}" data-setting="currency"></div>
    </div>
  </div>
  <div class="panel"><h3><span class="ms">battery_3_bar</span>Stock levels</h3>
    <div class="form-grid">
      ${sf('low_pct', 'Red under', '%')}${sf('low_g', '…or under', 'g')}
      ${sf('mid_pct', 'Amber under', '%', 'Green above this.')}${sf('dry_days', '“Dry” marker lasts', 'days')}
      ${sf('print_margin_pct', 'Can-I-print margin', '%')}${sf('id_digits', 'Stock ID digits', '', '2 → .01, 3 → .001')}
    </div>
  </div>
  <div class="panel"><h3><span class="ms">location_on</span>Locations</h3>
    ${locs.map((l, i) => `<div class="loc-row"><input id="ln-${esc(l.uid)}" value="${esc(l.name)}" data-loc-name="${esc(l.uid)}" aria-label="Location name"><select id="lk-${esc(l.uid)}" data-loc-kind="${esc(l.uid)}" aria-label="Type">${locKindOptions(l.kind)}</select><div class="row-inline">
      <button class="icon-btn" data-act="loc-up" data-uid="${esc(l.uid)}" ${i ? '' : 'disabled'} title="Move up"><span class="ms">arrow_upward</span></button>
      <button class="icon-btn" data-act="loc-del" data-uid="${esc(l.uid)}" title="Delete${usedLoc.get(l.uid) ? ' (' + usedLoc.get(l.uid) + ' spools)' : ''}"><span class="ms">delete</span></button></div></div>`).join('') || '<p class="hint">No locations yet.</p>'}
    <p class="hint">Type “Dry box”: spools kept there count as dry, so they never show up as “open without drying”.</p>
    <div class="loc-row"><input id="new-loc" placeholder="New location, e.g. Dry box 1"><select id="new-loc-kind" aria-label="Type">${locKindOptions('')}</select><button class="btn sm" data-act="loc-add"><span class="ms">add</span>Add</button></div>
  </div>
  <div class="panel"><h3><span class="ms">label</span>Labels</h3>
    <div class="form-grid">
      ${sf('label_w_mm', 'Width', 'mm')}${sf('label_h_mm', 'Height', 'mm')}
      ${sf('label_dpi', 'Printer resolution', 'dpi')}
      <div class="field"><label>Layout</label><select data-setting-select="label_layout"><option value="text" ${S('label_layout') === 'text' ? 'selected' : ''}>Text</option><option value="text_qr" ${S('label_layout') === 'text_qr' ? 'selected' : ''}>Text + QR code</option></select></div>
      <div class="field full"><label for="st-app_url">App link for QR codes</label><input id="st-app_url" value="${esc(S('app_url'))}" placeholder="${esc(APP_URL)}" data-setting="app_url"><span class="hint">${/^https:\/\/script\.google\.com\//.test(S('app_url')) ? '<span style="color:var(--warn)">This is the old Apps Script link. Labels printed with it still work (the script forwards them here), but clear this field so new labels point straight to this page.</span>' : 'Leave empty to use this page. Scanning a label opens that spool.'}</span></div>
    </div>
    <p class="hint" id="label-size"></p>
    <div class="label-preview"><canvas id="label-preview"></canvas></div>
  </div>
  <div class="panel"><h3><span class="ms">info</span>About</h3>
    <p class="small muted">Filament Manager ${APP_VERSION} · RH3D Tools · ${DB.profiles.size} profiles · ${DB.spools.size} spools · ${DB.spoolTypes.size} spool types</p>
    <button class="btn sm" data-act="export-csv"><span class="ms">download</span>Export stock as CSV</button>
  </div>
  </div>`;
}

