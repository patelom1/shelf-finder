/* Shelf Finder — main app */
import { PACKS, DECOYS, searchProducts, topHit, fetchPhoto, blobToImage, toDataURL, drawShelf, packPhoto } from './catalog.js';
const $ = (s, el = document) => el.querySelector(s);
// Soft pastel highlight colors (one per item on the list). Kept light so dark text reads on them.
const NEON = ['#f4a088', '#86c0e8', '#94cfa6', '#b9a3f0'];
const MAX_HUNT = 4;
const KEY = 'shelffinder.products.v1';
const RUN_KEY = 'shelffinder.run.v1';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* =========================================================
 * Storage
 * ======================================================= */
let products = readJSON(KEY, []);
let run = readJSON(RUN_KEY, []).filter((id) => products.some((p) => p.id === id));

function readJSON(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(products));
    localStorage.setItem(RUN_KEY, JSON.stringify(run));
    return true;
  } catch {
    toast('Storage is full — delete a few products or photos');
    return false;
  }
}

/* =========================================================
 * Toast
 * ======================================================= */
let toastTimer;
function toast(text, action, onAction) {
  const el = $('#toast');
  $('#toastText').textContent = text;
  const btn = $('#toastAction');
  btn.hidden = !action;
  if (action) {
    btn.textContent = action;
    btn.onclick = () => { el.classList.remove('show'); onAction(); };
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 5000 : 3200);
}

/* =========================================================
 * Vision engine (worker)
 * ======================================================= */
const worker = new Worker('worker.js');
let engineReady = false;
const probes = new Map();

worker.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'ready') { engineReady = true; setEngine('ready', 'Vision ready'); }
  else if (m.type === 'error') { setEngine('error', 'Vision offline'); scanError(m.message); }
  else if (m.type === 'result') onResult(m);
  else if (m.type === 'targetsReady') onTargetsReady(m.info);
  else if (m.type === 'probe') { probes.get(m.token)?.(m.n); probes.delete(m.token); }
};
worker.onerror = () => setEngine('error', 'Vision offline');

const tracker = new Worker('tracker.js');
let trackerReady = false;
let trackerBusy = false;
tracker.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'ready') trackerReady = true;
  else if (m.type === 'tracks') onTracks(m);
};
tracker.onerror = () => { trackerReady = false; };

function setEngine(state, text) {
  const el = $('#engine');
  el.dataset.state = state;
  $('span', el).textContent = text;
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

async function imageData(src, max) {
  const img = typeof src === 'string' ? await loadImage(src) : src;
  const s = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * s));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** How many ORB features a reference photo has: a quick quality check. */
async function probe(dataURL) {
  if (!engineReady) return null;
  const d = await imageData(dataURL, 360);
  const token = uid();
  return new Promise((res) => {
    probes.set(token, res);
    worker.postMessage({ type: 'probe', token, w: d.width, h: d.height, buf: d.data.buffer }, [d.data.buffer]);
    setTimeout(() => { if (probes.has(token)) { probes.delete(token); res(null); } }, 8000);
  });
}

/* =========================================================
 * Hero demo shelf
 * ======================================================= */
(function demo() {
  const el = $('#demo');
  const hues = ['#f2a58c', '#f1d38e', '#8cc3e6', '#93c9a3', '#b8a6ec', '#e8899a', '#9fd6d0', '#f6c3a6', '#c9b6e4', '#a9cfe9'];
  const names = ['Cereal · Aisle 7', 'Salsa · Aisle 12', 'Coffee · Aisle 4', 'Crackers · Aisle 9', 'Granola · Aisle 8', 'Chips · Aisle 12', 'Oatmeal · Aisle 7'];
  for (let r = 0; r < 3; r++) {
    const shelf = document.createElement('div');
    shelf.className = 'shelf';
    for (let i = 0; i < 6; i++) {
      const pk = document.createElement('div');
      pk.className = 'pk';
      const a = hues[(Math.random() * hues.length) | 0];
      const b = hues[(Math.random() * hues.length) | 0];
      pk.style.background = `linear-gradient(160deg, ${a}, ${b})`;
      pk.style.height = 62 + Math.random() * 36 + '%';
      shelf.appendChild(pk);
    }
    el.appendChild(shelf);
  }
  const tag = document.createElement('div');
  tag.className = 'demo-tag';
  el.appendChild(tag);
  const pks = [...el.querySelectorAll('.pk')];
  let last = null;
  let n = 0;
  const tick = () => {
    if (last) last.classList.remove('hit');
    let pk;
    do pk = pks[(Math.random() * pks.length) | 0]; while (pk === last);
    const c = NEON[n % NEON.length];
    pk.style.setProperty('--c', c);
    pk.classList.add('hit');
    tag.style.setProperty('--c', c);
    tag.textContent = names[n % names.length];
    const er = el.getBoundingClientRect();
    const pr = pk.getBoundingClientRect();
    tag.style.left = clamp(pr.left - er.left + pr.width / 2, 70, er.width - 70) + 'px';
    tag.style.top = Math.max(30, pr.top - er.top - 8) + 'px';
    last = pk;
    n++;
  };
  setTimeout(tick, 600);
  setInterval(tick, 1900);
})();

/* =========================================================
 * Catalog
 * ======================================================= */
const grid = $('#grid');
const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s]/g, ' ');

function matches(p, q) {
  if (!q) return true;
  const hay = norm(p.name + ' ' + (p.aisle || ''));
  return norm(q).split(/\s+/).filter(Boolean).every((t) => hay.includes(t));
}

function filtered() {
  const q = $('#q').value.trim();
  return products.filter((p) => matches(p, q));
}

const haptic = (ms = 8) => navigator.vibrate?.(ms);

/** Short label for tight spots: drop a brand prefix shared with other products ("McCormick Paprika" -> "Paprika"). */
function shortName(p) {
  const m = p.name.match(/^(\S+)\s+(.+)$/);
  if (!m) return p.name;
  const brand = m[1].toLowerCase();
  const shared = products.filter((x) => x.name.toLowerCase().startsWith(brand + ' ')).length > 1;
  return shared ? m[2] : p.name;
}

function renderGrid() {
  const list = filtered();
  const q = $('#q').value.trim();
  $('#qClear').hidden = !q;
  $('#count').textContent = products.length ? `${products.length}` : '';
  $('#catalog').hidden = !list.length;
  $('#libTip').hidden = !products.length;
  grid.innerHTML = list.map((p, i) => {
    const ri = run.indexOf(p.id);
    const c = ri >= 0 ? NEON[ri] : NEON[0];
    return `
    <article class="card ${ri >= 0 ? 'inrun' : ''}" data-id="${p.id}" style="--i:${i};--c:${c}">
      <div class="ph">
        <img src="${p.photos[0]}" alt="">
        <span class="find-hint">Tap to find</span>
      </div>
      <div class="meta"><b title="${esc(p.name)}">${esc(shortName(p))}</b><small>${esc(p.aisle || (p.photos.length > 1 ? p.photos.length + ' photo angles' : ''))}</small></div>
      <button class="tog" data-act="hunt" aria-label="${ri >= 0 ? 'Remove from hunt list' : 'Add to hunt list'}"><span>${ri >= 0 ? '✓' : '+'}</span></button>
    </article>`;
  }).join('');

  const empty = $('#empty');
  empty.hidden = list.length > 0;
  if (!list.length) {
    $('h3', empty).textContent = q ? `Nothing called “${q}” yet` : 'Teach it your first product';
    $('p', empty).textContent = q
      ? 'Add it once with a photo and it will be findable forever.'
      : 'Search a real product or snap the front of a package. Then walk the aisle and it will glow while everything else turns gray.';
    $('#emptyAdd').textContent = q ? `＋ Add “${q.slice(0, 24)}”` : '＋ Add a product';
  }
  renderHunt();
}

function renderHunt() {
  const items = run.map((id) => products.find((x) => x.id === id)).filter(Boolean);
  const n = items.length;
  $('#readyItems').innerHTML = items.map((p, i) => `
    <div class="ritem" style="--c:${NEON[i]};animation-delay:${i * 50}ms">
      <div class="rimg"><img src="${p.photos[0]}" alt=""></div><b>${esc(shortName(p))}</b>
      <button data-rm="${p.id}" aria-label="Remove ${esc(p.name)}">✕</button>
    </div>`).join('') + (n && n < MAX_HUNT ? `
    <button class="ritem addmore" data-more><div class="rimg">＋</div><b>Add more</b></button>` : '');
  $('#readyItems').hidden = !n;
  $('#readyEmpty').hidden = !!n;
  $('#readyEdit').hidden = !n;
  $('#readyTip').hidden = !n;
  $('#readyTitle').textContent = n ? `${n} item${n > 1 ? 's' : ''}, ready when you are` : 'What are you looking for?';
  $('#startText').textContent = n ? 'Start scanning' : products.length ? 'Choose products' : 'Add your first product';
  $('#startBtn').classList.toggle('go', !!n);
  const badge = $('#fabBadge');
  badge.hidden = !n;
  badge.textContent = n;
}

