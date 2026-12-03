'use strict';
// ======================================================================
// Events (one delegated listener; no inline handlers)
// ======================================================================
document.addEventListener('click', e => {
  const link = e.target.closest('a[href]');
  if (link && link.getAttribute('href') !== '#' && !link.dataset.act) return;   // shop links open on their own, not the row under them
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act, id = el.dataset.uid;
  const s = id ? DB.spools.get(id) : null;
  if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
  if (el.closest('#modal') && (act === 'open-spool' || act === 'open-profile')) closeModal();
  if (['fav', 'quick-weigh', 'quick-use', 'dry'].includes(act)) e.stopPropagation();
  switch (act) {
    case 'nav': if (ui.view === el.dataset.view && !ui.drawer) { window.scrollTo({ top: 0, behavior: 'smooth' }); break; } ui.view = el.dataset.view; closeDrawer(); render(); window.scrollTo(0, 0); break;
    case 'theme': setSetting('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); break;
    case 'sync-click': if (outbox.length) { const c = outbox.find(o => o.conflict); c ? showConflict(c) : sync(true); } else { refresh(); toast('Reloaded from the sheet'); } break;
    case 'sign-out': if (!outbox.length || confirm(`${outbox.length} change(s) are not saved yet. They stay on this device and are sent after you sign in again. Sign out?`)) Hub.signOut(); break;
    case 'filter': ui.filters[el.dataset.f] = !ui.filters[el.dataset.f]; if (el.dataset.f === 'used' && ui.filters.used) ui.filters.sealed = false; render(); break;
    case 'layout': saveConf('layout', el.dataset.v); render(); break;
    case 'density': saveConf('density', el.dataset.v); render(); break;
    case 'collapse-all': {
      const shut = el.dataset.v === 'collapse';
      groupKeys(el.dataset.scope).forEach(k => { if (shut) conf.collapsed[k] = true; else delete conf.collapsed[k]; });
      saveConf('collapsed', conf.collapsed); renderList(); break;
    }
    case 'toggle-group': { const k = el.dataset.k; conf.collapsed[k] = !conf.collapsed[k]; saveConf('collapsed', conf.collapsed); el.closest('.group').classList.toggle('collapsed'); break; }
    case 'open-spool': openDrawer('spool', id); break;
    case 'quick-weigh': openDrawer('spool', id, { focus: 'q-gross' }); break;
    case 'quick-use': openDrawer('spool', id, { focus: 'q-use' }); break;
    case 'do-weigh': weigh(s, $('#q-gross').value); break;
    case 'do-use': useGrams(s, $('#q-use').value); break;
    case 'dry': spoolOp(s, { dried: today() }, 'Dry', `${s.stock_id} marked as dried today`); break;
    case 'open-today': spoolOp(s, { status: 'Open', opened: today() }, 'Open', `${s.stock_id} opened today`); break;
    case 'archive': spoolOp(s, { status: 'Used up', used_up: today() }, 'Used up', `${s.stock_id} moved to Used up`); break;
    case 'restore': spoolOp(s, { status: 'Open', used_up: '' }, 'Restore', `${s.stock_id} is back in stock`); break;
    case 'add-another': openDrawer('add', null, { profile: s.profile, spool_type: s.spool_type, location: s.location, nominal_g: s.nominal_g, status: 'Sealed' }); break;
    case 'save-spool': saveSpoolDetails(s); break;
    case 'delete-spool':
      if (confirm(`Delete ${s.stock_id || 'this spool'} completely? Its history stays in the Log tab.\n\nTip: “Used up” keeps it in your history instead.`)) {
        const before = clone(s);
        queue({ type: 'delete', table: 'spools', uid: s.uid, action: 'Delete', label: s.stock_id });
        closeDrawer();
        toast(`Deleted ${s.stock_id}`, '', () => { delete before.updated; queue({ type: 'upsert', table: 'spools', row: before, action: 'Undo delete', label: before.stock_id }); });
      }
      break;
    case 'label': showLabel(s); break;
    case 'add-spool': openDrawer('add', null, { profile: el.dataset.profile || '' }); break;
    case 'do-add': doAdd(); break;
    case 'new-profile': {   // from Add spool: start with the manufacturer and material already chosen there
      const a = ui.drawer && ui.drawer.kind === 'add' ? ui.drawer.extra : null;
      openDrawer('profile', null, { returnToAdd: !!a, copy: a ? { manufacturer: a.mfg || '', material: a.mat || '' } : null }); break;
    }
    case 'copy-profile': { const p = Object.assign({}, DB.profiles.get(id)); delete p.uid; delete p.updated; delete p.created; p.favorite = ''; p.color_name += ' (copy)'; openDrawer('profile', null, { copy: p }); break; }
    case 'open-profile': openDrawer('profile', id); break;
    case 'save-profile': saveProfile(id); break;
    case 'fav': toggleFav(id); break;
    case 'clear-hex': ['p-hex2', 'p-hex3'].forEach(i => { $('#' + i).dataset.optional = 'unset'; $('#' + i).value = '#888888'; }); toast('Extra colors cleared'); break;
    case 'delete-profile': {
      const n = [...DB.spools.values()].filter(x => x.profile === id).length;
      if (n) return toast(`${n} spool${n > 1 ? 's use' : ' uses'} this profile (including used-up ones). Delete or change them first.`, 'error');
      if (confirm('Delete this profile?')) { queue({ type: 'delete', table: 'profiles', uid: id, action: 'Delete', label: DB.profiles.get(id).color_name }); closeDrawer(); }
      break;
    }
    case 'new-type': openDrawer('type', null); break;
    case 'open-type': openDrawer('type', id); break;
    case 'save-type': {
      const name = $('#t-name').value.trim(); if (!name) return toast('Give the spool type a name.', 'error');
      if (!checkNums(['t-tare'])) return;
      if ([...DB.spoolTypes.values()].some(t => t.uid !== id && t.name === name)) return toast('A spool type with this name already exists.', 'error');
      queue({ type: 'upsert', table: 'spoolTypes', row: { uid: id || uid(), name, tare_g: $('#t-tare').value, note: $('#t-note').value }, label: name });
      closeDrawer(); break;
    }
    case 'delete-type': {
      const n = [...DB.spools.values()].filter(x => x.spool_type === id).length;
      if (n) return toast(`${n} spool${n > 1 ? 's use' : ' uses'} this spool type. Change them first.`, 'error');
      if (confirm('Delete this spool type?')) { queue({ type: 'delete', table: 'spoolTypes', uid: id, label: DB.spoolTypes.get(id).name }); closeDrawer(); }
      break;
    }
    case 'close-drawer': closeDrawer(); break;
    case 'close-modal': closeModal(); break;
    case 'conflict-mine': resolveConflict(el.dataset.id, true); break;
    case 'conflict-theirs': resolveConflict(el.dataset.id, false); break;
    case 'undo': if (toastUndo) { const u = toastUndo; toastUndo = null; $('#toast').className = ''; u(); } break;
    case 'sync-now': sync(true); break;
    case 'reload': refresh(); toast('Reloaded from the sheet'); break;
    case 'discard-outbox': if (confirm(`Throw away ${outbox.length} unsaved change(s)? They are lost for good.`)) { outbox = []; saveOutbox(); refresh(); } break;
    case 'loc-add': {
      const name = $('#new-loc').value.trim(); if (!name) return;
      const maxSort = Math.max(0, ...[...DB.locations.values()].map(l => num(l.sort) || 0));
      const kind = $('#new-loc-kind').value.trim();
      $('#new-loc').value = ''; $('#new-loc-kind').value = '';   // ready for the next one
      queue({ type: 'upsert', table: 'locations', row: { uid: uid(), name, kind, sort: maxSort + 1 }, label: name });
      break;
    }
    case 'loc-up': {
      const locs = [...DB.locations.values()].sort((a, b) => (num(a.sort) ?? 999) - (num(b.sort) ?? 999) || a.name.localeCompare(b.name));
      const i = locs.findIndex(l => l.uid === id); if (i < 1) break;
      [locs[i - 1], locs[i]] = [locs[i], locs[i - 1]];
      locs.forEach((l, n) => { if (num(l.sort) !== n + 1) { const r = Object.assign({}, l, { sort: n + 1 }); delete r.updated; delete r.created; queue({ type: 'upsert', table: 'locations', row: r, label: l.name, action: 'Reorder' }); } });
      break;
    }
    case 'loc-del': {
      const l = DB.locations.get(id); const users = [...DB.spools.values()].filter(x => x.location === id);
      if (!confirm(`Delete location “${l.name}”?${users.length ? `\n${users.length} spool(s) there will have no location.` : ''}`)) break;
      users.forEach(x => spoolOp(x, { location: '' }, 'Move'));
      queue({ type: 'delete', table: 'locations', uid: id, label: l.name });
      break;
    }
    case 'export-csv': exportCsv(); break;
    case 'stats-reload': loadUsage(true); toast('Refreshing usage…'); break;
    case 'show-low': ui.filters.low = true; ui.view = 'stock'; render(); window.scrollTo(0, 0); break;
    case 'month-detail': hideTip(); monthDetail(el.dataset.kind, Number(el.dataset.from), Number(el.dataset.to)); break;
    case 'dash-fold': { const f = conf.dashFold; if (f[el.dataset.id]) delete f[el.dataset.id]; else f[el.dataset.id] = true; saveConf('dashFold', f); hideTip(); render(); break; }
    case 'scan-label': openScanner(); break;
    case 'scan-photo': stopScan(); if ($('#scan-box')) $('#scan-box').hidden = true; scanMsg('Take a photo of the QR code on the label.'); break;   // the file picker opens by itself
    case 'usage-unit': saveConf('usageUnit', el.dataset.v); render(); break;
    case 'dash-customize': openModal(renderCustomize()); break;
    case 'cust-toggle': customize('toggle', el.dataset.kind, el.dataset.id); break;
    case 'cust-move': customize('move', el.dataset.kind, el.dataset.id, Number(el.dataset.dir)); break;
    case 'cust-reset': customize('reset'); break;
    case 'dash-to-stock':   // same search in the full Stock list, with nothing else filtering it
      ui.q = ui.dq || ''; ui.grams = ui.dg || ''; ui.location = '';
      Object.keys(ui.filters).forEach(k => ui.filters[k] = false);
      ui.view = 'stock'; render(); window.scrollTo(0, 0); break;
  }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'scan-file') { if (el.files && el.files[0]) scanPhoto(el.files[0]); return; }
  if (el.dataset.change) { // device settings and view controls
    const k = el.dataset.change;
    if (k === 'location') ui.location = el.value; else saveConf(k, el.value);
    render(); return;
  }
  if (el.dataset.settingSelect) { setSetting(el.dataset.settingSelect, el.value); return; }
  if (el.dataset.setting) {
    if (el.getAttribute('inputmode') === 'decimal' && !checkNums([el.id])) return;
    setSetting(el.dataset.setting, el.value.trim());
    if (ui.view === 'settings') drawLabelPreview();
    return;
  }
  if (el.dataset.locName || el.dataset.locKind) {
    const l = DB.locations.get(el.dataset.locName || el.dataset.locKind); if (!l) return;
    const r = Object.assign({}, l, el.dataset.locName ? { name: el.value.trim() || l.name } : { kind: el.value.trim() }); delete r.updated; delete r.created;
    queue({ type: 'upsert', table: 'locations', row: r, label: r.name }); return;
  }
  if (el.matches('[data-act="autosave"]')) { saveConf('autosave', el.checked); renderSync(); if (el.checked) sync(true); return; }
  if (el.matches('input[type="color"]') && el.dataset.optional === 'unset') { el.dataset.optional = ''; }
  const ac = el.dataset.actChange;
  if (ac === 'move') { const s = DB.spools.get(el.dataset.uid); const v = el.value === '-' ? '' : el.value; if (s && v !== s.location) spoolOp(s, { location: v }, 'Move', `${s.stock_id} moved to ${locName(v) || 'no location'}`); }
  if (ac === 'add-profile' || ac === 'add-refresh' || ac === 'add-filter') {
    const v = id => ($('#' + id) || {}).value;
    ui.drawer.extra = { mfg: v('a-mfg'), mat: v('a-mat'), profile: v('a-profile'), status: v('a-status'), qty: v('a-qty'), location: v('a-location'), purchased: v('a-purchased'), note: v('a-note'), gross_g: v('a-gross'),
      spool_type: v('a-type'), nominal_g: v('a-nominal'), price_paid: v('a-price'), shownProfile: ui.drawer.extra.shownProfile };
    const q = ac === 'add-profile' && DB.profiles.get(ui.drawer.extra.profile);   // a color picked first fills in its maker and material
    if (q) Object.assign(ui.drawer.extra, { mfg: q.manufacturer, mat: q.material });
    refreshDrawer(true);
  }
});
let inputTimer = null;
document.addEventListener('input', e => {
  const k = e.target.dataset.input; if (!k) return;
  if (k === 'add-preview') return updateAddPreview();
  ui[k] = e.target.value;
  clearTimeout(inputTimer); inputTimer = setTimeout(renderList, 120);
});
document.addEventListener('keydown', e => {
  if (e.target.dataset && e.target.dataset.combo && comboKey(e)) return;
  if (e.key === 'Escape') { if ($('#modal').classList.contains('open')) closeModal(); else if (ui.drawer) closeDrawer(); }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-act="dash-fold"]')) { e.preventDefault(); e.target.click(); }
  if (e.key === '/' && !e.target.matches('input, textarea, select') && ['stock', 'dash'].includes(ui.view)) { const q = $(ui.view === 'dash' ? '#dq' : '#q'); if (q) { e.preventDefault(); q.focus(); } }
  if (e.key === 'Enter' && e.target.id === 'q-gross') { const s = ui.drawer && DB.spools.get(ui.drawer.id); if (s) weigh(s, e.target.value); }
  if (e.key === 'Enter' && e.target.id === 'q-use') { const s = ui.drawer && DB.spools.get(ui.drawer.id); if (s) useGrams(s, e.target.value); }
});
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && !outbox.some(o => o.conflict)) closeModal(); });
addEventListener('scroll', () => { const tb = $('.toolbar'); if (tb) tb.classList.toggle('scrolled', scrollY > 4); }, { passive: true });
let wasNarrow = innerWidth < 760;
addEventListener('resize', () => {
  measureToolbar();
  const narrow = innerWidth < 760;
  if (narrow !== wasNarrow) { wasNarrow = narrow; clearTimeout(inputTimer); inputTimer = setTimeout(render, 150); }
  else if (ui.view === 'dash') balanceDash();
});
addEventListener('online', () => { if (outbox.length) sync(true); else if (ui.connError) refresh(true); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !DB.loaded) return;
  if (outbox.length) sync(true); else if (Date.now() - ui.lastLoad > 30000) refresh(true);
});
addEventListener('beforeunload', e => { if (outbox.length) { e.preventDefault(); e.returnValue = ''; } });
