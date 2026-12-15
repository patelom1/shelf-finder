# Shelf Finder

A phone app (installable PWA). Point your camera down an aisle: everything goes gray except the product you're looking for, which lights up in neon color.

## Getting it on your phone

Phones only allow camera access over **HTTPS**, so the folder has to be hosted somewhere secure. Any static host works:
- **Netlify Drop:** drag this folder onto app.netlify.com/drop
- **GitHub Pages:** push the folder to a repo and turn on Pages
- **Quick test from your laptop:** `python3 -m http.server 8765`, then `cloudflared tunnel --url http://localhost:8765`

Then on the phone:
- **iPhone:** open the link in Safari → Share → **Add to Home Screen**
- **Android:** Chrome shows an **Install** prompt (or ⋮ → Install app)

Once installed it opens full-screen with no browser bars, locks to portrait, and caches everything (including the 10 MB vision engine), so weak store Wi-Fi isn't a problem.

## Using it
- **＋ Add** (tab bar): **search a real product** by name or barcode (from Open Food Facts, a free open grocery database) and tap it, and its package photo becomes the reference. Or photograph the box yourself and crop it tight. Doing both works best.
- **Test packs** (empty screen or footer):
  - **McCormick spice rack:** 12 real jars (Garlic Powder, Garlic Salt, Minced Garlic, Chili Powder, Paprika, Oregano, …). The garlic trio goes onto the hunt list, which makes it the toughest look-alike test.
  - **Popular groceries:** Cheerios, Frosted Flakes, Froot Loops, Tostitos salsa, Folgers, Ritz.
- **Scan a whole section from across the aisle.** Hold still on each section for a few seconds. The scanner checks the whole picture and also zoomed-in pieces of it at full camera resolution, so products only ~4–5% of the screen width (a spice jar from across the aisle) can be found. A label check stops look-alikes with the same logo from lighting up. The **1×/2×** button zooms the camera on phones that support it, for even farther.
- **Tap a product** to find it right away.
- **＋ on a product** adds it to the hunt list (up to 4). The **big camera button** then hunts for all of them at once, each in its own color.
- **Long-press a product** for more: add a photo angle, delete it, and so on.
- In the scanner, **tap the glowing tag** once the item is in your cart.

## Local development
```bash
python3 -m http.server 8765   # http://localhost:8765. The webcam works on localhost.
```
The image button in the scanner offers a **virtual shelf** (your products mixed with real look-alike neighbors) or any shelf photo. `shelf.html` (or `shelf.html?pack=mccormick` for spices) is a full-screen test shelf of real products to show on a laptop/TV or print, so you can point the phone at it.

## How it works

| File | Job |
|---|---|
| `app.js` | UI, catalog (localStorage), camera, WebGL shader (gray world + color inside product outlines), hunt mode, haptics/sounds/confetti, install prompt |
| `worker.js` | **Detector** (OpenCV.js AKAZE + RANSAC homography + a label-color check). Finds each product in a frame or a zoomed tile |
| `tracker.js` | **Tracker** (Lucas–Kanade optical flow). Runs every frame and keeps the outline glued to the package between detections |
| `catalog.js` | Real product search/barcode lookup (Open Food Facts), photo download, test-shelf drawing |
| `shelf.html` | Full-screen test shelf of real products |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installable app + offline cache |

Product data and photos come from [Open Food Facts](https://world.openfoodfacts.org) (ODbL / CC BY-SA). Only the search text is sent to them.