$('#readyItems').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-rm]');
  if (rm) { haptic(); toggleRun(rm.dataset.rm); return; }
  if (e.target.closest('[data-more]')) setView('lib');
});
$('#readyEdit').onclick = () => setView('lib');
$('#startBtn').onclick = () => {
  haptic(12);
  if (run.length) return startScan([...run]);
  if (!products.length) return openSheet();
  setView('lib');
  toast('Tap ＋ on the products you want, then come back and start');
};

/* ---- views: Home (welcome + your list) and Products (library) ---- */
function setView(v) {
  $('#home').dataset.view = v;
  $('#tabHome').classList.toggle('on', v === 'home');
  $('#tabLib').classList.toggle('on', v === 'lib');
  window.scrollTo({ top: 0 });
}
(function greet() {
  const h = new Date().getHours();
  $('#hello').textContent = h < 5 ? 'Late-night run?' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
})();

/* Cards: tap = find it, ＋ = add to hunt list, long-press = more actions */
let press = null;
grid.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.card');
  if (!card || e.target.closest('[data-act]')) return;
  card.classList.add('pressing');
  press = {
    card, x: e.clientX, y: e.clientY, long: false,
    timer: setTimeout(() => { press.long = true; card.classList.remove('pressing'); haptic(15); openActions(card.dataset.id); }, 480),
  };
});
const cancelPress = () => { if (press) { clearTimeout(press.timer); press.card.classList.remove('pressing'); } };
grid.addEventListener('pointermove', (e) => {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) { cancelPress(); press = null; }
});
grid.addEventListener('pointercancel', () => { cancelPress(); press = null; });
grid.addEventListener('pointerup', () => { cancelPress(); });
grid.addEventListener('contextmenu', (e) => { if (e.target.closest('.card')) e.preventDefault(); });
grid.addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const id = card.dataset.id;
  if (e.target.closest('[data-act="hunt"]')) { haptic(); toggleRun(id); return; }
  if (press && press.long) { press = null; return; }
  press = null;
  startScan([id]);
});

function toggleRun(id) {
  const i = run.indexOf(id);
  if (i >= 0) run.splice(i, 1);
  else if (run.length >= MAX_HUNT) return toast(`You can hunt ${MAX_HUNT} items at a time`);
  else run.push(id);
  persist();
  renderGrid();
}

function removeProduct(id) {
  const idx = products.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const [gone] = products.splice(idx, 1);
  const runIdx = run.indexOf(id);
  if (runIdx >= 0) run.splice(runIdx, 1);
  persist();
  renderGrid();
  toast(`Deleted “${gone.name}”`, 'Undo', () => {
    products.splice(idx, 0, gone);
    if (runIdx >= 0 && run.length < MAX_HUNT) run.splice(runIdx, 0, id);
    persist();
    renderGrid();
  });
}

/* ---- long-press action sheet ---- */
let actId = null;
function openActions(id) {
  const p = products.find((x) => x.id === id);
  if (!p) return;
  actId = id;
  $('#actHead').innerHTML = `<img src="${p.photos[0]}" alt=""><b>${esc(p.name)}</b>`;
  $('#actions [data-a="hunt"]').textContent = run.includes(id) ? 'Remove from hunt list' : 'Add to hunt list';
  $('#actions [data-a="angle"]').textContent = `Add another photo angle (${p.photos.length}/6)`;
  $('#actions [data-a="angle"]').hidden = p.photos.length >= 6;
  $('#actBg').classList.add('show');
  $('#actions').classList.add('show');
}
function closeActions() {
  $('#actBg').classList.remove('show');
  $('#actions').classList.remove('show');
  $('#howto').classList.remove('show');
  $('#srcSheet').classList.remove('show');
  $('#packSheet').classList.remove('show');
  $('#actBg').classList.remove('over-scan');
}
$('#actBg').onclick = closeActions;
$('#actions').addEventListener('click', (e) => {
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (!a) return;
  const id = actId;
  closeActions();
  if (a === 'find') startScan([id]);
  else if (a === 'hunt') toggleRun(id);
  else if (a === 'del') removeProduct(id);
  else if (a === 'angle') { cropDest = { productId: id }; $('#angleInput').click(); }
});
$('#angleInput').onchange = (e) => pickFile(e.target);

/* ---- test packs of real products (Open Food Facts) ---- */
let packBusy = false;
// Which pack items go straight onto the hunt list (the garlic trio is the best look-alike demo).
const PACK_HUNT = { mccormick: ['0052100006260', '0052100071176', '0052100005966'] };

function openPacks() {
  $('#actBg').classList.add('show');
  $('#packSheet').classList.add('show');
}
async function loadPack(key) {
  const pack = PACKS[key];
  if (!pack || packBusy) return;
  packBusy = true;
  toast(`Loading ${pack.title}…`);
  try {
    const fresh = [];
    let failed = 0;
    const known = (code, name) => products.some((p) => (code && p.code === code) || p.name === name);
    if (pack.items) {
      const results = await Promise.all(pack.items.map(async (it) => {
        if (known(it.code, it.name)) return null;
        try { return { it, url: await packPhoto(it) }; } catch { failed++; return null; }
      }));
      for (const r of results) if (r) fresh.push({ id: uid(), name: r.it.name, aisle: pack.aisle || '', code: r.it.code, source: 'openfoodfacts', pack: key, photos: [r.url], created: Date.now() });
    } else {
      const hits = (await Promise.all(pack.queries.map(topHit))).filter(Boolean);
      failed = pack.queries.length - hits.length;
      for (const h of hits) {
        if (known(h.code, h.display)) continue;
        try {
          const img = await blobToImage(await fetchPhoto(h));
          fresh.push({ id: uid(), name: h.display, aisle: '', code: h.code, source: 'openfoodfacts', pack: key, photos: [toDataURL(img, 480)], created: Date.now() });
        } catch { failed++; }
      }
    }
    if (!fresh.length) {
      return toast(failed ? 'Couldn’t reach the product database. Check your connection.' : `${pack.title} is already loaded`);
    }
    products.push(...fresh);
    const wanted = PACK_HUNT[key];
    const huntPicks = wanted ? wanted.map((c) => fresh.find((p) => p.code === c)).filter(Boolean) : fresh.slice(0, 3);
    for (const p of huntPicks) if (run.length < MAX_HUNT && !run.includes(p.id)) run.push(p.id);
    if (!persist()) return;
    $('#q').value = '';
    renderGrid();
    setView('home');
    toast(`Added ${fresh.length} real products${failed ? ` (${failed} couldn’t load)` : ''}. They’re on your list: tap Start scanning when you’re ready.`);
  } finally {
    packBusy = false;
  }
}
$('#emptyStarter').onclick = openPacks;
$('#starterBtn').onclick = openPacks;
$('#packSheet').addEventListener('click', (e) => {
  const key = e.target.closest('[data-pack]')?.dataset.pack;
  if (!key) return;
  closeActions();
  if (key !== 'cancel') loadPack(key);
});

/* ---- real product search inside the Add sheet ---- */
let pAbort = null, pTimer = 0, pList = [], nameAuto = '';
async function runPSearch() {
  const q = $('#pq').value.trim();
  pAbort?.abort();
  const box = $('#presults');
  if (q.length < 2) { box.innerHTML = ''; return; }
  pAbort = new AbortController();
  box.innerHTML = '<div class="pmsg">Searching real products…</div>';
  try {
    pList = await searchProducts(q, { signal: pAbort.signal });
    box.innerHTML = pList.length
      ? pList.map((p, i) => `<button class="pres" data-i="${i}" style="animation-delay:${i * 30}ms">
          <img src="${esc(p.image)}" alt="" loading="lazy"><b>${esc(p.name)}</b><small>${esc([p.brand, p.quantity].filter(Boolean).join(' · '))}</small></button>`).join('')
      : '<div class="pmsg">No US products found. Try a simpler name, or add your own photo below.</div>';
  } catch (e) {
    if (e.name === 'AbortError') return;
    box.innerHTML = '<div class="pmsg">Product search is unavailable right now. You can still add your own photo.</div>';
  }
}
$('#pq').addEventListener('input', () => { clearTimeout(pTimer); pTimer = setTimeout(runPSearch, 450); });
$('#pq').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(pTimer); $('#pq').blur(); runPSearch(); } });
$('#presults').addEventListener('click', async (e) => {
  const btn = e.target.closest('.pres');
  if (!btn || !draft) return;
  const p = pList[+btn.dataset.i];
  $('#presults').querySelectorAll('.pres').forEach((x) => x.classList.toggle('picked', x === btn));
  haptic();
  if (!$('#fName').value.trim() || $('#fName').value === nameAuto) { $('#fName').value = nameAuto = p.display; }
  draft.code = p.code;
  try {
    const blob = await fetchPhoto(p);
    if (draft) openCropper(blob, 0.01);
  } catch { toast('Couldn’t download that photo. Try another result or use your own.'); }
});

