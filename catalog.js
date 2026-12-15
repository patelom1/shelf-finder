/* Shelf Finder — real product lookup via Open Food Facts (open database, photos CC BY-SA).
 * Search by name or barcode, pull the front-of-package photo, and draw test shelves
 * from real products.
 */
const SEARCH = 'https://search.openfoodfacts.org/search';
const PRODUCT = 'https://world.openfoodfacts.org/api/v2/product/';
const FIELDS = 'code,product_name,brands,quantity,image_front_url';

/** Popular US grocery items: the one-tap starter set. */
export const STARTER = ['Cheerios', "Kellogg's Frosted Flakes", "Kellogg's Froot Loops", 'Tostitos chunky salsa', 'Folgers classic roast', 'Ritz crackers original'];
/** Curated test packs. Spice jars share a cap, logo and layout, so they're a tough look-alike test. */
const IMG = 'https://images.openfoodfacts.org/images/products/';
export const PACKS = {
  popular: {
    title: 'Popular groceries',
    blurb: 'Cheerios, Frosted Flakes, Froot Loops, Tostitos salsa, Folgers, Ritz',
    queries: STARTER,
  },
  mccormick: {
    title: 'McCormick spice rack',
    blurb: '12 classic McCormick jars: the hardest look-alike test',
    aisle: 'Spices & seasonings',
    items: [
      { name: 'McCormick Garlic Powder', code: '0052100006260', image: `${IMG}005/210/000/6260/front_en.26.400.jpg`, crop: [0, 0, 1, 1] },
      { name: 'McCormick Chili Powder', code: '0052100071084', image: `${IMG}005/210/007/1084/front_en.6.400.jpg`, crop: [0.2, 0, 0.62, 1] },
      { name: 'McCormick Crushed Red Pepper', code: '0052100038353', image: `${IMG}005/210/003/8353/front_en.3.400.jpg`, crop: [0.03, 0, 0.94, 1] },
      { name: 'McCormick Oregano Leaves', code: '05271618', image: `${IMG}000/000/527/1618/front_en.7.400.jpg`, crop: [0, 0, 1, 1] },
      { name: 'McCormick Ground Mustard', code: '0052100004464', image: `${IMG}005/210/000/4464/front_en.3.400.jpg`, crop: [0.3, 0.08, 0.58, 0.92] },
      { name: 'McCormick Garlic Salt', code: '0052100071176', image: `${IMG}005/210/007/1176/front_en.6.400.jpg`, crop: [0, 0, 1, 1] },
      { name: 'McCormick Onion Salt', code: '0052100006567', image: `${IMG}005/210/000/6567/front_da.4.400.jpg`, crop: [0.36, 0.1, 0.5, 0.86] },
      { name: 'McCormick Paprika', code: '0052100038315', image: `${IMG}005/210/003/8315/front_en.4.400.jpg`, crop: [0.18, 0, 0.67, 0.96] },
      { name: 'McCormick Celery Flakes', code: '0052100007069', image: `${IMG}005/210/000/7069/front_en.3.400.jpg`, crop: [0.18, 0, 0.67, 1] },
      { name: 'McCormick Stick Cinnamon', code: '05244216', image: `${IMG}000/000/524/4216/front_en.5.400.jpg`, crop: [0, 0, 1, 1] },
      { name: 'McCormick Minced Garlic', code: '0052100005966', image: `${IMG}005/210/000/5966/front_en.3.400.jpg`, crop: [0.2, 0.05, 0.7, 0.95] },
      { name: 'McCormick Taco Seasoning Mix (30% Less Sodium)', code: '0052100034942', image: `${IMG}005/210/003/4942/front_en.24.400.jpg`, crop: [0.12, 0.1, 0.78, 0.76] },
    ],
  },
};

/** Download + crop one curated pack item into a catalog photo (JPEG data URL). */
export async function packPhoto(item, { signal } = {}) {
  const res = await fetch(item.image, { signal });
  if (!res.ok) throw new Error(`Photo failed (${res.status})`);
  const img = await blobToImage(await res.blob());
  const [x, y, w, h] = item.crop;
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = Math.round(w * W); c.height = Math.round(h * H);
  c.getContext('2d').drawImage(img, x * W, y * H, w * W, h * H, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.9);
}

/** Extra real products used as look-alike neighbors on test shelves. */
export const DECOYS = ['Honey Nut Cheerios', 'Rice Krispies', 'Lucky Charms', 'Cinnamon Toast Crunch', 'Raisin Bran', 'Corn Flakes',
  'Cocoa Puffs', 'Honey Bunches of Oats', 'Special K', 'Pace salsa', 'Cheez-It', 'Goldfish crackers', 'Oreo', 'Maxwell House coffee'];

