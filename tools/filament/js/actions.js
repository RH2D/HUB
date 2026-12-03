'use strict';
// ======================================================================
// Actions
// ======================================================================
function spoolOp(s, changes, action, undoLabel) {
  const before = clone(s);
  const row = Object.assign({}, s, changes);
  delete row.updated; delete row.created;
  queue({ type: 'upsert', table: 'spools', row, action, label: s.stock_id });
  if (undoLabel) toast(undoLabel, '', () => {
    const now = DB.spools.get(s.uid); if (!now) return;
    const back = Object.assign({}, before); delete back.updated; delete back.created;
    queue({ type: 'upsert', table: 'spools', row: back, action: 'Undo', label: s.stock_id });
  });
}
function weigh(s, gross) {
  const g = num(gross);
  if (g === null || g < 0) return toast('Enter the scale reading in grams.', 'error');
  const before = netOf(s);
  const changes = { gross_g: g };
  if ($('#q-gross')) $('#q-gross').value = '';
  spoolOp(s, changes, 'Weigh', `${s.stock_id}: ${before} g → ${Math.max(0, g - tareOf(s))} g net`);
}
function useGrams(s, grams) {
  const g = num(grams);
  if (!g || g <= 0) return toast('Enter how many grams were used.', 'error');
  const gross = num(s.gross_g) ?? (nominalOf(s) + tareOf(s));
  const changes = { gross_g: Math.max(0, gross - g) };
  if ($('#q-use')) $('#q-use').value = '';
  if (s.status === 'Sealed') { changes.status = 'Open'; if (!s.opened) changes.opened = today(); }
  spoolOp(s, changes, 'Use', `${s.stock_id}: used ${g} g, ${Math.max(0, netOf(Object.assign({}, s, changes)))} g left`);
}
function saveSpoolDetails(s) {
  if (!checkNums(['e-gross_g', 'e-nominal_g', 'e-price_paid'])) return;
  const v = id => $('#e-' + id).value.trim();
  const changes = { stock_id: v('stock_id'), status: v('status'), spool_type: v('spool_type'), location: v('location'), gross_g: v('gross_g'), nominal_g: v('nominal_g'), purchased: v('purchased'), opened: v('opened'), dried: v('dried'), price_paid: v('price_paid'), note: $('#e-note').value };
  if (changes.status === 'Used up' && s.status !== 'Used up') changes.used_up = today();
  if (changes.status !== 'Used up') changes.used_up = '';
  if (changes.stock_id && [...DB.spools.values()].some(o => o.uid !== s.uid && o.stock_id === changes.stock_id)) return toast(`Stock ID ${changes.stock_id} is already used.`, 'error');
  spoolOp(s, changes, 'Edit', 'Saved');
}
function doAdd() {
  const p = DB.profiles.get($('#a-profile').value);
  if (!p) return toast('Choose a filament profile.', 'error');
  if (!p.master_id) return toast('Set a Master ID (Zkratka) on the profile first.', 'error');
  if (!checkNums(['a-qty', 'a-nominal', 'a-gross', 'a-price'])) return;
  const qty = Math.max(1, Math.min(20, parseInt($('#a-qty').value) || 1));
  const status = $('#a-status').value;
  const gross = $('#a-gross').value.trim();
  if (status === 'Open' && gross === '') return toast('An open spool needs its gross weight.', 'error');
  const ids = nextStockIds(p.master_id, qty);
  ids.forEach(id => queue({ type: 'upsert', table: 'spools', action: 'Add', label: id, row: {
    uid: uid(), stock_id: id, profile: p.uid, spool_type: $('#a-type').value, status, gross_g: gross, nominal_g: $('#a-nominal').value || p.nominal_g || 1000,
    location: $('#a-location').value, purchased: $('#a-purchased').value, opened: status === 'Open' ? today() : '', dried: '', price_paid: $('#a-price').value, note: $('#a-note').value, used_up: '' } }));
  closeDrawer();
  toast(`Added ${ids.join(', ')}`);
}
function saveProfile(id) {
  if (!checkNums(['p-nozzle_c', 'p-bed_c', 'p-chamber_c', 'p-softening_c', 'p-nominal_g', 'p-price', 'p-min_stock_g'])) return;
  const old = id ? DB.profiles.get(id) : null;
  const g = k => ($('#p-' + k) || {}).value;
  const row = { uid: id || uid() };
  ['manufacturer', 'material', 'color_name', 'master_id', 'finish', 'tags', 'nozzle_c', 'bed_c', 'chamber_c', 'softening_c', 'nominal_g', 'default_spool_type', 'price', 'min_stock_g', 'product_url'].forEach(k => row[k] = String(g(k) ?? '').trim());
  row.note = g('note');
  row.hex = g('hex');
  row.hex2 = $('#p-hex2').dataset.optional === 'unset' ? '' : g('hex2');
  row.hex3 = $('#p-hex3').dataset.optional === 'unset' ? '' : g('hex3');
  row.tags = row.tags.split(',').map(t => t.trim()).filter(Boolean).join(', ');
  if (row.product_url) row.product_url = shopUrl(row.product_url) || row.product_url;
  row.favorite = old ? old.favorite : '';
  if (!row.manufacturer || !row.material || !row.color_name) return toast('Manufacturer, material and color name are needed.', 'error');
  const dupe = [...DB.profiles.values()].find(p => p.uid !== row.uid && p.manufacturer === row.manufacturer && p.material === row.material && p.color_name === row.color_name && p.finish === row.finish && p.tags === row.tags);
  if (dupe && !confirm('A profile with the same manufacturer, material, color, finish and tags already exists. Save anyway?')) return;
  queue({ type: 'upsert', table: 'profiles', row, action: old ? 'Edit' : 'Add', label: [row.manufacturer, row.material, row.color_name].join(' ') });
  // A new Master ID renames the stock IDs of this profile's spools (numbers kept when free).
  if (old && old.master_id && row.master_id && old.master_id !== row.master_id) {
    const mine = [...DB.spools.values()].filter(s => s.profile === row.uid && String(s.stock_id || '').startsWith(old.master_id + '.'));
    mine.forEach(s => {
      let nid = row.master_id + s.stock_id.slice(old.master_id.length);
      if ([...DB.spools.values()].some(o => o.uid !== s.uid && o.stock_id === nid)) nid = nextStockIds(row.master_id, 1, s.uid)[0];
      const r = Object.assign({}, s, { stock_id: nid }); delete r.updated; delete r.created;
      queue({ type: 'upsert', table: 'spools', row: r, action: 'Rename ID', label: nid });
    });
    if (mine.length) toast(`Renamed ${mine.length} stock ID${mine.length > 1 ? 's' : ''} to ${row.master_id}.…`);
  }
  if (ui.drawer && ui.drawer.extra && ui.drawer.extra.returnToAdd) openDrawer('add', null, { profile: row.uid });
  else closeDrawer();
}
function toggleFav(id) {
  const p = DB.profiles.get(id); if (!p) return;
  const row = Object.assign({}, p, { favorite: p.favorite === 'yes' ? '' : 'yes' }); delete row.updated; delete row.created;
  queue({ type: 'upsert', table: 'profiles', row, action: row.favorite ? 'Favorite' : 'Unfavorite', label: p.color_name });
}
function setSetting(key, value) {
  if (String(S(key)) === String(value) && DB.settings[key] !== undefined) return;
  queue({ type: 'upsert', table: 'settings', row: { key, value: String(value) }, action: 'Setting', label: key });
}

