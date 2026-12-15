/* Shelf Finder — detector worker.
 * Loads OpenCV.js, extracts AKAZE features from reference photos, and for each
 * frame it is handed finds every product via ratio-tested matches + RANSAC
 * homography. Slow-ish (a few Hz on phones) — tracker.js keeps the overlay
 * glued to the product between detections.
 */
const OPENCV_URL = 'https://docs.opencv.org/4.10.0/opencv.js';
const RATIO = 0.8;         // Lowe ratio test
const MIN_GOOD = 8;        // matches needed before trying a homography
const MIN_INLIERS = 7;     // RANSAC inliers needed to call it "found"
const STRONG = 25;         // this many inliers is trusted without the look check
const GX = 6, GY = 12;     // look check: grid of average colors compared with the reference photo
const MIN_LOOK = 0.7;      // ...and how alike they must be (correlation, -1..1; look-alikes scored ≤0.63 in tests)

let cv = null;
let DEBUG = false;
const dbg = [];
let detector = null;
let detectorName = '';
let matcher;
const targets = new Map(); // key -> { id, pts, des, w, h, n }
const queue = [];

try {
  self.importScripts(OPENCV_URL);
} catch (e) {
  postMessage({ type: 'error', message: 'Could not download the vision engine (are you offline?)' });
}

function boot() {
  return new Promise((resolve, reject) => {
    const c = self.cv;
    if (!c) return reject(new Error('OpenCV failed to load'));
    if (c.Mat) return resolve({ cv: c });
    let done = false;
    // Wrap in an object so a thenable Module is never adopted by the promise.
    const fin = (m) => { if (!done) { done = true; resolve({ cv: m && m.Mat ? m : self.cv }); } };
    if (typeof c.then === 'function') c.then((m) => fin(m));
    c.onRuntimeInitialized = () => fin(self.cv && self.cv.Mat ? self.cv : c);
    setTimeout(() => { if (!done) reject(new Error('Vision engine timed out')); }, 90000);
  });
}

function makeDetector() {
  try {
    const a = new cv.AKAZE();
    try { a.setThreshold(0.0008); } catch (e) { /* keep default */ }
    detectorName = 'akaze';
    return a;
  } catch (e) { /* fall back */ }
  detectorName = 'orb';
  try { return new cv.ORB(2000); } catch (e) { return new cv.ORB(); }
}

boot().then(({ cv: lib }) => {
  cv = lib;
  detector = makeDetector();
  matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
  postMessage({ type: 'ready', detector: detectorName });
  while (queue.length) handle(queue.shift());
}).catch((e) => postMessage({ type: 'error', message: String(e.message || e) }));

self.onmessage = (e) => {
  const m = e.data;
  if (!cv) {
    if (m.type === 'targets') { queue.length = 0; queue.push(m); }
    else if (m.type === 'frame') postMessage({ type: 'result', dets: [], warmth: {}, skipped: true, seq: m.seq });
    else if (m.type === 'probe') postMessage({ type: 'probe', token: m.token, n: null });
    return;
  }
  handle(m);
};

function handle(msg) {
  try {
    if (msg.type === 'debug') DEBUG = !!msg.on;
    else if (msg.type === 'targets') setTargets(msg.targets);
    else if (msg.type === 'frame') detect(msg.w, msg.h, msg.buf, msg.seq);
    else if (msg.type === 'probe') {
      const gray = toGray(msg.w, msg.h, msg.buf);
      const f = features(gray);
      gray.delete(); f.des.delete();
      postMessage({ type: 'probe', token: msg.token, n: f.n });
    }
  } catch (err) {
    if (msg.type === 'frame') postMessage({ type: 'result', dets: [], warmth: {}, error: String(err), seq: msg.seq });
    else if (msg.type === 'probe') postMessage({ type: 'probe', token: msg.token, n: null });
    else postMessage({ type: 'targetsReady', info: [], error: String(err) });
  }
}