function tidy(s) {
  s = String(s || '').replace(/^xx:/, '').replace(/\s+/g, ' ').trim();
  if (/^[a-z0-9-]+$/.test(s)) {
    // tag form, e.g. "kellogg-s" -> "Kellogg's"
    s = s.replace(/-s\b/g, "'s").replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  } else if (s.length > 3 && (s === s.toUpperCase() || s.slice(1) === s.slice(1).toLowerCase())) {
    s = s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return s.replace(/'S\b/g, "'s").replace(/^\w/, (c) => c.toUpperCase());
}

/** "27.8 OZ (1 LB 11.8 OZ) 788 g" -> "27.8 OZ" */
function shortQty(q) {
  return String(q || '').replace(/\s+/g, ' ').trim().split(/[(/,]/)[0].replace(/\s+\d+(\.\d+)?\s*g$/i, '').trim().slice(0, 16);
}

function normalize(p) {
  const brands = Array.isArray(p.brands) ? p.brands : String(p.brands || '').split(',');
  const brand = brands.map(tidy).filter(Boolean)[0] || '';
  const name = tidy(p.product_name);
  return {
    code: p.code || '',
    name,
    brand,
    quantity: shortQty(p.quantity),
    image: p.image_front_url,
    imageFull: p.image_front_url.replace(/\.(\d+)\.jpg$/, '.full.jpg'),
    display: displayName(name, brand, shortQty(p.quantity)),
  };
}

export function displayName(name, brand, quantity) {
  const squash = (v) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
  const withBrand = brand && !squash(name).includes(squash(brand)) && brand.length < 22 && name.split(' ').length <= 2 ? `${brand} ${name}` : name;
  const qNum = (quantity.match(/[\d.]+/) || [''])[0];
  const showQty = quantity && !(qNum && name.includes(qNum));
  return (showQty ? `${withBrand} · ${quantity}` : withBrand).slice(0, 60);
}

/** Search US products by name, or look up a barcode (8–14 digits). */
export async function searchProducts(q, { signal, size = 24 } = {}) {
  q = q.trim();
  if (!q) return [];
  if (/^\d{8,14}$/.test(q)) {
    const p = await lookupBarcode(q, { signal });
    return p ? [p] : [];
  }
  const run = async (query) => {
    const url = `${SEARCH}?q=${encodeURIComponent(query)}&page_size=${size}&fields=${FIELDS}&sort_by=-unique_scans_n`;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Search failed (${res.status})`);
    return res.json();
  };
  let json = await run(`${q} countries:"en:united-states"`);
  // Nothing sold in the US? Fall back to a worldwide search.
  if (!(json.hits || []).some((p) => p.image_front_url)) json = await run(q);
  const seen = new Set();
  return (json.hits || [])
    .filter((p) => p.image_front_url && p.product_name)
    .map(normalize)
    .filter((p) => { const k = p.display.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

export async function lookupBarcode(code, { signal } = {}) {
  const res = await fetch(`${PRODUCT}${code}.json?fields=${FIELDS}`, { signal });
  if (!res.ok) return null;
  const json = await res.json();
  const p = json.product;
  if (!p || !p.image_front_url) return null;
  return normalize({ ...p, code });
}

/** Fetch a product photo as a same-origin Blob (so canvas pixels stay readable). */
export async function fetchPhoto(p, { signal } = {}) {
  // 400px is plenty: the detector works at 360px. Full-size is only a fallback.
  for (const url of [p.image, p.imageFull]) {
    try {
      const res = await fetch(url, { signal });
      if (res.ok) return await res.blob();
    } catch (e) { if (signal?.aborted) throw e; }
  }
  throw new Error('Could not download the product photo');
}

export async function blobToImage(blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  try { await img.decode(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  return img;
}

/** Downscale a product photo into a JPEG data URL for the catalog. */
export function toDataURL(img, max = 480) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.86);
}

/** Top search hit (with a photo) for a query, or null. */
export async function topHit(q) {
  try { return (await searchProducts(q, { size: 6 }))[0] || null; } catch { return null; }
}

function rng(seed) {
  let a = seed || 1;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Draw a store shelf from product images (null = empty facing). */
export function drawShelf(images, cols, W, H, seed = 1, { lighting = true } = {}) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const rows = Math.ceil(images.length / cols);
  const r = rng(seed);
  const rowH = H / rows;
  const pad = W * 0.014;
  const slotW = (W - pad * (cols + 1)) / cols;
  for (let row = 0; row < rows; row++) {
    const y0 = row * rowH;
    const g = x.createLinearGradient(0, y0, 0, y0 + rowH);
    g.addColorStop(0, '#cfc9bd'); g.addColorStop(1, '#e6e1d6');
    x.fillStyle = g; x.fillRect(0, y0, W, rowH);
    const lipH = rowH * 0.075;
    const lipY = y0 + rowH - lipH;
    for (let i = 0; i < cols; i++) {
      const img = images[row * cols + i];
      const sx = pad + i * (slotW + pad);
      if (img) {
        const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
        const maxH = (lipY - y0) - pad * 1.2;
        const s = Math.min(slotW / iw, maxH / ih) * (0.9 + r() * 0.1);
        const dw = iw * s, dh = ih * s;
        x.save();
        x.translate(sx + slotW / 2, lipY - dh / 2 - 1);
        x.rotate((r() - 0.5) * 0.05);
        if (lighting) x.filter = `brightness(${0.82 + r() * 0.2}) contrast(${0.95 + r() * 0.1})`;
        x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = pad; x.shadowOffsetY = pad * 0.3;
        x.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        x.restore();
      }
      // price tag
      x.fillStyle = '#7b7b84'; x.fillRect(sx - pad, lipY, slotW + pad * 2, lipH);
      x.fillStyle = '#fffbe6'; x.fillRect(sx + slotW * 0.28, lipY + lipH * 0.18, slotW * 0.44, lipH * 0.64);
      x.fillStyle = '#222'; x.font = `700 ${Math.round(lipH * 0.48)}px Arial`;
      x.fillText(`$${2 + Math.floor(r() * 6)}.${String(Math.floor(r() * 90) + 9).padStart(2, '0')}`, sx + slotW * 0.33, lipY + lipH * 0.66);
    }
  }
  return c;
}
