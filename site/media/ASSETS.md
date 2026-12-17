# Shutta site assets

All paths are relative to /Users/marcomargittai/Developer/shutta/site/media/ (logos: /Users/marcomargittai/Developer/shutta/site/assets/logos/).
Total site/media size: about 13 MB (limit 25 MB). site/media/raw/ was deleted.

## 1. Palette (from the Tunnelvision "Ad breakdowns" page)

Source: board `~/Documents/Shutta/boards/tunnelvision.json`, page "Ad breakdowns" (`references`), 20 ad films, 585 shot frames. The shot frame JPGs are iCloud dataless, so I did not download them. Instead I sampled 2 frames (at 30% and 70%) from each of the 20 whole-film mp4s of the breakdowns (local files in `media/tunnelvision/films/`), 40 frames in all, and clustered the pixels (k-means, 7 clusters).

| Role | Hex | Share |
|---|---|---|
| Deep shadow (blue-black) | #090B0E | 45% |
| Shadow lift | #252E36 | 17% |
| Steel mid | #4A5E6E | 12% |
| Cool grey mid-high | #85929B | 9% |
| Highlight (silver, cool) | #CACDCC | 11% |
| Accent: rust red | #6A2923 | 4% |
| Accent: ember orange | #E97643 | 1.4% (footage only, not for site UI) |

Measured: shadows average rgb(5,6,9), mids rgb(41,41,47), highlights rgb(161,166,169), top 2% rgb(231,229,229). Mean saturation 0.40.

Look in words: very dark, blue-black shadows that are crushed but not clipped, steel-blue mids, cool silver highlights that never go pure white, and rare warm accents (rust, ember orange, skin) that pop against the cold field. Moody, high contrast, slightly desaturated, night-time.

Site UI note: the orange and rust are footage colours only. No pink in the UI. Suggested UI neutrals from this palette: #090B0E (bg), #252E36 (surface), #4A5E6E (muted), #85929B (secondary text), #CACDCC (text).

ffmpeg grade (this is what every clip below went through; neutral footage in, Tunnelvision look out):

```
curves=r='0/0 0.25/0.21 0.75/0.77 1/0.96':g='0/0 0.25/0.23 0.75/0.77 1/0.97':b='0/0.03 0.25/0.28 0.75/0.78 1/1',colorbalance=bs=0.08:gs=0.02:rs=-0.05:rm=-0.01:bm=0.04:rh=0.02,eq=contrast=1.1:saturation=0.82:gamma=0.92
```

Also saved in /private/tmp/claude-501/grade.txt (scratch; may be cleared).

## 2. Clips (all graded, H.264, 1280x720, crf 26, no audio, faststart; poster JPG next to each)

