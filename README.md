# Nightward — Calm Defence for Busy Teams

A single-file, three-section landing page for **Nightward**, a fictional cybersecurity company. Concept: "security sold as comfort."

Live: `index.html` is fully self-contained — inline CSS, inline JS, Inter font embedded as base64, Lenis 1.1.13 smooth-scroll inlined. No build step, no framework, no npm install. Just open the file or serve the directory.

## What's inside

- **Hero** — thick indigo frame around a pale stage, two MAGI-2 looping videos crossfaded seamlessly (custom frame-accurate loop-pair logic, no visible seam), notched tabs + concave fillets, a logo mark, nav pill, language/connect pills, and a "Crazy mode" toggle.
- **Partners** — an infinite constant-speed logo marquee (5 invented partners, each a custom inline SVG mark) plus a slide-in title sequence.
- **Services** — three cards with a crossfade hover/tap reveal (dark → butter), each with a **live WebGL-rendered icon** chroma-keyed out of a shared icon-sheet video using a difference-matting fragment shader (the icon sits correctly on both the dark and butter card faces, live, with no static image once loaded).

## Motion details

- All entrance animations (title slides, card rises) are built from **measured per-frame step arrays** turned into linear WAAPI keyframes — not generic easing curves.
- `prefers-reduced-motion: reduce` fully disables Lenis, the marquee, entrances and video playback (seeks to frame 0 and draws once).
- A deterministic `window.__loops.seekPhase(p)` hook is exposed for frame-accurate recording/screenshotting.

## Assets

Hero and icon-sheet video/poster assets are loaded directly from their original CDN (CloudFront + Higgs image proxy) URLs — never re-hosted or re-encoded, per the brief.

## Running locally

```bash
python3 -m http.server 8000
# open http://127.0.0.1:8000/
```