/* ---- search ---- */
$('#q').addEventListener('input', renderGrid);
$('#q').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const list = filtered();
  $('#q').blur();
  if (list.length) startScan([list[0].id]);
  else if ($('#q').value.trim()) openSheet($('#q').value.trim());
});
$('#qClear').onclick = () => { $('#q').value = ''; renderGrid(); };

/* ---- tab bar ---- */
$('#tabHome').onclick = () => { haptic(); setView('home'); };
$('#tabLib').onclick = () => { haptic(); setView('lib'); };
$('#libAdd').onclick = () => { haptic(); openSheet(); };
$('#qAdd').onclick = () => { haptic(); openSheet(); };
$('#qPacks').onclick = () => { haptic(); openPacks(); };
$('#fab').onclick = () => {
  haptic(12);
  if (run.length) return startScan([...run]);
  const list = filtered();
  if ($('#home').dataset.view === 'lib' && $('#q').value.trim() && list.length) return startScan([list[0].id]);
  if (!products.length) return openSheet();
  setView('lib');
  toast('Tap ＋ on what you’re looking for, then tap scan');
};

/* =========================================================
 * Add-product sheet
 * ======================================================= */
let draft = null;
let cropDest = null; // { productId } when adding an angle to an existing product

function openSheet(name = '') {
  draft = { photos: [] };
  $('#fName').value = '';
  nameAuto = '';
  $('#pq').value = name;
  $('#presults').innerHTML = '';
  if (name) runPSearch();
  $('#fAisle').value = '';
  cropDest = null;
  renderThumbs();
  $('#sheetBg').classList.add('show');
  $('#sheet').classList.add('show');
  if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => $('#fName').focus(), 350);
}
function closeSheet() {
  $('#sheetBg').classList.remove('show');
  $('#sheet').classList.remove('show');
  draft = null;
}

function renderThumbs() {
  const wrap = $('#photos');
  wrap.querySelectorAll('.thumb').forEach((t) => t.remove());
  const first = wrap.firstElementChild;
  draft.photos.forEach((ph, i) => {
    const d = document.createElement('div');
    d.className = 'thumb' + (ph.n != null && ph.n < 60 ? ' weak' : '');
    d.innerHTML = `<img src="${ph.url}" alt=""><button aria-label="Remove">✕</button>`;
    $('button', d).onclick = () => { draft.photos.splice(i, 1); renderThumbs(); };
    wrap.insertBefore(d, first);
  });
}

$('#emptyAdd').onclick = () => openSheet($('#q').value.trim());
$('#cancelSheet').onclick = closeSheet;
$('#sheetBg').onclick = closeSheet;
$('#fCamera').onchange = (e) => pickFile(e.target);
$('#fLibrary').onchange = (e) => pickFile(e.target);

function pickFile(input) {
  const f = input.files && input.files[0];
  input.value = '';
  if (f) openCropper(f);
}

$('#saveProduct').onclick = () => {
  const name = $('#fName').value.trim();
  if (!name) { $('#fName').focus(); return toast('Give it a name first'); }
  if (!draft.photos.length) return toast('Add at least one photo of the package');
  const p = { id: uid(), name, aisle: $('#fAisle').value.trim(), photos: draft.photos.map((x) => x.url), created: Date.now() };
  if (draft.code) { p.code = draft.code; p.source = 'openfoodfacts'; }
  products.unshift(p);
  if (!persist()) { products.shift(); return; }
  closeSheet();
  $('#q').value = '';
  renderGrid();
  toast(`“${name}” is ready to find`, 'Find now', () => startScan([p.id]));
};

/* =========================================================
 * Cropper
 * ======================================================= */
const crop = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
let cropURL = null;
const cropImg = $('#cropImg');
const cropBox = $('#cropBox');
const cropFrame = $('#cropFrame');

async function openCropper(file, inset = 0.08) {
  if (cropURL) URL.revokeObjectURL(cropURL);
  cropURL = URL.createObjectURL(file);
  cropImg.src = cropURL;
  try { await cropImg.decode(); } catch { return toast("Couldn't open that image"); }
  Object.assign(crop, { x: inset, y: inset, w: 1 - inset * 2, h: 1 - inset * 2 });
  $('#cropper').hidden = false;
  requestAnimationFrame(layoutCrop);
}

function layoutCrop() {
  const fw = cropFrame.clientWidth;
  const fh = cropFrame.clientHeight;
  Object.assign(cropBox.style, {
    left: crop.x * 100 + '%', top: crop.y * 100 + '%',
    width: crop.w * 100 + '%', height: crop.h * 100 + '%',
    // The inside of the crop shows in color — same trick as the scanner.
    backgroundImage: `url(${cropURL})`,
    backgroundSize: `${fw}px ${fh}px`,
    backgroundPosition: `${-crop.x * fw - 2}px ${-crop.y * fh - 2}px`,
  });
}
window.addEventListener('resize', () => { if (!$('#cropper').hidden) layoutCrop(); });

let drag = null;
cropBox.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  cropBox.setPointerCapture(e.pointerId);
  drag = { mode: e.target.dataset.h || 'move', sx: e.clientX, sy: e.clientY, start: { ...crop }, rect: cropFrame.getBoundingClientRect() };
});
cropBox.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = (e.clientX - drag.sx) / drag.rect.width;
  const dy = (e.clientY - drag.sy) / drag.rect.height;
  const s = drag.start;
  const MIN = 0.08;
  let { x, y, w, h } = s;
  if (drag.mode === 'move') {
    x = clamp(s.x + dx, 0, 1 - s.w);
    y = clamp(s.y + dy, 0, 1 - s.h);
  } else {
    if (drag.mode.includes('w')) { x = clamp(s.x + dx, 0, s.x + s.w - MIN); w = s.x + s.w - x; }
    if (drag.mode.includes('e')) { w = clamp(s.w + dx, MIN, 1 - s.x); }
    if (drag.mode.includes('n')) { y = clamp(s.y + dy, 0, s.y + s.h - MIN); h = s.y + s.h - y; }
    if (drag.mode.includes('s')) { h = clamp(s.h + dy, MIN, 1 - s.y); }
  }
  Object.assign(crop, { x, y, w, h });
  layoutCrop();
});
const endDrag = () => { drag = null; };
cropBox.addEventListener('pointerup', endDrag);
cropBox.addEventListener('pointercancel', endDrag);

$('#cropCancel').onclick = () => { $('#cropper').hidden = true; };
$('#cropOk').onclick = async () => {
  const nw = cropImg.naturalWidth;
  const nh = cropImg.naturalHeight;
  const sx = crop.x * nw, sy = crop.y * nh, sw = crop.w * nw, sh = crop.h * nh;
  const s = Math.min(1, 480 / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * s); c.height = Math.round(sh * s);
  c.getContext('2d').drawImage(cropImg, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.86);
  $('#cropper').hidden = true;
  if (cropDest?.productId) {
    const p = products.find((x) => x.id === cropDest.productId);
    cropDest = null;
    if (!p) return;
    p.photos.push(url);
    if (!persist()) { p.photos.pop(); return; }
    renderGrid();
    const n = await probe(url);
    toast(n != null && n < 60 ? 'Angle added, but it’s low on detail — try closer, less glare' : `Angle added · ${p.photos.length} photos for “${p.name}”`);
    return;
  }
  if (!draft) return;
  const ph = { url, n: null };
  draft.photos.push(ph);
  renderThumbs();
  ph.n = await probe(url);
  if (draft && draft.photos.includes(ph)) {
    renderThumbs();
    if (ph.n != null && ph.n < 60) toast('That photo is low on detail — try closer, sharper, less glare');
  }
};

/* =========================================================
 * Scanner
 * ======================================================= */