function toGray(w, h, buf, keep) {
  const rgba = new cv.Mat(h, w, cv.CV_8UC4);
  rgba.data.set(new Uint8Array(buf));
  const gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  if (keep) keep.rgba = rgba; else rgba.delete();
  return gray;
}

/** A small "fingerprint" of an image: GX×GY cell colors, brightness-normalized, zero-mean. */
function lookOf(rgba) {
  const small = new cv.Mat();
  cv.resize(rgba, small, new cv.Size(GX, GY), 0, 0, cv.INTER_AREA);
  const d = small.data, v = new Float32Array(GX * GY * 3);
  let sum = 0;
  for (let i = 0, j = 0; i < GX * GY; i++) for (let c = 0; c < 3; c++, j++) { v[j] = d[i * 4 + c]; sum += v[j]; }
  small.delete();
  const mean = sum / v.length;
  let n = 0;
  for (let j = 0; j < v.length; j++) { v[j] = v[j] / (mean || 1) - 1; n += v[j] * v[j]; }
  n = Math.sqrt(n) || 1;
  for (let j = 0; j < v.length; j++) v[j] /= n;
  return v;
}

/** How much the frame region the homography points at looks like the reference (correlation). */
function lookScore(frameRgba, H, t) {
  // Warp the candidate back into the reference's frame at a modest size, then fingerprint it.
  const pw = 48, ph = Math.max(24, Math.round((48 * t.h) / t.w));
  const S = cv.matFromArray(3, 3, cv.CV_64F, [t.w / pw, 0, 0, 0, t.h / ph, 0, 0, 0, 1]);
  const M = new cv.Mat();
  const none = new cv.Mat();
  cv.gemm(H, S, 1, none, 0, M); // patch → reference → frame
  none.delete();
  const out = new cv.Mat();
  cv.warpPerspective(frameRgba, out, M, new cv.Size(pw, ph), cv.INTER_LINEAR | cv.WARP_INVERSE_MAP, cv.BORDER_REPLICATE);
  const v = lookOf(out);
  S.delete(); M.delete(); out.delete();
  let dot = 0;
  for (let j = 0; j < v.length; j++) dot += v[j] * t.look[j];
  return dot;
}

function features(gray) {
  const kp = new cv.KeyPointVector();
  const des = new cv.Mat();
  const none = new cv.Mat();
  detector.detectAndCompute(gray, none, kp, des);
  const n = kp.size();
  const pts = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const k = kp.get(i);
    pts[i * 2] = k.pt.x;
    pts[i * 2 + 1] = k.pt.y;
  }
  kp.delete(); none.delete();
  return { pts, des, n };
}

function setTargets(list) {
  const keep = new Set();
  const info = [];
  for (const t of list) {
    for (const img of t.images) {
      keep.add(img.key);
      if (!targets.has(img.key)) {
        const keep = {};
        const gray = toGray(img.w, img.h, img.buf, keep);
        const f = features(gray);
        gray.delete();
        const look = lookOf(keep.rgba);
        keep.rgba.delete();
        targets.set(img.key, { id: t.id, pts: f.pts, des: f.des, n: f.n, w: img.w, h: img.h, look });
      }
      info.push({ id: t.id, key: img.key, features: targets.get(img.key).n });
    }
  }
  for (const [key, t] of targets) {
    if (!keep.has(key)) { t.des.delete(); targets.delete(key); }
  }
  postMessage({ type: 'targetsReady', info });
}

