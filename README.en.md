[简体中文](README.md) | **English**

# Antipode 🌍

> Pick any point on Earth and find its antipode — the place directly on the other side. **If you dug straight down, where would you come out?**

> **Quality statement**: `89 automated tests passing` (48 unit + 24 animation smoke + 17 WebGL context-loss state machine) · `0.25° land-sea bitmask` (derived from Natural Earth 50m, 100% build-time consistency check) · `built-in database of 1,261 cities` (Chinese & pinyin search) · `three-tier graceful degradation` (WebGL context-loss recovery → 2D with dual tile sources → offline built-in data)

A showcase-grade 3D antipode visualizer: a photorealistic Earth (NASA Blue Marble satellite textures + cloud layer + night lights), atmospheric glow and starfield. Pick any location to see its antipode's coordinates, land/sea status, nearest city and fun facts — then play a three-stage "dive → through the core → break out" animation.

**Try it online**: https://d8a34e3552c74ce48c4209e390bd1a61.app.workbuddy.link (static hosting)

## ✨ Features

- **Photorealistic 3D Earth**: Blue Marble textures + clouds + night lights + atmospheric glow + starfield; drag to rotate, scroll/pinch to zoom, touch-friendly
- **Through-the-Earth animation**: three-stage camera journey (dive → core tunnel with rock layers, particles, speed lines and gravity flip → break-out), core milestone freeze + ground crack + shockwave ring; pausable / skippable / 0.5x–2x speed / interruptible, never blocks interaction
- **Four ways to locate**: place search (built-in 1,261-city database + Nominatim online enhancement), my location (browser geolocation + 4-source IP cross-validation with confidence levels), precise coordinates (decimal / DMS / hemisphere prefix), click on the globe
- **Land-Land badge**: 🏆 Land-Land jackpot (only ~18.8% of land areas worldwide have such a pairing) / 🥈 half land-half sea / 🌊 both at sea
- **Share card**: one-click canvas rendering of a 1080×1920 portrait data card (dual coordinates / land-sea / badge / distance)
- **Full antipode info**: dual coordinates (decimal + DMS), land/sea determination (0.25° bitmap derived from Natural Earth 50m), nearest city, reverse place lookup
- **Data panel**: chord length (≈12,742 km), great-circle distance (≈20,015 km), ~12h time difference, opposite seasons
- **Fun facts**: 71% of antipodes are in the ocean, the dateline, imaginary tunnels
- **Command HUD**: 3D/2D switch, status chips, feature dock (auto-rotate / link / labels / reset / fullscreen), day-night toggle, glowing antipode link
- **Mobile drawer**: info panel collapses into a right-edge handle + swipe drawer, keeping the globe unobstructed; auto-collapses while locating or playing the animation
- **Resilient rendering**: automatic WebGL context-loss recovery (8s window), permanent fallback to 2D if recovery fails; starts directly in Leaflet 2D (AMap / OSM dual layers) when WebGL is unavailable — core features never lost
- **Share links**: one-click `?lat=&lon=` links; remembers your last location (localStorage)
- **Offline-first**: everything built in except map tiles and online place-name enhancement; network failures degrade gracefully

## 🚀 Usage

### Option 1: Online

Open the link above in any modern browser (Chrome / Edge / Firefox / Safari from the last two years or so), desktop or mobile.

### Option 2: Run locally

Double-click `dist/index.html` (single self-contained file), or open `src/index.html` for the debug version.

### Option 3: Self-host

1. The repository includes build output in `dist/`
2. Upload the `dist/` directory to any static host (GitHub Pages / Cloudflare Pages / Gitee Pages etc.): branch `master`, directory `dist`, force HTTPS

## 🛠 Development

```bash
node --version        # Node ≥ 18 required

npm run test          # tests (antipode math / distances / DMS / land-sea / city DB / coord parsing / IP location / context-loss state machine / animation smoke)
npm run build:data    # data pipeline: NE GeoJSON → land-sea bitmap + city DB (with 100% consistency check)
npm run build         # build single-file output dist/index.html
```

Project layout:

```
src/
  index.html          page shell (debug version, opens via file://)
  main.js             assembly entry (renderer choice / drawer / HUD / animation wiring)
  app/                app modules (GeoModule / DataModule / LocationModule / Render3D / Render2D / AnimModule / UIModule)
  data/               build-generated: land-sea bitmap + city DB (do not edit by hand)
  vendor/             third-party libraries (three.js r148 / leaflet 1.9.4, bundled locally)
  assets/             earth textures (Blue Marble 4K / clouds / night lights / starfield)
tools/
  build-data.mjs      data pipeline script
  build.mjs           single-file build script
test/                 unit tests + animation smoke test + context-loss state machine test
```

## 💬 Feedback

Found a bug or something odd? Please [open an issue](https://gitee.com/freya-tong/antipode/issues/new) (template included — device + steps to reproduce is plenty).

## 📊 Data Sources & Licenses

| Data | Source | License |
|------|--------|---------|
| Land-sea bitmap / city DB | Natural Earth 50m / 110m | Public domain |
| Earth textures | NASA Blue Marble (turban/webgl-earth mirror) | Public domain |
| Map tiles | AMap / OpenStreetMap | Respective terms |
| Online geocoding | OpenStreetMap Nominatim | ODbL (1 req/s usage policy respected) |
| 3D engine | three.js r148 | MIT |
| 2D maps | Leaflet 1.9.4 | BSD-2-Clause |

## 🗺 Roadmap

- [x] Stage 0: data pipeline (land-sea bitmap + city DB + validation)
- [x] Stage 1: photorealistic 3D Earth (clouds / night lights / starfield)
- [x] Stage 2: full location suite (incl. 4-source IP cross-validation)
- [x] Stage 4: through-the-Earth animation (pausable / skippable / speed control / interruptible)
- [x] Stage 5: 2D fallback mode (incl. WebGL context-loss self-recovery)
- [x] Stage 6: share links / location memory / fun facts
- [x] Stage 7: single-file build + static hosting
- [x] Command HUD (3D/2D switch / status chips / dock / glowing link)
- [x] Mobile drawer info panel
- [x] Finishing pack: core milestone freeze / ground crack + shockwave / tunnel speed lines / land-land badge / share card
- [ ] Stage 8: acceptance testing wrap-up & deployment consolidation
- [ ] P2: bilingual UI / sound effects / cross-section mode

Detailed planning (Chinese): [项目方案书.md](项目方案书.md) · Changelog: [CHANGELOG.md](CHANGELOG.md)