const S = {
  on: false, kind: 'camera', src: null, stream: null, track: null, torch: false,
  targets: [], ready: false, busy: false, busySince: 0, lastSend: 0, pending: null, seq: 0,
  heat: 0, raf: 0, particles: [], audio: null, wake: null, texDirty: true,
  scales: new Map(), // seq -> tracker frame scale
  lastPump: 0, trackerSince: 0,
};
const video = document.createElement('video');
video.playsInline = true; video.muted = true; video.autoplay = true;
video.setAttribute('playsinline', '');
Object.assign(video.style, { position: 'absolute', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' });
$('#scan').appendChild(video);

const glCanvas = $('#gl');
const fxCanvas = $('#fx');
const fx = fxCanvas.getContext('2d');
let R = null; // renderer

function srcSize() {
  if (!S.src) return [0, 0];
  if (S.kind === 'photo') return [S.src.width, S.src.height];
  return [video.videoWidth, video.videoHeight];
}

async function startScan(ids) {
  const list = ids.map((id) => products.find((p) => p.id === id)).filter(Boolean).slice(0, MAX_HUNT);
  if (!list.length) return;
  S.targets = list.map((p, i) => ({
    p, color: NEON[i], rgb: hexRGB(NEON[i]),
    found: false, got: false, goal: null, cur: null, alpha: 0, lastSeen: -1e9, lastPing: -1e9, warmth: 0, el: null,
  }));
  S.on = true; S.ready = false; S.busy = false; S.heat = 0; S.particles = [];
  S.jobs = []; S.hot = new Map(); S.motion = 0; S.movedAt = -1e9; motionPrev = null;
  $('#home').classList.remove('active');
  $('#scan').classList.add('active');
  $('#done').hidden = true;
  document.body.style.overflow = 'hidden';
  buildChips();
  buildLabels();
  if (!R) R = initRenderer();

  try {
    S.audio = S.audio || new (window.AudioContext || window.webkitAudioContext)();
    S.audio.resume();
  } catch { /* sound is optional */ }
  try { S.wake = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }

  sendTargets();
  cancelAnimationFrame(S.raf);
  S.raf = requestAnimationFrame(loop);
  if (S.kind !== 'photo' || !S.src) await startCamera();
  else S.texDirty = true;
}

async function startCamera() {
  S.kind = 'camera';
  S.src = video;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return scanMsg(`<b>Camera needs a secure connection.</b><br>Open this page over <b>https://</b> (or localhost).<br><button class="btn primary" data-photo>Test with a shelf photo</button>`);
  }
  scanMsg('<div class="spin"></div>Opening camera…');
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    if (!S.on || S.kind === 'photo') { S.stream.getTracks().forEach((t) => t.stop()); S.stream = null; return; }
    video.srcObject = S.stream;
    await video.play();
    S.track = S.stream.getVideoTracks()[0];
    try {
      const caps = S.track.getCapabilities?.() || {};
      $('#torchBtn').hidden = !caps.torch;
      // Optical zoom makes small items (spice jars) big enough to recognize without extra processing.
      S.zoomCaps = caps.zoom && caps.zoom.max >= 1.5 ? caps.zoom : null;
      $('#zoomBtn').hidden = !S.zoomCaps;
      S.zoom = 1;
      $('#zoomBtn').textContent = '1×';
      if (caps.focusMode?.includes('continuous')) S.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    } catch { /* optional */ }
    if (engineReady) scanMsg(null);
    else scanMsg('<div class="spin"></div>Warming up the vision engine…<br><small class="muted">First load downloads ~10 MB, then it’s cached.</small>');
  } catch (err) {
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    scanMsg(`<b>${denied ? 'Camera access was blocked.' : 'Couldn’t open the camera.'}</b><br>${denied ? 'Allow camera access for this site in your browser settings.' : esc(err.message || err.name || '')}<br><button class="btn primary" data-photo>Test with a shelf photo</button>`);
  }
}

function stopStream() {
  S.stream?.getTracks().forEach((t) => t.stop());
  S.stream = null; S.track = null; S.torch = false;
  video.srcObject = null;
  $('#torchBtn').hidden = true;
  $('#torchBtn').classList.remove('on');
  $('#zoomBtn').hidden = true;
  $('#zoomBtn').classList.remove('on');
}

function closeScan() {
  S.on = false;
  cancelAnimationFrame(S.raf);
  tracker.postMessage({ type: 'clear' });
  stopStream();
  S.kind = 'camera'; S.src = null;
  S.wake?.release?.(); S.wake = null;
  $('#scan').classList.remove('active');
  $('#home').classList.add('active');
  document.body.style.overflow = '';
  $('#labels').innerHTML = '';
  scanMsg(null);
  // Collected items come off the hunt list.
  const got = S.targets.filter((t) => t.got).map((t) => t.p.id);
  if (got.length) { run = run.filter((id) => !got.includes(id)); persist(); }
  renderGrid();
}

function scanMsg(html) {
  const el = $('#scanMsg');
  el.hidden = !html;
  if (html) el.innerHTML = html;
}
function scanError(message) {
  if (S.on) scanMsg(`<b>Vision engine couldn’t start.</b><br>${esc(message)}<br><small class="muted">Check your connection and reload.</small>`);
}

$('#scanMsg').addEventListener('click', (e) => { if (e.target.closest('[data-photo]')) $('#testPhoto').click(); });
$('#photoSrcBtn').onclick = () => {
  $('#actBg').classList.add('show', 'over-scan');
  $('#srcSheet').classList.add('show');
};
function closeSrc() {
  $('#actBg').classList.remove('show', 'over-scan');
  $('#srcSheet').classList.remove('show');
}
$('#srcSheet').addEventListener('click', async (e) => {
  const src = e.target.closest('[data-src]')?.dataset.src;
  if (!src) return;
  closeSrc();
  if (src === 'photo') $('#testPhoto').click();
  else if (src === 'virtual') useVirtualShelf();
  else if (src === 'camera' && S.kind !== 'camera') { S.targets.forEach((t) => { t.goal = t.cur = null; t.alpha = 0; t.found = false; }); tracker.postMessage({ type: 'clear' }); await startCamera(); }
});

