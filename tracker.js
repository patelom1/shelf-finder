/* Shelf Finder — tracker worker.
 * Runs every frame. Once the detector finds a product (in some earlier frame),
 * it seeds a track here: we pick corner features inside the product's outline
 * and follow them with pyramidal Lucas–Kanade optical flow, re-fitting a
 * homography each frame so the outline sticks to the package while you move.
 * Frames are kept in a short ring buffer so a seed from an older frame can
 * "catch up" to the present.
 */
const OPENCV_URL = 'https://docs.opencv.org/4.10.0/opencv.js';
const RING = 100;          // frames kept (~2 s): detection on a phone can take well over a second
const MIN_PTS = 8;

let cv = null;
let winSize, criteria;
const frames = new Map(); // seq -> gray Mat
let dims = '';
const tracks = new Map(); // id -> { pts: number[], quad: number[], seq }

try { self.importScripts(OPENCV_URL); } catch (e) { postMessage({ type: 'error', message: 'offline' }); }

function boot() {
  return new Promise((resolve, reject) => {
    const c = self.cv;
    if (!c) return reject(new Error('OpenCV failed to load'));
    if (c.Mat) return resolve({ cv: c });
    let done = false;
    const fin = (m) => { if (!done) { done = true; resolve({ cv: m && m.Mat ? m : self.cv }); } };
    if (typeof c.then === 'function') c.then((m) => fin(m));
    c.onRuntimeInitialized = () => fin(self.cv && self.cv.Mat ? self.cv : c);
    setTimeout(() => { if (!done) reject(new Error('timeout')); }, 90000);
  });
}

boot().then(({ cv: lib }) => {
  cv = lib;
  winSize = new cv.Size(21, 21);
  criteria = new cv.TermCriteria(cv.TERM_CRITERIA_EPS | cv.TERM_CRITERIA_COUNT, 20, 0.03);
  postMessage({ type: 'ready' });
}).catch((e) => postMessage({ type: 'error', message: String(e.message || e) }));

self.onmessage = (e) => {
  const m = e.data;
  if (!cv) { if (m.type === 'frame') postMessage({ type: 'tracks', seq: m.seq, tracks: [], lost: [] }); return; }
  try {
    if (m.type === 'frame') onFrame(m);
    else if (m.type === 'seed') onSeed(m);
    else if (m.type === 'drop') tracks.delete(m.id);
    else if (m.type === 'clear') { tracks.clear(); clearFrames(); }
  } catch (err) {
    if (m.type === 'frame') postMessage({ type: 'tracks', seq: m.seq, tracks: [], lost: [], error: String(err) });
  }
};

function clearFrames() {
  for (const g of frames.values()) g.delete();
  frames.clear();
}

function onFrame({ seq, w, h, buf }) {
  const key = w + 'x' + h;
  if (key !== dims) { dims = key; clearFrames(); tracks.clear(); }
  const rgba = new cv.Mat(h, w, cv.CV_8UC4);
  rgba.data.set(new Uint8Array(buf));
  const gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  rgba.delete();
  frames.set(seq, gray);
  while (frames.size > RING) {
    const oldest = frames.keys().next().value;
    frames.get(oldest).delete();
    frames.delete(oldest);
  }
  const lost = [];
  for (const [id, t] of tracks) {
    if (t.seq >= seq) continue;
    if (!step(t, frames.get(t.seq), gray, seq, w, h)) { tracks.delete(id); lost.push(id); }
  }
  postMessage({ type: 'tracks', seq, tracks: [...tracks].map(([id, t]) => ({ id, quad: t.quad, n: t.pts.length / 2 })), lost });
}

function onSeed({ id, seq, quad }) {
  const base = frames.get(seq);
  if (!base) return;
  const pts = pickPoints(base, quad);
  if (pts.length / 2 < MIN_PTS) return;
  const t = { pts, quad: quad.slice(), seq };
  // Catch up to the present in at most ~12 hops (skipping frames keeps this fast; optical flow
  // copes with the bigger jumps), always ending on the newest frame.
  const [w, h] = dims.split('x').map(Number);
  const newer = [...frames.keys()].filter((k) => k > seq).sort((a, b) => a - b);
  const stride = Math.max(1, Math.ceil(newer.length / 12));
  for (let i = stride - 1; i < newer.length + stride - 1; i += stride) {
    const s = newer[Math.min(i, newer.length - 1)];
    if (s <= t.seq) continue;
    if (!step(t, frames.get(t.seq), frames.get(s), s, w, h)) return;
  }
  tracks.set(id, t);
}

