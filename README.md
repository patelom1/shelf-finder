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
- **Home** is a calm welcome screen with **Your list** (up to 4 items) and a big **Start scanning** button. Nothing scans until you tap it.
- **Products** (tab bar) is your library. Tap **＋** on a product to put it on your list, tap its photo to find just that one now, and long-press for more (another photo angle, delete).
- **Add a product**: search a real product by name or barcode (Open Food Facts) and its package photo becomes the reference, or photograph the box yourself and crop it tight. Doing both works best.
- **Test packs**: **McCormick spice rack** (12 real jars; the 3 garlics go on your list as a look-alike test) or **Popular groceries**.
- **Just keep walking.** While the phone moves, the scanner checks the whole view back-to-back and the tracker keeps each outline glued to its product. Items that scroll off the screen let go.
- **Scan a whole section from across the aisle** by holding still for a few seconds. When the view settles, the scanner also checks zoomed-in pieces of the full camera image, so products only ~4–5% of the screen width can be found. A label check stops look-alikes with the same logo from lighting up. **1×/2×** zooms the camera on phones that support it.
- In the scanner, **tap the tag** once the item is in your cart.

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