/** A generated portrait shelf: your hunted products + the rest of your catalog + real neighbors. */
let vSeed = 3;
let decoyImgs = null;
async function useVirtualShelf() {
  scanMsg('<div class="spin"></div>Stocking the shelf…');
  const own = [];
  const hunted = S.targets.filter((t) => !t.got).map((t) => t.p);
  for (const p of [...hunted, ...products.filter((p) => !hunted.includes(p))]) {
    try { own.push(await loadImage(p.photos[0])); } catch { /* skip */ }
  }
  if (!decoyImgs) {
    const hits = (await Promise.all(DECOYS.map(topHit))).filter(Boolean);
    decoyImgs = (await Promise.all(hits.map(async (h) => { try { return await blobToImage(await fetchPhoto(h)); } catch { return null; } }))).filter(Boolean);
  }
  if (!S.on) return;
  const cols = 4, rows = 3;
  // Hunted products first so they always make the shelf, then the rest of your catalog, then real neighbors.
  const items = [...own.slice(0, 9), ...decoyImgs].slice(0, cols * rows);
  while (items.length < cols * rows) items.push(null);
  vSeed = (vSeed * 31 + 7) % 9973;
  let t = vSeed;
  for (let i = items.length - 1; i > 0; i--) { t = (t * 9301 + 49297) % 233280; const j = Math.floor((t / 233280) * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
  usePhoto(drawShelf(items, cols, 1080, 1920, vSeed));
  if (!decoyImgs.length) toast('Offline: the shelf only has your own products');
}
$('#closeScan').onclick = closeScan;
$('#doneBtn').onclick = closeScan;
$('#zoomBtn').onclick = async () => {
  if (!S.track || !S.zoomCaps) return;
  const next = S.zoom === 1 ? Math.min(2, S.zoomCaps.max) : 1;
  try {
    await S.track.applyConstraints({ advanced: [{ zoom: next }] });
    S.zoom = next;
    $('#zoomBtn').textContent = `${next === 1 ? 1 : +next.toFixed(1)}×`;
    $('#zoomBtn').classList.toggle('on', next !== 1);
    tracker.postMessage({ type: 'clear' }); // the view jumped: start tracking fresh
    haptic();
  } catch { toast('This camera can’t zoom'); }
};
$('#torchBtn').onclick = async () => {
  if (!S.track) return;
  S.torch = !S.torch;
  try { await S.track.applyConstraints({ advanced: [{ torch: S.torch }] }); } catch { S.torch = false; }
  $('#torchBtn').classList.toggle('on', S.torch);
};

$('#testPhoto').onchange = async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const url = URL.createObjectURL(f);
  try {
    const img = await loadImage(url);
    usePhoto(img);
  } catch { toast("Couldn't open that photo"); }
  finally { URL.revokeObjectURL(url); }
};

/** Swap the live camera for a still image (desk testing / demos). */
function usePhoto(img) {
  if (!S.on) return;
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const s = Math.min(1, 2400 / Math.max(iw, ih));
  const c = document.createElement('canvas');
  c.width = Math.round(iw * s);
  c.height = Math.round(ih * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  stopStream();
  tracker.postMessage({ type: 'clear' });
  S.kind = 'photo'; S.src = c; S.texDirty = true;
  S.targets.forEach((t) => { t.goal = t.cur = null; t.alpha = 0; t.lastSeen = -1e9; t.found = false; });
  S.jobs = []; S.hot = new Map();
  scanMsg(engineReady ? null : '<div class="spin"></div>Warming up the vision engine…');
}

/* ---- targets → worker ---- */
async function sendTargets() {
  S.ready = false;
  const active = S.targets.filter((t) => !t.got);
  const payload = [];
  const transfers = [];
  for (const t of active) {
    const images = [];
    for (let i = 0; i < t.p.photos.length; i++) {
      const d = await imageData(t.p.photos[i], 360);
      images.push({ key: `${t.p.id}:${i}:${t.p.photos[i].length}`, w: d.width, h: d.height, buf: d.data.buffer });
      transfers.push(d.data.buffer);
    }
    payload.push({ id: t.p.id, images });
  }
  worker.postMessage({ type: 'targets', targets: payload }, transfers);
}

function onTargetsReady(info) {
  if (!S.on) return;
  S.ready = true;
  if ($('#scanMsg').innerHTML.includes('vision engine')) scanMsg(null);
  const weak = S.targets.filter((t) => !t.got && info.filter((x) => x.id === t.p.id).every((x) => x.features < 40));
  if (weak.length) toast(`“${weak[0].p.name}” photo is low on detail — it may be hard to spot`);
}

/* ---- frames → worker ---- */
const cap = document.createElement('canvas');
const capCtx = cap.getContext('2d', { willReadFrequently: true });

const tcap = document.createElement('canvas');
const tcapCtx = tcap.getContext('2d', { willReadFrequently: true });

function grab(canvas, ctx, maxSide) {
  const [vw, vh] = srcSize();
  const fs = Math.min(1, maxSide / Math.max(vw, vh));
  const fw = Math.round(vw * fs), fh = Math.round(vh * fs);
  if (canvas.width !== fw || canvas.height !== fh) { canvas.width = fw; canvas.height = fh; }
  ctx.drawImage(S.src, 0, 0, fw, fh);
  return { fs, d: ctx.getImageData(0, 0, fw, fh) };
}

/* ---- far-away products: zoomed tiles ----
 * The whole-frame pass needs a product ~75px wide (≈⅛ of the screen). For a whole section seen
 * from across the aisle, the frame is also cut into overlapping tiles at full camera resolution and
 * each one is enlarged before detection: products down to ~45 camera pixels (≈4% of the width).
 * Tiles take turns with the whole-frame pass; a tile with a hint gets re-run zoomed in further,
 * and a tile where something was found is revisited often to keep the outline fresh. */
const FAR = { fast: 630, deep: 840, frac: 0.22 };

function visibleRect() {
  const [vw, vh] = srcSize();
  if (!view || !glCanvas.width) return { x: 0, y: 0, w: vw, h: vh };
  // The camera view is cropped to fill the screen: only tile what the user can see.
  const x0 = clamp(-view.ox / view.sc, 0, vw), y0 = clamp(-view.oy / view.sc, 0, vh);
  const x1 = clamp((glCanvas.width - view.ox) / view.sc, 0, vw), y1 = clamp((glCanvas.height - view.oy) / view.sc, 0, vh);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function tileJobs() {
  const [vw, vh] = srcSize();
  const r = visibleRect();
  const T = Math.round(Math.max(vw, vh) * FAR.frac);
  if (r.w < T * 1.2 && r.h < T * 1.2) return [];
  const step = T * 0.78; // ~22% overlap so a product on a seam is whole in some tile
  const nx = Math.max(1, Math.ceil((r.w - T) / step) + 1), ny = Math.max(1, Math.ceil((r.h - T) / step) + 1);
  const tiles = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = nx === 1 ? r.x + (r.w - T) / 2 : r.x + (i * (r.w - T)) / (nx - 1);
    const y = ny === 1 ? r.y + (r.h - T) / 2 : r.y + (j * (r.h - T)) / (ny - 1);
    tiles.push({ kind: 'tile', x: Math.round(x), y: Math.round(y), T, size: FAR.fast, key: `${i},${j}` });
  }
  // Center first: that's where people aim.
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return tiles.sort((a, b) => Math.hypot(a.x + T / 2 - cx, a.y + T / 2 - cy) - Math.hypot(b.x + T / 2 - cx, b.y + T / 2 - cy));
}

/* ---- walking vs. standing still ----
 * A tiny luminance sample of each tracker frame is compared with the last one. While the phone moves
 * (the shopper is walking), zoomed tiles are useless (the view changes before a sweep finishes), so the
 * detector checks the whole view back-to-back instead. Tiles kick in once the view settles. */
const MOTION = { moving: 4.5, settle: 500 };
let motionPrev = null;
function measureMotion(d, now) {
  const { width: w, height: h, data } = d;
  const gx = 16, gy = 24, cur = new Uint8Array(gx * gy);
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    const o = ((((j + 0.5) * h / gy) | 0) * w + (((i + 0.5) * w / gx) | 0)) * 4;
    cur[j * gx + i] = (data[o] * 77 + data[o + 1] * 150 + data[o + 2] * 29) >> 8;
  }
  if (motionPrev && motionPrev.length === cur.length) {
    let sum = 0;
    for (let k = 0; k < cur.length; k++) sum += Math.abs(cur[k] - motionPrev[k]);
    const m = sum / cur.length;
    S.motion = S.motion * 0.5 + m * 0.5;
    if (S.motion > MOTION.moving) S.movedAt = now;
  }
  motionPrev = cur;
}
const isMoving = (now) => S.kind === 'camera' && now - (S.movedAt || -1e9) < MOTION.settle;

/** What the detector looks at next. */
function nextJob() {
  S.jobN = (S.jobN || 0) + 1;
  const now = performance.now();
  if (isMoving(now)) {
    // Walking: whole view every time, and forget tile plans made for a view that's gone.
    S.jobs = []; S.hot.clear();
    return { kind: 'whole' };
  }
  // Tiles where a product was found: revisit every other job so its outline keeps up.
  for (const [k, h] of S.hot) if (now - h.at > 4000) S.hot.delete(k);
  if (S.hot.size && S.jobN % 2 === 0) {
    const hot = [...S.hot.values()].sort((a, b) => a.last - b.last)[0];
    hot.last = now;
    return hot.job;
  }
  if (S.jobs.length) return S.jobs.shift();
  // New sweep: whole frame, then tiles with the whole frame repeated every 4 tiles (for close-ups).
  const tiles = tileJobs();
  S.jobs = [];
  tiles.forEach((t, i) => { if (i && i % 4 === 0) S.jobs.push({ kind: 'whole' }); S.jobs.push(t); });
  return { kind: 'whole' };
}

function grabTile(job) {
  if (cap.width !== job.size || cap.height !== job.size) { cap.width = cap.height = job.size; }
  capCtx.imageSmoothingQuality = 'high';
  capCtx.drawImage(S.src, job.x, job.y, job.T, job.T, 0, 0, job.size, job.size);
  return capCtx.getImageData(0, 0, job.size, job.size);
}

/** Every frame → tracker (fast). When the detector is free, the same moment → detector. */
function pump(now) {
  if (S.kind === 'camera' && video.readyState < 2) return;
  const useTracker = trackerReady;
  const wantDetect = engineReady && S.ready && !S.busy;
  const minGap = S.kind === 'photo' ? 200 : 0;
  if (now - S.lastPump < minGap) return;
  if (trackerBusy && now - S.trackerSince > 1500) trackerBusy = false; // watchdog
  // Detector frames always ride along with a tracker frame so their seqs line up.
  if (useTracker && trackerBusy) return;
  if (!useTracker && !wantDetect) return;
  S.lastPump = now;
  const seq = ++S.seq;
  if (useTracker) {
    const { fs, d } = grab(tcap, tcapCtx, 480);
    if (S.kind === 'camera') measureMotion(d, now);
    S.scales.set(seq, fs);
    if (S.scales.size > 60) S.scales.delete(S.scales.keys().next().value);
    trackerBusy = true; S.trackerSince = now;
    tracker.postMessage({ type: 'frame', seq, w: d.width, h: d.height, buf: d.data.buffer }, [d.data.buffer]);
  }
  if (wantDetect) {
    const job = nextJob();
    let d, k, ox = 0, oy = 0;
    if (job.kind === 'tile') {
      d = grabTile(job);
      k = job.T / job.size; ox = job.x; oy = job.y;
    } else {
      // Products must be ~75px wide in this frame to be recognized: 1024 balances reach vs. speed.
      const g = grab(cap, capCtx, S.kind === 'photo' ? 1100 : 1024);
      d = g.d; k = 1 / g.fs;
    }
    S.busy = true; S.busySince = now; S.lastSend = now;
    S.pending = { seq, k, ox, oy, job, src: S.src };
    worker.postMessage({ type: 'frame', w: d.width, h: d.height, buf: d.data.buffer, seq }, [d.data.buffer]);
  }
}

function onTracks(m) {
  trackerBusy = false;
  if (!S.on) return;
  const ts = S.scales.get(m.seq);
  if (!ts) return;
  const now = performance.now();
  for (const tr of m.tracks) {
    const t = S.targets.find((x) => x.p.id === tr.id);
    if (!t || t.got) continue;
    const q = orderQuad(tr.quad.map((v) => v / ts));
    if (!t.cur || quadJump(t.cur, q)) t.cur = q.slice();
    t.goal = q;
    t.lastSeen = now;
  }
}

function onResult(m) {
  S.busy = false;
  if (!S.on || !S.pending || m.seq !== S.pending.seq || S.pending.src !== S.src) return;
  const { k, ox, oy, job } = S.pending;
  const now = performance.now();
  const isTile = job.kind === 'tile';
  for (const t of S.targets) {
    if (t.got) continue;
    // Jobs look at different parts of the view, so let the hint fade instead of jumping around.
    const w = m.warmth?.[t.p.id] || 0;
    t.warmth = Math.max(w, t.warmth * 0.85);
    const det = m.dets.find((d) => d.id === t.p.id);
    if (!det) {
      // A hint in a quick tile → look at that tile again, zoomed in further, right away.
      if (isTile && job.size === FAR.fast && w >= 6 && !S.jobs.some((j) => j.key === job.key && j.size === FAR.deep)) {
        S.jobs.unshift({ ...job, size: FAR.deep });
      }
      continue;
    }
    const q = orderQuad(det.corners.map((v, i) => v * k + (i % 2 ? oy : ox)));
    t.far = isTile;
    if (isTile) {
      const prev = S.hot.get(job.key);
      S.hot.set(job.key, { job, at: now, last: prev ? prev.last : now });
    }
    const ts = S.scales.get(m.seq);
    if (trackerReady && ts) tracker.postMessage({ type: 'seed', id: t.p.id, seq: m.seq, quad: q.map((v) => v * ts) });
    // Use the (slightly stale) detection directly unless the tracker is already following it.
    // While walking, a stale detection would be drawn where the product *was*: wait for the tracker.
    if (!(trackerReady && (now - t.lastSeen < 200 || isMoving(now)))) {
      if (!t.cur || quadJump(t.cur, q)) t.cur = q.slice();
      t.goal = q;
      t.lastSeen = now;
    }
    if (!t.found) {
      t.found = true;
      t.chip?.classList.add('found');
      if (now - t.lastPing > 2500) {
        t.lastPing = now;
        sound('found');
        navigator.vibrate?.([25, 40, 25]);
        burst(t, 26, 'spark');
      }
    }
  }
}

/** Ensure clockwise order in y-down coords so the shader's edge normals face inward. */
function orderQuad(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    a += q[i * 2] * q[j * 2 + 1] - q[j * 2] * q[i * 2 + 1];
  }
  return a >= 0 ? q : [q[0], q[1], q[6], q[7], q[4], q[5], q[2], q[3]];
}
function quadJump(a, b) {
  const ca = [(a[0] + a[2] + a[4] + a[6]) / 4, (a[1] + a[3] + a[5] + a[7]) / 4];
  const cb = [(b[0] + b[2] + b[4] + b[6]) / 4, (b[1] + b[3] + b[5] + b[7]) / 4];
  const size = Math.hypot(a[4] - a[0], a[5] - a[1]);
  return Math.hypot(ca[0] - cb[0], ca[1] - cb[1]) > size * 0.6;
}

