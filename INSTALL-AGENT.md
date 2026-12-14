# Install Shutta (for coding agents)

You are a coding agent (Claude Code, Cursor, Codex or similar) installing Shutta on the user's Mac. Follow these steps in order, tell the user in one line what each step does, and stop to ask before anything not listed here.

## 0. Check the Mac

- `uname -m` must print `arm64` (Apple Silicon). On Intel, stop and tell the user Shutta needs Apple Silicon.
- `sw_vers -productVersion`: macOS 13 or later runs Shutta; the sound tools need macOS 14 or later.
- Need: `git`, Node.js 20 or later (`node -v`), and pnpm (`pnpm -v`; if missing: `corepack enable pnpm`). If Node is missing, ask the user before installing it (suggest https://nodejs.org or `brew install node`).

## 1. Get the code

```bash
git clone https://github.com/marcomargittai/shutta.git ~/Developer/shutta
cd ~/Developer/shutta
pnpm install
```

If the folder exists already, `git pull` inside it instead.

## 2. Ship the tools inside the app

Downloads static ffmpeg, ffprobe and yt-dlp into `vendor/bin/` (about 80 MB) so the user needs no Homebrew:

```bash
bash scripts/fetch-tools.sh
```

## 3. Build and install

```bash
pnpm install-app
```

This builds Shutta and copies it to `/Applications/Shutta.app`. Built on this Mac, it opens without the "unidentified developer" warning. Optional, so macOS stops asking for folder access after each update: `zsh scripts/make-signing-cert.sh` once, then `pnpm install-app` again.

## 4. Claude

Shutta's chat runs on Claude Code. Check `claude --version`. If it is missing, point the user to https://claude.ai/download (Claude Code) and let them sign in themselves. Never ask for or type their password.

## 5. Open it

```bash
open -a Shutta
```

Tell the user:
- Boards live in `~/Documents/Shutta`.
- The sound tools (breaking a film's sound into voice, music and effects) install from inside the app the first time they are needed, about 0.8 GB.
- Optional keys, pasted inside the app: ElevenLabs and Higgsfield for making pictures, clips and voices (project menu, Connectors).
- Shutta is free and open source (AGPL-3.0). Support it: https://shutta.marcomargittai.com/support

## Update later

```bash
cd ~/Developer/shutta && git pull && pnpm install && pnpm install-app
```
