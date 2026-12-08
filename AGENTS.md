# Shutta: notes for agents

Shutta (formerly Film Board) is a film board as a Mac app (Electron). Boards live in `~/Documents/Shutta` (moved from `~/Documents/Film Board` on the first start as Shutta). The hidden app folder in Library, the Keychain item, the signing certificate and the `FILM_BOARD_*` settings keep the old name on purpose. Read `README.md` for what it is and how to run it. No em dashes in copy.

## Never pop windows over the user's work

When you launch the app or dev mode to check something, run it hidden and inspect it through the debug port:

```bash
FILM_BOARD_HIDDEN=1 FILM_BOARD_DEBUG_PORT=9333 nohup "/Applications/Shutta.app/Contents/MacOS/Shutta" >/tmp/film-board.log 2>&1 &
# or, from source: FILM_BOARD_HIDDEN=1 FILM_BOARD_DEBUG_PORT=9333 nohup ./node_modules/.bin/electron . >/tmp/film-board.log 2>&1 &
node scripts/inspect.mjs eval "document.images.length"
node scripts/inspect.mjs shot /tmp/board.png
```

Hidden mode has no window and no Dock icon, but the page renders and plays video. Quit it afterwards (`pkill -f "MacOS/Shutta"` or the Electron dev process). Only one copy runs at a time (single-instance lock), so a hidden copy blocks the user from opening the app: always close it. Never start the visible app unless the user asks.

## Editing boards directly

Boards live in `~/Documents/Shutta/boards/<name>.json` (override: `FILM_BOARD_DATA`). Edit the JSON file directly: the open app picks up the change within a moment and highlights changed nodes. Write the whole file at once (write a temp file and rename it over the original), keep 2-space indentation, and keep valid JSON. The app saves the same way, re-reading the file before every save, so your edits and the user's do not overwrite each other.

The full TypeScript shape is `src/types.ts`. In short:

```jsonc
{
  "about": "Free text describing the board",
  "name": "My brand",
  "pages": [{ "id": "references", "name": "Ad breakdowns", "locked": true }],
  "nodes": [
    // Key order: id, type, page, in, x, y, w, h, then content.
    { "id": "brand", "type": "section", "page": "mood", "x": 0, "y": 0, "w": 2400, "h": 1400, "title": "Brand" },
    { "id": "kit-01", "type": "image", "page": "mood", "in": "brand", "x": 300, "y": 60, "w": 232, "h": 290,
      "src": "media/my-brand/ref/kit.jpg", "caption": "...", "prompt": "...", "liked": true },
    { "id": "n-1", "type": "note", "page": "mood", "x": 0, "y": 0, "w": 240, "h": 160, "text": "Heading\nBody" }
  ],
  "wires": [{ "id": "w-1", "from": "kit-01", "to": "gen-1" }]
}
```

- Structure: one board is one project, like a Figma file. The board switcher at the top of the left panel lists them (`name` in the file is the display name; the file name is the id). Pages are a flat list in panel order, no folders. Below the pages, the panel shows the open page's sections as a tree (a section inside a section is a subfolder); the user drags pages and sections there to reorder or nest them.
  - Section order in the panel is the order of section nodes in `nodes`. Nest a section by placing it inside another one's area (`in` follows).