/** Is the middle of this outline (video coords) inside the visible screen? */
function onScreen(q, W, H) {
  const cx = (q[0] + q[2] + q[4] + q[6]) / 4, cy = (q[1] + q[3] + q[5] + q[7]) / 4;
  const x = view.ox + cx * view.sc, y = view.oy + cy * view.sc;
  return x > 0 && x < W && y > 0 && y < H;
}

/* ---- target chips + floating tags ---- */
function buildChips() {
  const wrap = $('#targets');
  wrap.innerHTML = '';
  for (const t of S.targets) {
    const c = document.createElement('button');
    c.className = 'tchip';
    c.style.setProperty('--c', t.color);
    c.innerHTML = `<i></i><span>${esc(shortName(t.p))}</span>`;
    c.onclick = () => (t.got ? uncollect(t) : collect(t));
    t.chip = c;
    wrap.appendChild(c);
  }
}

function buildLabels() {
  const wrap = $('#labels');
  wrap.innerHTML = '';
  for (const t of S.targets) {
    const el = document.createElement('button');
    el.className = 'tag' + (S.targets.length > 1 ? ' compact' : '');
    el.style.setProperty('--c', t.color);
    el.style.opacity = '0';
    el.innerHTML = `<span class="ck">✓</span>${esc(shortName(t.p))}${t.p.aisle ? `<small>${esc(t.p.aisle)}</small>` : ''}`;
    el.onclick = () => collect(t);
    t.el = el;
    wrap.appendChild(el);
  }
}

function collect(t) {
  if (t.got) return;
  t.got = true;
  t.chip.classList.remove('found');
  t.chip.classList.add('got');
  sound('got');
  navigator.vibrate?.([15, 30, 15, 30, 60]);
  burst(t, 90, 'confetti');
  tracker.postMessage({ type: 'drop', id: t.p.id });
  sendTargets();
  if (S.targets.every((x) => x.got)) {
    setTimeout(() => {
      if (!S.on) return;
      $('#doneText').textContent = S.targets.length > 1
        ? `All ${S.targets.length} items found. That was fast.`
        : `“${S.targets[0].p.name}” is in the cart.`;
      $('#done').hidden = false;
      bigConfetti();
    }, 650);
  }
}
function uncollect(t) {
  t.got = false; t.found = false;
  t.chip.classList.remove('got');
  $('#done').hidden = true;
  sendTargets();
}

/* ---- sound ---- */
function sound(kind) {
  const a = S.audio;
  if (!a) return;
  const t0 = a.currentTime;
  const notes = kind === 'got' ? [784, 988, 1319, 1568] : [1175, 1760];
  notes.forEach((f, i) => {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = kind === 'got' ? 'triangle' : 'sine';
    o.frequency.value = f;
    const s = t0 + i * 0.07;
    g.gain.setValueAtTime(0, s);
    g.gain.linearRampToValueAtTime(0.16, s + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, s + 0.38);
    o.connect(g).connect(a.destination);
    o.start(s); o.stop(s + 0.4);
  });
}

/* ---- particles ---- */
let view = { sc: 1, ox: 0, oy: 0, dpr: 1 };
function toScreen(q) {
  const out = new Array(8);
  for (let i = 0; i < 4; i++) {
    out[i * 2] = q[i * 2] * view.sc + view.ox;
    out[i * 2 + 1] = q[i * 2 + 1] * view.sc + view.oy;
  }
  return out;
}
function burst(t, n, type) {
  let cx = fxCanvas.width / 2, cy = fxCanvas.height / 2;
  if (t.cur) {
    const q = toScreen(t.cur);
    cx = (q[0] + q[2] + q[4] + q[6]) / 4;
    cy = (q[1] + q[3] + q[5] + q[7]) / 4;
  }
  const d = view.dpr;
  const palette = type === 'confetti' ? NEON : [t.color, '#ffffff'];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = (type === 'confetti' ? 6 + Math.random() * 12 : 2 + Math.random() * 6) * d;
    S.particles.push({
      type, x: cx, y: cy,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (type === 'confetti' ? 8 * d : 0),
      life: 1, decay: type === 'confetti' ? 0.008 + Math.random() * 0.01 : 0.02 + Math.random() * 0.02,
      size: (type === 'confetti' ? 5 + Math.random() * 6 : 1.5 + Math.random() * 2.5) * d,
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      color: palette[(Math.random() * palette.length) | 0],
    });
  }
}
function bigConfetti() {
  const W = fxCanvas.width;
  const d = view.dpr;
  for (let i = 0; i < 180; i++) {
    S.particles.push({
      type: 'confetti', x: Math.random() * W, y: -20 * d,
      vx: (Math.random() - 0.5) * 4 * d, vy: (2 + Math.random() * 6) * d,
      life: 1, decay: 0.004 + Math.random() * 0.004, size: (6 + Math.random() * 6) * d,
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, color: NEON[i % NEON.length],
    });
  }
}

