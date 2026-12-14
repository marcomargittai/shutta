# Shutta

A film board for your Mac: references, shot-by-shot breakdowns, and pictures and clips made on the board, then cut into a film in the Studio. Everything stays on your Mac.

![A Shutta board](docs/screenshot.png)

**Free and open source (AGPL-3.0). Support: https://shutta.marcomargittai.com/support**

## Requirements

- A Mac with Apple Silicon. macOS 14 or newer for the sound tools (stems, hits, sound study); the rest runs on older versions.
- [Claude Code](https://claude.com/claude-code), signed in once. It is the board's assistant.
- Optional: an ElevenLabs API key (making pictures, clips and sound) and a Higgsfield key (more models). Without them you can still plan, break films down and edit.

## Install

From a release: download `Shutta.app` from the Releases page, move it to `/Applications`, and right-click > Open the first time (the app is not signed by Apple).

From source:

```bash
pnpm install
bash scripts/fetch-tools.sh   # ffmpeg, ffprobe, yt-dlp (once)
pnpm install-app              # builds and copies Shutta.app into /Applications
```

or run it straight from the source with `pnpm dev`. More under "Develop" below.

## Use it

Open **Shutta** from `/Applications` (or the Dock). It opens the last board you had open.

- The left panel works like Figma's. On top, the **project switcher**: each project is its own board (a new project gets Story, Assets and Blocks pages). A new project starts as a story, an ad, a ritual or a montage, which sets its beats; Edit beats in the project menu changes them. Then the **pages**, a flat list, and the open page's **sections** as folders: click one to jump there. Drag pages and sections to reorder them, or drop a section on another to put it inside. **+** makes a new page or section, New project and Delete project are in the switcher (a deleted project moves to the trash folder inside the data folder). The lock next to a page locks or unlocks it. Double-click renames, right-click for more. ⌘. hides the panel. Asset @names work across projects.
- **The film strip** (the film icon in the toolbar, or ⇧⌘F) shows the film in order: every block with the take you picked, as wide as it plays, the total against your target length, how many blocks are picked, takes and credits. Play runs the picks back to back; Export writes a cut list for Remotion and a printable shot list. **+ Block** adds a shot row (note, prompt card, room for takes).
- **Making pictures and clips, and asking Claude:** the chat box at the bottom (press /); its + adds a note, text, section, shot or file, and shows the film line. Move and pan with V, H or space-drag. Whatever you select is attached (shift-click attaches more). Say what you want (type, or hold the mic or ⌥Space) and press Enter: Claude makes a new picture next to what it was made from, linked to it, or changes the board (one step ⌘Z undoes). A picture holds all its versions: hover it to see them (two as dots, three or more as small frames along its bottom, with arrows when they do not fit) and click one; Again (⌘Enter, or ↻ above it) makes more. Its right panel shows its name, model and version in the header, its prompt (click to change it and make a new version) and what it was made from. The panel opens for whatever one thing you select; × hides it for that thing only. Under the chat text, each setting is a small chip (model, aspect, resolution, quality, length...), remembered until you change it; the … holds the rest. Beside Send: a ring for the ElevenLabs credits left (click it for the numbers and percentage) and the price of the next run, learned from your own runs (ElevenLabs gives no price list); a setting never used before shows a rough guess from the same model, or "price after first run". ⌘Enter with words runs them as the prompt, without Claude. Space looks at a picture up close (two: compare), P picks it for the film. The conversation opens upward out of the chat box when you send something (⌘J or the speech bubble folds it away or back).
- **Arrange:** select a section and press the grid button above it; each press lays it out another way (grid, one row, one column, notes beside pictures, biggest first). Sections grow to fit new pictures.
- **The film line** (⇧⌘F, or + > film strip) is one slim row: length against target, how many shots are picked, and what is still missing ("2 shots without a pick", "@mitt is not an asset yet", "1 s over"); click that to go to the first gap. The chevron opens the shots. In the left panel each shot has a dot: filled when it has a pick.
- **The right panel** has two tabs, Details and Claude, and its own button at the top right. On a locked page you can still ask Claude about it; nothing changes.
- **Ad breakdowns:** paste a film link in the chat and say "add this as a breakdown" (several links work too). The board downloads it (YouTube, Vimeo, or a studio's own page, where it takes the longest video), finds every cut (a cut is a spike of change against the frames around it, so soft cuts in dark films count and moving graphics do not), and lays it out on the project's Ad breakdowns page: the whole film with its own controls, its sound as a timeline, then every shot in order. The timeline has lanes: Mix, Voice (the voice on its own, with the words said, from local Whisper), Music (the music on its own, its parts named) and Effects (every hit, whoosh or rumble as a named clip). Click a lane's name to hear only it. Click or drag on the timeline to move through the film; Space plays; ← → step a frame (hold to slide), ⇧← → jump cut to cut. The shot under the playhead lights up. Each shot gets its words, loudness and the sounds heard in it, and Claude fills in the facts from them. Select a shot: the right panel plays just that shot (scrub, frame steps, full screen) above its facts, grouped as Story, Picture, Sound, Edit and To make it; the sparkle asks Claude for a prompt that recreates it. For older breakdowns, right-click the section: "Break it down again (every shot)" or "Break down the sound". The sound layers need the app's own sound tools (Demucs and PANNs in `~/Library/Application Support/Film Board/audio-env` and `audio-models`); without them you get the mix and the words.
- **First time:** add your ElevenLabs API key (the bar asks for it; Pro plan or above for image and video), and sign Claude Code in once (the Claude panel shows the command). Speech is turned into text on this Mac by Whisper.
- **Remake a film:** right-click a breakdown section. "Make a recipe": Claude writes the film's recipe from the measured numbers (cuts per second, shot lengths, the hook, the sound arc, the voice) and the facts. "New project from this film": a new project with the same beats and length, one block per shot with that shot's seconds, each holding the reference shot (theirs, it plays in the panel) and its brief; the whole film and the recipe on Story; what it needs, listed to cast, on Assets. A block's panel shows theirs (playing) next to ours (the pick). In the film line, "First frames" has Claude make one still per block without a pick; with three or more pictures at once you see the estimated credits before anything runs.
- **Casting, checking, comparing:** on a remake's Assets page, select "To cast": each thing the reference needs gets one of our @assets (or "Make it": Claude makes it in our look); Claude then names ours in every prompt. On a made picture in a block, "Check it": Claude compares it with the reference shot and the brief, and makes one corrected version if something important misses. Select two or more breakdowns, right-click, "Compare these films": Claude writes what they share and one recipe for all.
- **Sound:** ask in the chat for a voiceover ("make the voiceover: Rest."), an effect ("a deep whoosh, 2 seconds") or music ("20 seconds of tense strings that build"): it is made with ElevenLabs and lands as a sound card in the block (play it on the board; the panel shows what was asked).
- **Working together:** Share (top right) makes an invite link for the open project. Whoever opens it, in Shutta (project menu, "Join a shared project…") or in any browser, works on the same board with you, live: their cursor with their name, what they select, their edits and uploads as they happen, and who is here as circles (click one to go where they are). Your Mac is the host: it has to have Shutta open, and what guests make uses your ElevenLabs credits and your Claude. A guest only reaches that one project. The link goes through a free Cloudflare tunnel (cloudflared): it gets a new address each time Shutta starts, so press Share again after a restart; "Turn this link off" ends an invite for good. The first start asks your name, so the others see who is who.
- **Library to project:** right-click a link and choose "Break this film down into shots" to download it and get one frame per cut. Right-click a reference shot and choose "Use in <project>" to turn it into a block there.
- **Find** (⌘F) can search all projects.
- The zoom number in the bottom right opens zoom, fit, the details panel and the shortcuts.
- Give an image an asset name in the right panel (for example @hero), then write @hero in any prompt to use it.
- **File > Show Data Folder** (Cmd+Shift+D) opens the folder that holds your boards and media.
- Drop images or videos onto the canvas. They are copied into the data folder.
- Edits save as you make them. If Claude (or anything else) changes a board file on disk, the canvas updates within a moment and briefly highlights what changed.

## Where your data lives

```
~/Documents/Shutta/
  boards/<name>.json     one file per board (format: AGENTS.md)
  media/<board>/...      images and videos the boards use (drops land in media/<board>/drops/)
  public/...             files for board paths that start with "/"
```

The app itself holds no data. Deleting or rebuilding the app never touches this folder. To use another folder, start the app with `FILM_BOARD_DATA=/path/to/folder`.

## Develop

```bash
pnpm install
pnpm dev
```

`pnpm dev` opens the app straight from the source. Changes in `src/` show up instantly (hot reload). Changes in `electron/` need a restart: quit and run `pnpm dev` again. Dev mode uses the same data folder as the installed app.

Rebuild and install the app after a change:

```bash
pnpm install-app
```

That builds `release/mac-arm64/Shutta.app` and copies it into `/Applications`, replacing the old copy. `pnpm app` builds without installing.

### Tools that ship with the app

Shutta runs ffmpeg, ffprobe and yt-dlp. So it works on a Mac without Homebrew, fetch them once before `pnpm app`:

```bash
bash scripts/fetch-tools.sh
```

That puts static arm64 builds in `vendor/bin/` (not in git), and `pnpm app` copies them into the app (`Contents/Resources/bin`). `electron/tools.mjs` looks for each tool in the app first, then `~/Library/Application Support/Film Board/bin`, then Homebrew, then `PATH`, so without `vendor/bin` the app still uses Homebrew's copies. ffmpeg is GPL in these builds: ship its licence note with it (see the top of the script). `GET /api/setup` says what was found, and the app shows a small card on start only when something is missing.

Other commands: `pnpm typecheck`, `pnpm icon` (turns `build/icon.svg` into `build/icon.png`).

## How it is built

- `src/`: the board UI (React, built with Vite).
- `electron/main.mjs`: the Mac app. Picks the data folder, starts the server, opens the window.
- `electron/server.mjs`: a small local server (127.0.0.1 only). Serves boards and media (with byte ranges, so video seeking works), saves boards, stores drops, and watches the data folder to push live changes to the window.
- The app is signed only for this Mac ("ad-hoc"), not by Apple. It runs fine here; on another Mac, right-click > Open the first time.

## Renaming

The app was called Film Board until November 2026. The name lives in `package.json` (`productName`), `src/index.html` (`<title>`) and these docs. Boards live in `~/Documents/Shutta`: on the first start as Shutta, `~/Documents/Film Board` is renamed to it and Claude's earlier chats about it are copied along (`moveData` in `electron/main.mjs`). Settings, invites and the sound tools stay in `~/Library/Application Support/Film Board`, because the sound tools only work where they were installed. The Keychain item ("Film Board ElevenLabs"), the signing certificate ("Film Board Local Signing"), `build.appId` and the `FILM_BOARD_*` settings also keep the old name, so macOS keeps trusting the app and the ElevenLabs key stays put. `pnpm install-app` removes the old `Film Board.app` from `/Applications`.

## License

Shutta is open source under the [GNU Affero General Public License v3](LICENSE). You can use, change and share it; if you share a changed version, or run one for others over a network, you publish your changes under the same license. For a commercial license, open an issue.

"Shutta" and its icon are the maintainer's; forks should use their own name.

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