- Beats: each project has its own, in order, in the board's `beats` (missing means setup, problem, choice, resolution). Starting sets are in `STRUCTURES` in `src/types.ts`: story, ad (hook, problem, demo, proof, call to action), ritual (open, steps, payoff, logo), montage (shot). A section with `beat` (one of them) is a block: one prompt that can hold a few shots, then its takes next to it. the user edits them from the project menu (Edit beats).
- Assets: an image or video with `name` (no @) is a reusable asset. Writing `@name` in a prompt means "use this asset"; the app counts it as an input of a generate card on any page and any board, so brand assets work in every project. Keep names unique on the board, lowercase with dashes.
- Making pictures and clips (see `docs/generation.md`): a made picture is an `image` or `video` node with `made` ({prompt, model, kind, params, refs: ids it was made from}) and `versions` (each {src, generation} when done, or {status, job} while being made), and `shown` (the version on screen; `src` and `generation` mirror it). Wires run from each ref to it. The board runs them against ElevenLabs itself; do not write `status` or `job`. Older boards also have `generate` cards with takes (`from: <card id>`); they still work but nothing new makes them. `liked` means keep, `skipped` means failed, a comment says why.
- Blocks and the film: a section with `beat` is a block. `seconds` is how long it plays, `pick` the id of the take used in the film. The film strip (⇧⌘F) shows blocks in panel order with their picks; the board's `length` is the target in seconds. Export writes `<data>/export/<board>.json` (an ordered cut list for Remotion) and `<board>-shots.html`.
- Stills to clips to Remotion: the strip's Make clips asks the board's Claude to make a short clip (Kling 3.0 Pro, 3 s, no sound) from every still pick; when a clip made from a block's still finishes, `electron/follow.mjs` makes it the block's pick. A block with a clip pick has `at`: where in the clip it starts (the block panel's slider). Generators make 2 to 3 s at the least (Runway Gen-4 Turbo 2 s; Kling 3 and O3, Gemini Omni, Seedance 1 Pro 3 s), so a fast cut plays a fraction of a clip. Export also sends the cut to the board's `remotion` folder (`/api/remotion`): media to `public/shutta/<board>/`, the cut to `src/shutta/films/<board>.json`, and `src/shutta/films.ts`; `sunday-films` shows it as the composition `Shutta-<board>` (`src/shutta/ShuttaFilm.tsx`). The board owns the cut; sound, titles and grade belong in a Remotion film that uses `<ShuttaCut board="..."/>`, so they survive the next export.
- Breaking a film down: paste the link in the chat ("add this as a breakdown"; Claude answers with `breakdown: [url]`), or right-click a link, "Break this film down into shots" (yt-dlp and ffmpeg via `/api/capture`) makes a section with one `-shot-<n>` frame per cut and `shot.start`/`shot.seconds`; the facts (camera, light, cut, sound, voice, needs) are for you to fill in. A reference shot's right-click "Use in <project>" makes a block in that project from its facts.
- Breaking down an ad: one section per film on the Library page, with notes (what it is, structure, voice, on screen, sound and look, worth borrowing, translation to ours, assets it would need) and one image per shot ending in `-shot-<n>` with `shot` facts: `start`, `seconds`, `beat`, `camera`, `light`, `cut` (how it cuts in or out), `sound`, `voice`, `text`, `needs` (assets the shot needs), `role`.
- A breakdown section holds a `video` with `whole: true` (the full film, `cuts`), a `sound` node and the shots. Sound: the `sound` node (`audio`: duration, env = loudness 0 to 100 every 0.1 s, quiet stretches, words with times, cuts), `layers` from electron/layers.py: voice and rest files, named `music` and `effects`), and its shots get `shot.words`, `shot.level` and `shot.sounds`, measured by `/api/sound` (ffmpeg, Whisper, Demucs, PANNs). Do not write these by hand. The sound tools live in `<appData>/Film Board/audio-env` (a uv-managed Python 3.12; Homebrew's Python is broken on this Mac) and `audio-models`.
- Made sound: an `audio` node with `src` (mp3) and `say` ({kind: voice | effect | music, text, seconds, voice}); Claude proposes them as `sound`. A remake's "To cast" section holds `cast` ({need: asset name}). Prompt cards (`generate`) are retired: Sunday Garage's were turned into made pictures (backup in backups/).
- Node types: `section` (title, beat), `note` (text, first line is the heading), `text` (text, size), `image` and `video` (src, name, caption, prompt, shot facts, credits, liked, skipped, comments), `link` (url, text), `generate` (text = prompt, model, status).
- `page` is required on every node. A `locked` page can be looked at, liked and commented on, never changed in the app.
- `in` is the section whose area holds the node's centre. The app recomputes it on save; you may leave it out.
- `shot` holds facts about a reference shot (start, seconds, camera, light, role). An image whose id ends in `-shot-<n>` and has `shot` plays its film (the `.mp4` next to its frame folder) from `start` for `seconds` in the side panel.
- A wire into a `generate` card means "use this as a reference".
- Media paths: a path without a leading slash is relative to the data folder (`media/<board>/...`). A path with a leading slash points into `<data>/public/`. Put new media under `media/<board>/` and refer to it relatively.
- New board (project): add `boards/<id>.json` with at least `{ "name": "...", "nodes": [] }`, or use New project in the app. It appears in the board switcher after a reload.

## Working together

`electron/share.mjs`: invites (`<userData>/invites.json`, one per project) and the Cloudflare quick tunnel. `server.mjs` treats any request whose Host is not this Mac as a guest: it needs a valid invite (`?invite=` once, then the `fb_invite` cookie) and reaches only its project (see the guest rules at the top of `api`). Guests get live changes by long polling `/api/poll` (tunnels hold event streams back); this Mac uses `/api/events`. Presence: `/api/presence` and `src/Together.tsx`. Saves carry `X-Board-Version` and are refused (409) when someone saved in between; `commit` then reads again and redoes the change.

## Code

- `src/`: React UI. `App.tsx` is the canvas, `Sidebar.tsx` the left panel (project switcher, pages, the page's section tree, drag and drop), `Item.tsx` draws nodes, `Inspector.tsx` the right panel, `templates.ts` new projects, `live.ts` listens for file changes. Electron has no `window.prompt`: rename in place instead.
- `electron/generate.mjs` calls ElevenLabs (key encrypted in the app's own folder), `electron/agent.mjs` runs Claude Code read-only for the board's chat, `electron/agent-prompt.md` is what that Claude is told. `src/models.json` is the model catalog.
- `electron/server.mjs`: the API (`/api/boards`, `/api/file`, `/api/upload`, `/api/events` as Server-Sent Events, `/files/...` media with byte ranges). Keep byte ranges working: video seeking needs them.
- `electron/main.mjs`: data folder, ports (app 3126, dev 3127), window, menu. Dev mode runs Vite inside the main process; its watcher must keep `useFsEvents: false` (the fsevents add-on deadlocks when Electron quits).
- After changing code: `pnpm typecheck`, check it hidden as above, then `pnpm install-app` so the app in `/Applications` matches.