function detect(w, h, buf, seq) {
  const t0 = performance.now();
  const keep = {};
  const gray = toGray(w, h, buf, keep);
  const f = features(gray);
  gray.delete();
  const frameRgba = keep.rgba;

  const best = new Map();
  const warmth = {};
  if (f.n >= 12 && targets.size) {
    for (const t of targets.values()) {
      if (t.n < 8) continue;
      const mm = new cv.DMatchVectorVector();
      matcher.knnMatch(t.des, f.des, mm, 2);
      const src = [];
      const dst = [];
      for (let i = 0; i < mm.size(); i++) {
        const pair = mm.get(i);
        if (pair.size() >= 2) {
          const a = pair.get(0);
          const b = pair.get(1);
          if (a.distance < RATIO * b.distance) {
            src.push(t.pts[a.queryIdx * 2], t.pts[a.queryIdx * 2 + 1]);
            dst.push(f.pts[a.trainIdx * 2], f.pts[a.trainIdx * 2 + 1]);
          }
        }
        pair.delete();
      }
      mm.delete();
      const good = src.length / 2;
      warmth[t.id] = Math.max(warmth[t.id] || 0, good);
      if (good < MIN_GOOD) continue;
      const det = homography(src, dst, good, t, w, h, frameRgba);
      if (det && (!best.has(t.id) || best.get(t.id).inliers < det.inliers)) best.set(t.id, det);
    }
  }
  f.des.delete();
  frameRgba.delete();
  postMessage({
    type: 'result', seq,
    dets: [...best.values()],
    debug: DEBUG ? dbg.splice(0) : undefined,
    warmth, features: f.n,
    ms: Math.round(performance.now() - t0),
  });
}

function homography(src, dst, good, t, w, h, frameRgba) {
  const s = cv.matFromArray(good, 1, cv.CV_32FC2, src);
  const d = cv.matFromArray(good, 1, cv.CV_32FC2, dst);
  const mask = new cv.Mat();
  const H = cv.findHomography(s, d, cv.RANSAC, 5, mask);
  let out = null;
  if (!H.empty()) {
    const inliers = cv.countNonZero(mask);
    if (inliers >= MIN_INLIERS && inliers / good >= 0.25) {
      const c = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, t.w, 0, t.w, t.h, 0, t.h]);
      const o = new cv.Mat();
      cv.perspectiveTransform(c, o, H);
      const q = Array.from(o.data32F);
      c.delete(); o.delete();
      if (validQuad(q, w, h)) {
        // Few matches can come from a shared brand logo on a look-alike product: check the whole label.
        const look = inliers >= STRONG ? 1 : lookScore(frameRgba, H, t);
        if (DEBUG) dbg.push({ id: t.id, inliers, look: Math.round(look * 100) / 100, corners: q });
        if (look >= MIN_LOOK) out = { id: t.id, corners: q, inliers, good, look };
      }
    }
  }
  s.delete(); d.delete(); mask.delete(); H.delete();
  return out;
}

function validQuad(q, w, h) {
  let sign = 0;
  let area = 0;
  const sides = [];
  for (let i = 0; i < 4; i++) {
    const ax = q[i * 2], ay = q[i * 2 + 1];
    const bx = q[((i + 1) % 4) * 2], by = q[((i + 1) % 4) * 2 + 1];
    const cx = q[((i + 2) % 4) * 2], cy = q[((i + 2) % 4) * 2 + 1];
    if (!isFinite(ax) || !isFinite(ay)) return false;
    if (ax < -0.5 * w || ax > 1.5 * w || ay < -0.5 * h || ay > 1.5 * h) return false;
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    const s = Math.sign(cross);
    if (s === 0 || (sign && s !== sign)) return false; // must be convex
    sign = s;
    area += ax * by - bx * ay;
    sides.push(Math.hypot(bx - ax, by - ay));
  }
  area = Math.abs(area) / 2;
  if (area < 0.0015 * w * h || area > 1.3 * w * h) return false;
  // Opposite sides should be roughly comparable (no wild perspective).
  if (Math.min(sides[0], sides[2]) / Math.max(sides[0], sides[2]) < 0.35) return false;
  if (Math.min(sides[1], sides[3]) / Math.max(sides[1], sides[3]) < 0.35) return false;
  return Math.min(...sides) / Math.max(...sides) > 0.12;
}