function inside(q, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const ax = q[i * 2], ay = q[i * 2 + 1];
    const bx = q[((i + 1) % 4) * 2], by = q[((i + 1) % 4) * 2 + 1];
    const s = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (s === 0) continue;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/** Shrink the quad 8% toward its center so we don't track the shelf behind it. */
function shrink(q, f = 0.08) {
  const cx = (q[0] + q[2] + q[4] + q[6]) / 4;
  const cy = (q[1] + q[3] + q[5] + q[7]) / 4;
  return q.map((v, i) => (i % 2 ? v + (cy - v) * f : v + (cx - v) * f));
}

function pickPoints(gray, quad, max = 90) {
  const q = shrink(quad);
  const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const x1 = Math.min(gray.cols, Math.ceil(Math.max(...xs))), y1 = Math.min(gray.rows, Math.ceil(Math.max(...ys)));
  if (x1 - x0 < 8 || y1 - y0 < 8) return [];
  const roi = gray.roi(new cv.Rect(x0, y0, x1 - x0, y1 - y0));
  const corners = new cv.Mat();
  const none = new cv.Mat();
  cv.goodFeaturesToTrack(roi, corners, max, 0.01, 4, none, 3);
  const out = [];
  const d = corners.data32F;
  for (let i = 0; i < corners.rows; i++) {
    const x = d[i * 2] + x0, y = d[i * 2 + 1] + y0;
    if (inside(q, x, y)) out.push(x, y);
  }
  roi.delete(); corners.delete(); none.delete();
  return out;
}

function step(t, prev, cur, seq, w, h) {
  if (!prev || !cur) return false;
  const n = t.pts.length / 2;
  if (n < MIN_PTS) return false;
  const p0 = cv.matFromArray(n, 1, cv.CV_32FC2, t.pts);
  const p1 = new cv.Mat(), st = new cv.Mat(), err = new cv.Mat();
  const pb = new cv.Mat(), st2 = new cv.Mat(), err2 = new cv.Mat();
  cv.calcOpticalFlowPyrLK(prev, cur, p0, p1, st, err, winSize, 3, criteria);
  cv.calcOpticalFlowPyrLK(cur, prev, p1, pb, st2, err2, winSize, 3, criteria);
  const src = [], dst = [];
  const a = p0.data32F, b = p1.data32F, c = pb.data32F;
  for (let i = 0; i < n; i++) {
    if (!st.data[i] || !st2.data[i]) continue;
    if (Math.hypot(a[i * 2] - c[i * 2], a[i * 2 + 1] - c[i * 2 + 1]) > 1.0) continue; // forward-backward check
    src.push(a[i * 2], a[i * 2 + 1]);
    dst.push(b[i * 2], b[i * 2 + 1]);
  }
  [p0, p1, st, err, pb, st2, err2].forEach((m) => m.delete());
  const good = src.length / 2;
  if (good < MIN_PTS) return false;

  const S = cv.matFromArray(good, 1, cv.CV_32FC2, src);
  const D = cv.matFromArray(good, 1, cv.CV_32FC2, dst);
  const mask = new cv.Mat();
  const H = cv.findHomography(S, D, cv.RANSAC, 3, mask);
  let ok = false;
  if (!H.empty()) {
    const keep = [];
    for (let i = 0; i < good; i++) if (mask.data[i]) keep.push(dst[i * 2], dst[i * 2 + 1]);
    if (keep.length / 2 >= MIN_PTS) {
      const qc = cv.matFromArray(4, 1, cv.CV_32FC2, t.quad);
      const qo = new cv.Mat();
      cv.perspectiveTransform(qc, qo, H);
      const q = Array.from(qo.data32F);
      qc.delete(); qo.delete();
      if (sane(q, t.quad, w, h)) {
        t.quad = q;
        t.pts = keep;
        t.seq = seq;
        ok = true;
        if (keep.length / 2 < 25) {
          const fresh = pickPoints(cur, q, 60);
          if (fresh.length / 2 > keep.length / 2) t.pts = fresh;
        }
      }
    }
  }
  S.delete(); D.delete(); mask.delete(); H.delete();
  return ok;
}

function area(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; a += q[i * 2] * q[j * 2 + 1] - q[j * 2] * q[i * 2 + 1]; }
  return Math.abs(a) / 2;
}
function sane(q, prev, w, h) {
  if (q.some((v) => !isFinite(v))) return false;
  const a = area(q), pa = area(prev);
  if (a < 0.001 * w * h || a / pa > 1.6 || a / pa < 0.6) return false; // no sudden scale jumps
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const ax = q[i * 2], ay = q[i * 2 + 1];
    const bx = q[((i + 1) % 4) * 2], by = q[((i + 1) % 4) * 2 + 1];
    const cx = q[((i + 2) % 4) * 2], cy = q[((i + 2) % 4) * 2 + 1];
    const s = Math.sign((bx - ax) * (cy - by) - (by - ay) * (cx - bx));
    if (!s || (sign && s !== sign)) return false;
    sign = s;
  }
  const cx = (q[0] + q[4]) / 2, cy = (q[1] + q[5]) / 2;
  return cx > -0.2 * w && cx < 1.2 * w && cy > -0.2 * h && cy < 1.2 * h;
}