/* ---- heat meter ---- */
const BARS = 16;
$('#heatBars').innerHTML = Array.from({ length: BARS }, (_, i) => {
  const hue = 195 - (i / (BARS - 1)) * 200;
  return `<i style="height:${30 + (i / (BARS - 1)) * 70}%;--hc:hsl(${(hue + 360) % 360} 100% 60%)"></i>`;
}).join('');
const barEls = [...$('#heatBars').children];
let lastHeatKey = '';

function updateHeat(anyVisible) {
  const active = S.targets.filter((t) => !t.got);
  const w = Math.max(0, ...active.map((t) => t.warmth));
  const lvl = anyVisible ? 1 : clamp((w - 10) / 16, 0, 0.92);
  S.heat += (lvl - S.heat) * (lvl > S.heat ? 0.15 : 0.04);
  const on = Math.round(S.heat * BARS);
  let title, sub;
  if (anyVisible) { title = 'Locked on!'; sub = 'Tap the tag once it’s in your cart'; }
  else if (!engineReady || !S.ready) { title = 'Booting vision'; sub = 'One sec…'; }
  else if (S.heat > 0.6) { title = 'Hot — it’s close'; sub = 'Slow down a little'; }
  else if (S.heat > 0.35) { title = 'Warmer…'; sub = 'Keep going this way'; }
  else if (S.heat > 0.15) { title = 'Getting a hint'; sub = 'Hold steady for a moment'; }
  else if (isMoving(performance.now())) { title = 'Scanning'; sub = 'Keep walking, it looks as you go'; }
  else { title = 'Scanning'; sub = 'Looking closely at this section…'; }
  const key = on + title;
  if (key === lastHeatKey) return;
  lastHeatKey = key;
  barEls.forEach((b, i) => b.classList.toggle('on', i < on));
  $('#heatText').textContent = title;
  $('#heatSub').textContent = sub;
  $('#heat').classList.toggle('locked', anyVisible);
}

/* ---- main loop ---- */
function loop(now) {
  S.raf = requestAnimationFrame(loop);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.round(glCanvas.clientWidth * dpr);
  const H = Math.round(glCanvas.clientHeight * dpr);
  if (glCanvas.width !== W || glCanvas.height !== H) { glCanvas.width = fxCanvas.width = W; glCanvas.height = fxCanvas.height = H; }

  const [vw, vh] = srcSize();
  const hasFrame = vw > 0 && (S.kind === 'photo' || video.readyState >= 2);

  if (S.busy && now - S.busySince > 4000) S.busy = false; // watchdog
  if (hasFrame) pump(now);

  if (hasFrame) {
    const sc = Math.max(W / vw, H / vh);
    view = { sc, ox: (W - vw * sc) / 2, oy: (H - vh * sc) / 2, dpr };
  }

  let anyVisible = false;
  for (const t of S.targets) {
    // Far finds are refreshed less often (the tile has to come round again), so they're held longer.
    // ...and once a product has scrolled off the screen (you walked past it), let it go.
    const visible = !t.got && t.goal && now - t.lastSeen < (t.far ? 1800 : 650) && onScreen(t.goal, W, H);
    if (visible) anyVisible = true;
    t.alpha += ((visible ? 1 : 0) - t.alpha) * (visible ? 0.22 : 0.07);
    if (t.cur && t.goal) for (let i = 0; i < 8; i++) t.cur[i] += (t.goal[i] - t.cur[i]) * 0.4;
    if (t.found && !t.got && (now - t.lastSeen > (t.far ? 2600 : 1200) || (t.goal && !onScreen(t.goal, W, H)))) { t.found = false; t.chip.classList.remove('found'); }
    // sparkles along the outline
    if (t.alpha > 0.5 && t.cur && Math.random() < 0.6) {
      const q = toScreen(t.cur);
      const e = (Math.random() * 4) | 0;
      const k = Math.random();
      const x = q[e * 2] + (q[((e + 1) % 4) * 2] - q[e * 2]) * k;
      const y = q[e * 2 + 1] + (q[((e + 1) % 4) * 2 + 1] - q[e * 2 + 1]) * k;
      S.particles.push({ type: 'spark', x, y, vx: (Math.random() - 0.5) * dpr, vy: -Math.random() * 1.5 * dpr, life: 1, decay: 0.03, size: (1 + Math.random() * 2) * dpr, color: Math.random() < 0.3 ? '#fff' : t.color });
    }
  }

  if (hasFrame && R) R.draw(now, W, H, vw, vh, dpr);
  drawFX(dpr);
  placeLabels(dpr);
  updateHeat(anyVisible);
  $('#reticle').classList.toggle('off', anyVisible || !hasFrame);
}

function drawFX(dpr) {
  const W = fxCanvas.width, H = fxCanvas.height;
  fx.clearRect(0, 0, W, H);
  fx.lineCap = 'round';
  fx.lineJoin = 'round';
  for (const t of S.targets) {
    if (t.alpha < 0.02 || !t.cur) continue;
    const q = toScreen(t.cur);
    fx.globalAlpha = t.alpha;
    fx.strokeStyle = t.color;
    fx.shadowColor = t.color;
    fx.shadowBlur = 18 * dpr;
    fx.lineWidth = 4.5 * dpr;
    for (let i = 0; i < 4; i++) {
      const x = q[i * 2], y = q[i * 2 + 1];
      const nx = q[((i + 1) % 4) * 2], ny = q[((i + 1) % 4) * 2 + 1];
      const px = q[((i + 3) % 4) * 2], py = q[((i + 3) % 4) * 2 + 1];
      const L1 = Math.min(28 * dpr, Math.hypot(nx - x, ny - y) * 0.3);
      const L2 = Math.min(28 * dpr, Math.hypot(px - x, py - y) * 0.3);
      const d1 = Math.hypot(nx - x, ny - y) || 1, d2 = Math.hypot(px - x, py - y) || 1;
      fx.beginPath();
      fx.moveTo(x + (nx - x) / d1 * L1, y + (ny - y) / d1 * L1);
      fx.lineTo(x, y);
      fx.lineTo(x + (px - x) / d2 * L2, y + (py - y) / d2 * L2);
      fx.stroke();
    }
  }
  fx.shadowBlur = 0;
  const ps = S.particles;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.x += p.vx; p.y += p.vy;
    if (p.type === 'confetti') { p.vy += 0.35 * dpr; p.vx *= 0.985; p.rot += p.vr; } else { p.vx *= 0.96; p.vy *= 0.96; }
    p.life -= p.decay;
    if (p.life <= 0 || p.y > H + 40) { ps.splice(i, 1); continue; }
    fx.globalAlpha = Math.min(1, p.life * 1.5);
    fx.fillStyle = p.color;
    if (p.type === 'confetti') {
      fx.save();
      fx.translate(p.x, p.y);
      fx.rotate(p.rot);
      fx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * (0.4 + Math.abs(Math.sin(p.rot * 2))));
      fx.restore();
    } else {
      fx.shadowColor = p.color;
      fx.shadowBlur = 8 * dpr;
      fx.beginPath();
      fx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      fx.fill();
      fx.shadowBlur = 0;
    }
  }
  if (ps.length > 600) ps.splice(0, ps.length - 600);
  fx.globalAlpha = 1;
}