// ---------------- scan a label ----------------
// Reads the QR code on a label with the camera (or from a photo) and opens that spool, inside the app,
// so it works whatever the browser does with the link. The QR holds the app link with ?s=<spool id>;
// a bare spool id or a stock ID works too.
const scan = { stream: null, timer: null };
let jsQrLib = null, qrReader = null;
function loadJsQr() {
  if (jsQrLib) return jsQrLib;
  jsQrLib = new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/jsQR.js';   // jsQR 1.4.0, kept in this folder
    sc.onload = () => resolve(window.jsQR); sc.onerror = () => { jsQrLib = null; reject(new Error('Could not load the QR reader (no internet?).')); };
    document.head.appendChild(sc);
  });
  return jsQrLib;
}
// The phone's own QR reader when it has one (Chrome on Android), otherwise jsQR.
async function getQrReader() {
  if (qrReader) return qrReader;
  if ('BarcodeDetector' in window) {
    try {
      if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
        const bd = new BarcodeDetector({ formats: ['qr_code'] });
        return (qrReader = async src => { const r = await bd.detect(src); return r.length ? r[0].rawValue : null; });
      }
    } catch (e) { /* use jsQR */ }
  }
  const jsQR = await loadJsQr();
  const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
  return (qrReader = async (src, max = 800) => {
    const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return null;
    const k = Math.min(1, max / Math.max(w, h));
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const r = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: max > 800 ? 'attemptBoth' : 'dontInvert' });
    return r ? r.data : null;
  });
}
function spoolFromCode(text) {
  text = String(text || '').trim();
  const m = text.match(/[?&]s=([^&#\s]+)/);
  const id = m ? decodeURIComponent(m[1]) : text;
  return DB.spools.get(id) || [...DB.spools.values()].find(s => String(s.stock_id || '').toUpperCase() === text.toUpperCase()) || null;
}
function scanMsg(t, bad) { const m = $('#scan-msg'); if (m) { m.textContent = t; m.style.color = bad ? 'var(--bad)' : ''; } }
function scanFound(text) {
  const s = spoolFromCode(text);
  if (!s) { scanMsg(`This QR code is not one of your spools: ${text.slice(0, 80)}`, true); return false; }
  if (navigator.vibrate) navigator.vibrate(60);
  closeModal(); openDrawer('spool', s.uid);
  return true;
}
function stopScan() {
  clearTimeout(scan.timer); scan.timer = null;
  if (scan.stream) { scan.stream.getTracks().forEach(t => t.stop()); scan.stream = null; }
  const v = $('#scan-video'); if (v) v.srcObject = null;
}
async function openScanner() {
  stopScan();
  openModal(`<h3>Scan a label</h3>
    <div class="scan-box" id="scan-box"><video id="scan-video" playsinline muted></video><div class="scan-aim"></div></div>
    <p class="hint" id="scan-msg">Starting the camera…</p>
    <div class="modal-actions" style="justify-content:space-between">
      <label class="btn" data-act="scan-photo"><span class="ms">photo_camera</span>Use a photo<input type="file" id="scan-file" accept="image/*" capture="environment" hidden></label>
      <button class="btn" data-act="close-modal">Close</button></div>`);
  const noLive = why => { stopScan(); const b = $('#scan-box'); if (b) b.hidden = true; scanMsg(why + ' Tap “Use a photo” and take a picture of the QR code instead.'); };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return noLive('The live camera can’t be used here.');
  let read;
  try { read = await getQrReader(); } catch (e) { return scanMsg(e.message, true); }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
  catch (e) { return noLive(e.name === 'NotAllowedError' ? 'Camera access was not allowed.' : 'The camera could not start.'); }
  const v = $('#scan-video');
  if (!v || !$('#modal').classList.contains('open')) { stream.getTracks().forEach(t => t.stop()); return; }   // closed while starting
  scan.stream = stream; v.srcObject = stream;
  try { await v.play(); } catch (e) { /* autoplay of a muted video is allowed */ }
  scanMsg('Point the camera at the QR code on the label.');
  let last = '';
  const tick = async () => {
    if (scan.stream !== stream) return;
    let text = null; try { text = await read(v); } catch (e) { /* frame not ready yet */ }
    if (text && text !== last) { last = text; if (scanFound(text)) return; }
    if (scan.stream === stream) scan.timer = setTimeout(tick, 200);
  };
  tick();
}
async function scanPhoto(file) {
  scanMsg('Reading the photo…');
  let read;
  try { read = await getQrReader(); } catch (e) { return scanMsg(e.message, true); }
  const img = new Image(), url = URL.createObjectURL(file);
  try {
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    const text = await read(img, 1600);
    if (text) scanFound(text);
    else scanMsg('No QR code found in the photo. Try again a bit closer, with the code sharp and well lit.', true);
  } catch (e) { scanMsg('The photo could not be read.', true); }
  finally { URL.revokeObjectURL(url); const f = $('#scan-file'); if (f) f.value = ''; }
}

// ---------------- labels ----------------
let qrLib = null;
function loadQr() {
  if (qrLib) return qrLib;
  qrLib = new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/qrcode.js';   // qrcode-generator 1.4.4, kept in this folder
    sc.onload = () => resolve(window.qrcode); sc.onerror = () => { qrLib = null; reject(new Error('Could not load the QR code library (no internet?).')); };
    document.head.appendChild(sc);
  });
  return qrLib;
}
async function drawLabel(s, canvas) {
  const p = profileOf(s) || {};
  const W = Math.max(40, Math.round(SN('label_w_mm') / 25.4 * SN('label_dpi')));
  const H = Math.max(30, Math.round(SN('label_h_mm') / 25.4 * SN('label_dpi')));
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
  const id = s.stock_id || 'BEZ ID';
  const t = v => num(v) ? v + '°' : '-';
  const temps = `N: ${t(p.nozzle_c)}   B: ${t(p.bed_c)}   CH: ${t(p.chamber_c)}`;
  const title = `${p.manufacturer || ''} ${p.material || ''}`.trim();
  const colorTxt = p.color_name || '';
  const useQr = S('label_layout') === 'text_qr';
  const appUrl = S('app_url') || APP_URL;
  if (!useQr) {
    // The v2 label, scaled from its 240 × 160 design to any size.
    const sx = W / 240, sy = H / 160, f = Math.min(sx, sy);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${28 * f}px sans-serif`; ctx.fillText(id, W / 2, 24 * sy, W - 10 * sx);
    ctx.lineWidth = 2 * f; ctx.beginPath(); ctx.moveTo(10 * sx, 44 * sy); ctx.lineTo(W - 10 * sx, 44 * sy); ctx.stroke();
    ctx.font = `bold ${22 * f}px sans-serif`; ctx.fillText(title, W / 2, 70 * sy, W - 10 * sx);
    ctx.font = `${18 * f}px sans-serif`; ctx.fillText(colorTxt, W / 2, 100 * sy, W - 10 * sx);
    ctx.setLineDash([4 * f, 4 * f]); ctx.lineWidth = Math.max(1, f); ctx.beginPath(); ctx.moveTo(10 * sx, 124 * sy); ctx.lineTo(W - 10 * sx, 124 * sy); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = `bold ${18 * f}px sans-serif`; ctx.fillText(temps, W / 2, 144 * sy, W - 10 * sx);
    return canvas;
  }
  const qrcode = await loadQr();
  const url = appUrl + (appUrl.includes('?') ? '&' : '?') + 's=' + encodeURIComponent(s.uid);
  const qr = qrcode(0, 'L'); qr.addData(url); qr.make();
  const n = qr.getModuleCount(), pad = Math.round(H * 0.05);
  const cell = Math.max(1, Math.floor((H - 2 * pad) / n)), size = cell * n, qy = Math.round((H - size) / 2);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(pad + c * cell, qy + r * cell, cell, cell);
  const x0 = pad * 2 + size, tw = W - x0 - pad;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const line = (txt, frac, y, bold) => { ctx.font = `${bold ? 'bold ' : ''}${H * frac}px sans-serif`; ctx.fillText(txt, x0, y, tw); };
  line(id, 0.17, H * 0.15, true);
  ctx.lineWidth = Math.max(1, H * 0.012); ctx.beginPath(); ctx.moveTo(x0, H * 0.28); ctx.lineTo(W - pad, H * 0.28); ctx.stroke();
  line(title, 0.13, H * 0.42, true);
  line(colorTxt, 0.115, H * 0.60, false);
  line(temps.replace(/ {3}/g, ' '), 0.10, H * 0.82, true);
  return canvas;
}
async function showLabel(s) {
  try {
    const c = await drawLabel(s, document.createElement('canvas'));
    const url = c.toDataURL('image/png');
    const name = `Stitek_${String(s.stock_id || 'BEZ_ID').replace(/[^a-zA-Z0-9]/g, '_')}.png`;
    openModal(`<h3>Label ${esc(s.stock_id)}</h3><div class="label-preview"><img src="${url}" alt="Label" style="width:${Math.min(360, c.width * 1.5)}px"></div>
      <p class="hint">${c.width} × ${c.height} px · ${esc(S('label_w_mm'))} × ${esc(S('label_h_mm'))} mm at ${esc(S('label_dpi'))} dpi. If the download doesn't start, right-click or long-press the label to save it.</p>
      <div class="modal-actions"><button class="btn" data-act="close-modal">Close</button><a class="btn primary" href="${url}" download="${esc(name)}"><span class="ms">download</span>Download PNG</a></div>`);
  } catch (e) { toast(e.message, 'error'); }
}
async function drawLabelPreview() {
  const c = $('#label-preview'); if (!c) return;
  const s = [...DB.spools.values()].find(x => x.stock_id) || { stock_id: 'PM.ABS.RD-S.01', profile: '', uid: 'example' };
  try { await drawLabel(s, c); $('#label-size').textContent = `${c.width} × ${c.height} px`; } catch (e) { $('#label-size').textContent = e.message; }
}

// ---------------- modal / toast ----------------
function openModal(html) { stopScan(); $('#modal-box').innerHTML = html; $('#modal').classList.add('open'); }
function closeModal() { stopScan(); $('#modal').classList.remove('open'); }
let toastTimer = null, toastUndo = null;
function toast(msg, type, undo) {
  const t = $('#toast');
  toastUndo = undo || null;
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button data-act="undo">Undo</button>' : ''}`;
  t.className = 'show' + (type === 'error' ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; toastUndo = null; }, undo ? 7000 : type === 'error' ? 6000 : 3000);
}

function exportCsv() {
  const head = ['stock_id', 'status', 'manufacturer', 'material', 'color', 'finish', 'tags', 'net_g', 'gross_g', 'spool_type', 'tare_g', 'location', 'purchased', 'opened', 'dried', 'price_paid', 'note'];
  const rows = [...DB.spools.values()].map(s => { const p = profileOf(s) || {}, t = typeOf(s) || {}; return [s.stock_id, s.status, p.manufacturer, p.material, p.color_name, p.finish, p.tags, netOf(s), s.gross_g, t.name, t.tare_g, locName(s.location), s.purchased, s.opened, s.dried, s.price_paid, s.note]; });
  const csv = [head, ...rows].map(r => r.map(v => { v = String(v ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = 'filament-stock-' + today() + '.csv'; document.body.appendChild(a); a.click(); a.remove();
}