Source and license for all: Mixkit (mixkit.co), "Mixkit Stock Video Free License": free for commercial or personal use, no attribution required (the item page says "free stock video clip for commercial or personal use"; licence terms at https://mixkit.co/license/#videoFree). Do not resell the clips as stand-alone files. Downloaded the 1080p/720p files, not 4K.

| File (+ poster .jpg) | Shows | Shot type | Length | Source page |
|---|---|---|---|---|
| night-drive.mp4 | POV inside a car driving at night, teal dusk through the windshield | wide, moving, interior | 6 s | https://mixkit.co/free-stock-video/taking-a-long-drive-at-night-27717/ |
| hand-light.mp4 | Hand in the dark catching a coloured light beam | close, detail | 5 s | https://mixkit.co/free-stock-video/hand-of-a-person-in-the-dark-through-colored-lights-3916/ |
| sunset-sea.mp4 | Orange sunset over calm water | wide, static | 5 s | https://mixkit.co/free-stock-video/stunning-sunset-seen-from-the-sea-4119/ |
| city-aerial.mp4 | Aerial over a lit downtown at night | wide, aerial moving | 6 s | https://mixkit.co/free-stock-video/aerial-shot-of-a-city-at-night-42342/ |
| woman-car.mp4 | Woman in sunglasses inside a sports car, blue and red light | medium, portrait | 6 s | https://mixkit.co/free-stock-video/portrait-of-a-stylish-woman-inside-a-sports-car-44547/ |
| desert-van.mp4 | White van kicking up dust across a desert flat | wide, aerial tracking | 6 s | https://mixkit.co/free-stock-video/white-van-crossing-a-desert-in-an-aerial-shot-44621/ |
| bokeh.mp4 | Out-of-focus car lights, big bokeh | abstract detail | 5 s | https://mixkit.co/free-stock-video/car-lights-at-night-in-an-out-of-focus-video-44673/ |
| motorcyclist.mp4 | Lone rider on a highway at dusk | wide, long lens | 5 s | https://mixkit.co/free-stock-video/lone-motorcyclist-driving-down-the-highway-at-night-46005/ |
| eye.mp4 | Extreme close-up of a blue eye | extreme close | 5 s | https://mixkit.co/free-stock-video/close-up-of-a-blue-eye-46741/ |
| night-street.mp4 | Neon night street, scooters in front, cars behind, shallow depth | medium, shallow focus | 6 s | https://mixkit.co/free-stock-video/city-street-traffic-by-night-6754/ |

Direct files (for the record): https://assets.mixkit.co/videos/<id>/<id>-1080.mp4 (or -720), ids 27717, 3916, 4119, 42342, 44547, 44621, 44673, 46005, 46741, 6754.

## 3. The film: film.mp4

1280x720, 24 fps, 16.4 s, no audio, about 2.7 MB, cut from 8 of the graded clips (each starts 0.5 s into its clip). The site shows this one being broken down into shots. Shot frames are 960 px wide JPGs taken 0.4 s into each cut.

| # | Cut start | Cut end | Length | Clip | Shot frame |
|---|---|---|---|---|---|
| 1 | 0.0 | 1.8 | 1.8 | eye (extreme close) | shots/shot-1.jpg |
| 2 | 1.8 | 4.0 | 2.2 | city-aerial (wide aerial) | shots/shot-2.jpg |
| 3 | 4.0 | 6.0 | 2.0 | night-street (medium, shallow) | shots/shot-3.jpg |
| 4 | 6.0 | 7.6 | 1.6 | bokeh (abstract detail) | shots/shot-4.jpg |
| 5 | 7.6 | 9.8 | 2.2 | woman-car (portrait) | shots/shot-5.jpg |
| 6 | 9.8 | 11.6 | 1.8 | hand-light (close detail) | shots/shot-6.jpg |
| 7 | 11.6 | 14.0 | 2.4 | desert-van (wide tracking) | shots/shot-7.jpg |
| 8 | 14.0 | 16.4 | 2.4 | sunset-sea (wide, warm end) | shots/shot-8.jpg |

Cut times in seconds for code: [0, 1.8, 4.0, 6.0, 7.6, 9.8, 11.6, 14.0, 16.4]. Unused extra clips: night-drive.mp4, motorcyclist.mp4.

film-sm.mp4: the same film at 640x360, crf 30, about 0.55 MB. site.js plays it on phones (data-src-sm) instead of film.mp4.

## 4. Logos (in /Users/marcomargittai/Developer/shutta/site/assets/logos/)

Dark-background use: the `-white.svg` versions. Each SVG is a single flat fill, so recolour only if the brand allows it (see rules). These are not licensed to the site; they are for factual "works with" references.

| Brand | File(s) | Source | Rule |
|---|---|---|---|
| Claude (mark) | claude-mark.svg (black), claude-mark-white.svg, claude-mark-brand.svg (#D97757) | simple-icons on cdn.jsdelivr.net: https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/claude.svg | Anthropic brand: use the Claude mark in its own colour (#D97757) or a single flat black/white; do not distort or restyle. Do not imply endorsement. |
| Claude (wordmark) | claude-wordmark.svg (black), claude-wordmark-white.svg | Inline SVG from https://claude.com/ (the site header wordmark, viewBox 573x125) | Flat black or white only; do not recolour, outline or animate. Anthropic's guidelines: do not imply partnership or endorsement. |
| ElevenLabs | elevenlabs.svg, elevenlabs-white.svg (the two-bar II mark only, no wordmark) | simple-icons: https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/elevenlabs.svg | Monochrome only; use white on dark. Not fetched from their press kit (mark only). |
| Higgsfield | higgsfield.png (192x192 app icon, lime tile with black glyph, RGBA) | https://higgsfield.ai/icon.png (their site icon) | Official raster only, keep the tile as is; do not recolour. No SVG available (the site glyph is an animated mask); no wordmark file found. |
| Cosmos | cosmos.svg (black), cosmos-white.svg (wordmark, viewBox 89x15) | Inline SVG in the site header of https://www.cosmos.so/ | Wordmark only; flat black or white, do not recolour. |
| Pinterest | pinterest.svg, pinterest-white.svg (P mark) | simple-icons: https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/pinterest.svg | Pinterest brand: the P mark in Pinterest red #E60023 or flat black/white; no pink tinting. Use flat white on dark. |
| Cursor | cursor.svg, cursor-white.svg (cube mark) | simple-icons: https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/cursor.svg | Monochrome; flat white on dark; do not recolour. |

Not found as separate files: Higgsfield wordmark, Cursor/ElevenLabs/Pinterest wordmarks (simple-icons has marks only).

## 5. Signature (in /Users/marcomargittai/Developer/shutta/site/assets/)

signature.svg: Marco's signature, traced from signature-src.webp (his own ink, flattened onto white, cropped, potrace) plus eight centerline pen strokes in a mask for the write-on animation. signature-src.webp is the source only; do not deploy it.

## 5. App captures (round 5): media/app/

Real captures of Shutta (installed build of 17 Dec 2026, dark theme) on a demo board "Night ride" made only from the Mixkit clips above (section 2): never Marco's own boards. Captured without touching the user's app: Shutta's own server run under plain Node on a scratch data folder, shown in a hidden Electron window at 1440x900, 2x, driven over the DevTools protocol (screenshots and screencast frames, turned into video with their real timing).

| File | What it shows | Size |
|---|---|---|
| board-to-film.mp4 (+ .jpg poster, -sm.mp4 for phones) | 15 s: the board, a double-click on a shot, the cards fly into a timeline, the film plays on the board, Esc, they fly home | 1440x868, 0.9 MB (phone 0.24 MB) |
| board.jpg | The Night ride section (8 shots) and the Look section (4 references, 4 swatches), cropped | 2240x660 |
| edit-mode.jpg | Night ride playing as a film on the board, timeline under it, Look dimmed beside it | 2240x1244 |
| pen.mp4 (+ pen-start.jpg poster, pen.jpg) | The living pen picked up from its corner circles a picture; the pill "Describe the change", Run (pen.jpg: with "Make this one at dusk, rain on the road" typed in) | 1200x920, 0.3 MB |
| editor.jpg | The picture editor open on a picture (Replace, Retouch, Relight, Select, Adjust sliders) | 1400x1240 |

To redo them after the app changes, rebuild the demo board and capture again; the coded animations (Make, Take any film apart) live in index.html, home.css and home.js. media/film.mp4 and film-sm.mp4 are no longer used by the homepage.