function placeLabels(dpr) {
  const vw = fxCanvas.width / dpr, vh = fxCanvas.height / dpr;
  const placed = [];
  const top0 = 70 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-t')) || 0);
  for (const t of S.targets) {
    const el = t.el;
    if (!el) continue;
    if (t.alpha < 0.02 || !t.cur || t.got) {
      if (el.style.opacity !== '0') { el.style.opacity = '0'; el.style.pointerEvents = 'none'; }
      continue;
    }
    const q = toScreen(t.cur).map((v) => v / dpr);
    const top = Math.min(q[1], q[3], q[5], q[7]);
    const cx = (q[0] + q[2] + q[4] + q[6]) / 4;
    const half = (el._w || (el._w = el.offsetWidth || 180)) / 2;
    const th = el._h || (el._h = el.offsetHeight || 34);
    const x = clamp(cx, half + 8, vw - half - 8);
    let y = clamp(top - 12, top0 + th, vh - 150);
    // Don't let tags pile on top of each other: bump this one above any it would overlap.
    for (let pass = 0; pass < 3; pass++) {
      const hit = placed.find((r) => x - half < r.x1 && x + half > r.x0 && y - th < r.y1 && y > r.y0);
      if (!hit) break;
      y = hit.y0 - 6 >= top0 + th ? hit.y0 - 6 : hit.y1 + th + 6;
    }
    placed.push({ x0: x - half - 4, x1: x + half + 4, y0: y - th, y1: y });
    el.style.opacity = t.alpha.toFixed(3);
    el.style.pointerEvents = t.alpha > 0.5 ? 'auto' : 'none';
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%) scale(${(0.8 + 0.2 * t.alpha).toFixed(3)})`;
  }
}

/* =========================================================
 * Renderer — WebGL2 shader: world in gray, targets in neon color
 * ======================================================= */
function hexRGB(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uVid;
uniform vec2 uRes, uVsz, uOff;
uniform float uScale, uT, uDpr, uSearch;
uniform vec2 uQ[16];
uniform vec3 uCol[4];
uniform float uA[4];
uniform int uN;
out vec4 o;

float sdQuad(vec2 p, int k) {
  float d = 1e5;
  for (int i = 0; i < 4; i++) {
    vec2 a = uQ[k * 4 + i];
    vec2 b = uQ[k * 4 + ((i + 1) & 3)];
    vec2 e = b - a;
    vec2 n = vec2(-e.y, e.x) / max(length(e), 1e-3);
    d = min(d, dot(p - a, n));
  }
  return d; // >0 inside, <0 outside (px)
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = (p - uOff) / (uVsz * uScale);
  vec3 c = texture(uVid, uv).rgb;
  float g = dot(c, vec3(0.299, 0.587, 0.114));

  // The rest of the world: dim, contrasty, cool-tinted grayscale with grain + vignette.
  vec3 world = vec3(pow(g, 1.1)) * 0.64 + vec3(0.03, 0.025, 0.035);
  world += (hash(floor(p / uDpr) + fract(uT) * 91.0) - 0.5) * 0.04;
  vec2 v = p / uRes - 0.5;
  world *= 1.0 - dot(v, v) * 1.1;

  vec3 col = world;
  vec3 glow = vec3(0.0);
  vec3 vivid = clamp(mix(vec3(g), c, 1.2) * 1.06, 0.0, 1.0);
  for (int k = 0; k < 4; k++) {
    if (k >= uN) break;
    if (uA[k] < 0.002) continue;
    float d = sdQuad(p, k);
    float inside = smoothstep(-1.5 * uDpr, 1.5 * uDpr, d) * uA[k];
    col = mix(col, vivid, inside);
    float pulse = 0.75 + 0.25 * sin(uT * 5.0 + float(k) * 1.7);
    float edge = exp(-abs(d) / (2.2 * uDpr));
    float halo = d < 0.0 ? exp(d / (34.0 * uDpr)) : 0.0;
    float shimmer = d > 0.0 ? exp(-d / (18.0 * uDpr)) * 0.18 : 0.0;
    glow += uCol[k] * (edge * 1.0 * pulse + halo * 0.3 + shimmer) * uA[k];
  }

  // Searching sweep: a violet scan beam that briefly reveals true color.
  float y = p.y / uRes.y;
  float s = fract(uT * 0.3) * 1.2 - 0.1;
  float band = exp(-pow((y - s) * uRes.y / (90.0 * uDpr), 2.0));
  float line = exp(-pow((y - s) * uRes.y / (1.6 * uDpr), 2.0));
  col = mix(col, c * 0.9, band * 0.35 * uSearch);
  col += vec3(0.8, 0.74, 1.0) * (band * 0.05 + line * 0.3) * uSearch;

  o = vec4(col + glow, 1.0);
}`;

const VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

function initRenderer() {
  const gl = glCanvas.getContext('webgl2', { antialias: false, alpha: false });
  if (!gl) return init2D();
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) {
    console.error('[ShelfFinder] shader', e);
    return null;
  }
  const vao = gl.createVertexArray();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const U = {};
  ['uVid', 'uRes', 'uVsz', 'uOff', 'uScale', 'uT', 'uDpr', 'uSearch', 'uQ', 'uCol', 'uA', 'uN'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
  const Q = new Float32Array(32), C = new Float32Array(12), A = new Float32Array(4);

  return {
    draw(now, W, H, vw, vh, dpr) {
      gl.viewport(0, 0, W, H);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (S.kind === 'camera' || S.texDirty) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, S.src);
        S.texDirty = false;
      }
      Q.fill(-1e4); A.fill(0);
      S.targets.forEach((t, k) => {
        if (t.cur) Q.set(toScreen(t.cur), k * 8);
        C.set(t.rgb, k * 3);
        A[k] = t.alpha;
      });
      const anyLocked = S.targets.some((t) => t.alpha > 0.5);
      gl.uniform1i(U.uVid, 0);
      gl.uniform2f(U.uRes, W, H);
      gl.uniform2f(U.uVsz, vw, vh);
      gl.uniform2f(U.uOff, view.ox, view.oy);
      gl.uniform1f(U.uScale, view.sc);
      gl.uniform1f(U.uT, now / 1000);
      gl.uniform1f(U.uDpr, dpr);
      gl.uniform1f(U.uSearch, anyLocked ? 0.15 : 1);
      gl.uniform2fv(U.uQ, Q);
      gl.uniform3fv(U.uCol, C);
      gl.uniform1fv(U.uA, A);
      gl.uniform1i(U.uN, S.targets.length);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

/** Fallback for browsers without WebGL2: canvas filters + clip paths. */
function init2D() {
  const ctx = glCanvas.getContext('2d');
  return {
    draw(now, W, H, vw, vh) {
      const { sc, ox, oy } = view;
      ctx.filter = 'grayscale(1) brightness(0.55) contrast(1.15)';
      ctx.drawImage(S.src, ox, oy, vw * sc, vh * sc);
      ctx.filter = 'saturate(1.35) brightness(1.08)';
      for (const t of S.targets) {
        if (t.alpha < 0.02 || !t.cur) continue;
        const q = toScreen(t.cur);
        ctx.save();
        ctx.globalAlpha = t.alpha;
        ctx.beginPath();
        ctx.moveTo(q[0], q[1]);
        for (let i = 1; i < 4; i++) ctx.lineTo(q[i * 2], q[i * 2 + 1]);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(S.src, ox, oy, vw * sc, vh * sc);
        ctx.restore();
      }
      ctx.filter = 'none';
    },
  };
}

/* =========================================================
 * Export / import
 * ======================================================= */
$('#exportBtn').onclick = () => {
  const blob = new Blob([JSON.stringify({ app: 'shelf-finder', version: 1, products }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `shelf-finder-catalog-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('#importInput').onchange = async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const list = (Array.isArray(data) ? data : data.products || []).filter(
      (p) => p && typeof p.name === 'string' && Array.isArray(p.photos) && p.photos.length && p.photos.every((u) => typeof u === 'string' && u.startsWith('data:image/')),
    );
    let added = 0;
    for (const p of list) {
      if (products.some((x) => x.id === p.id)) continue;
      products.push({ id: p.id || uid(), name: p.name.slice(0, 60), aisle: String(p.aisle || '').slice(0, 60), photos: p.photos.slice(0, 6), created: p.created || Date.now() });
      added++;
    }
    persist();
    renderGrid();
    toast(added ? `Imported ${added} product${added > 1 ? 's' : ''}` : 'Nothing new in that file');
  } catch {
    toast("That file isn't a Shelf Finder catalog");
  }
};

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#cropper').hidden) $('#cropper').hidden = true;
  else if ($('#sheet').classList.contains('show')) closeSheet();
  else if (S.on) closeScan();
});

renderGrid();

// Small hook for automated testing from the console.
window.shelfFinder = { startScan, usePhoto, get state() { return S; } };

/* =========================================================
 * Install to Home Screen (PWA)
 * ======================================================= */
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installEvt = null;

function showInstall() {
  if (isStandalone || localStorage.getItem('shelffinder.installDismissed')) return;
  if (!isIOS && !installEvt) return;
  $('#install').hidden = false;
  $('#installBtn').textContent = installEvt ? 'Install' : 'How?';
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; showInstall(); });
addEventListener('appinstalled', () => { $('#install').hidden = true; toast('Installed! Open Shelf Finder from your Home Screen'); });
$('#installX').onclick = () => { $('#install').hidden = true; localStorage.setItem('shelffinder.installDismissed', '1'); };
$('#installBtn').onclick = async () => {
  if (installEvt) {
    installEvt.prompt();
    const { outcome } = await installEvt.userChoice;
    if (outcome === 'accepted') $('#install').hidden = true;
    installEvt = null;
    return;
  }
  $('#howtoSteps').innerHTML = isIOS
    ? `<li>Open this page in <b>Safari</b>.</li>
       <li>Tap the <b>Share</b> button <span aria-hidden="true">(□↑)</span> in the toolbar.</li>
       <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
       <li>Launch Shelf Finder from its new icon. It opens full-screen.</li>`
    : `<li>Open your browser menu <b>⋮</b>.</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li>`;
  $('#actBg').classList.add('show');
  $('#howto').classList.add('show');
};
$('#howtoOk').onclick = closeActions;
if (isIOS) showInstall();

if ('serviceWorker' in navigator && window.isSecureContext) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
