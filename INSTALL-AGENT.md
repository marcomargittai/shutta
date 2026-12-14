# Install Shutta (for coding agents)

You are a coding agent (Claude Code, Cursor, Codex or similar) installing Shutta on the user's Mac. On a Mac with Node and git it takes about 2 minutes and needs no account and no key.

How to work:
- First tell the user in one line what will happen: "I'll build Shutta on your Mac and put it in Applications. About 2 minutes."
- Then run the steps in order with one short line per step. Do not paste long logs at the user.
- Ask before anything not listed here. Never ask for or type a password. When macOS asks for one, tell the user to type it.
- If you cannot run terminal commands at all (a plain chat), stop and tell the user to paste the same prompt into Claude Code: the Code tab in the Claude desktop app, or `claude` in Terminal.

## 0. Check the Mac (seconds)

Run this:

```bash
uname -m; sw_vers -productVersion; git --version; node -v; pnpm -v; ls -d /Applications/Shutta.app ~/Developer/shutta 2>/dev/null
```

- `arm64` is required (Apple Silicon). On an Intel Mac, stop: Shutta needs Apple Silicon.
- macOS 13 or later runs Shutta. The sound tools need macOS 14 or later.
- `git` is missing: run `xcode-select --install`. A macOS window appears and the user clicks Install (a few minutes). Wait for it, then go on.
- `node` is missing or older than 20, or `pnpm` is missing: ask the user once, then install them without admin rights:

  ```bash
  curl -fsSL https://get.pnpm.io/install.sh | sh -
  export PNPM_HOME="$HOME/Library/pnpm"; export PATH="$PNPM_HOME/bin:$PNPM_HOME:$PATH"
  pnpm env use --global lts
  hash -r; node -v; pnpm -v
  ```

  Keep that `export` line in every later command you run (each new shell needs it until the user opens a new Terminal window).

  If only pnpm is missing and Node is fine, `corepack enable pnpm` works too. If that fails on permissions, use the lines above.
- `~/Developer/shutta` already exists: this is an update. Go to "Update" at the bottom. (A Shutta in `/Applications` without that folder may belong to another user on this Mac: install as normal.)

## 1. Get the code (under a minute)

```bash
git clone https://github.com/marcomargittai/shutta.git ~/Developer/shutta
cd ~/Developer/shutta
pnpm install
```

`pnpm install` downloads Electron (about 100 MB). The repository already allows the build scripts it needs (`pnpm-workspace.yaml`).

## 2. Put the media tools inside the app (about 30 seconds)

This downloads static ffmpeg, ffprobe and yt-dlp into `vendor/bin/` (about 80 MB), so the user needs no Homebrew:

```bash
bash scripts/fetch-tools.sh
```

## 3. Build and install (about 30 seconds)

```bash
pnpm install-app
```

This builds Shutta and copies it to `/Applications/Shutta.app` (or `~/Applications` when the user is not an admin). Because it was built on this Mac, it opens without the "unidentified developer" warning. A line about skipped notarization is normal.

## 4. Claude (seconds)

Shutta's chat runs on Claude Code. Shutta finds it in the Claude desktop app or as `claude` in Terminal.
- Found: nothing to do. Shutta uses the same sign-in.
- Missing: tell the user Shutta works without it, but the chat inside Shutta needs Claude Code (https://claude.ai/download). Let them sign in themselves.

## 5. Open it

```bash
open -a Shutta
```

Then tell the user, briefly:
- Shutta is in Applications. It asks for your name once, then opens your first project. Projects are saved in `~/Documents/Shutta`.
- To start, paste a link to any film or ad on the board.
- The sound tools (splitting a film's sound into voice, music and effects) install from inside the app the first time they are needed. They take about 0.8 GB.
- Optional, inside the app under project menu, Connectors: ElevenLabs and Higgsfield keys for making pictures, clips and voices.
- Optional, so macOS stops asking for folder access after each update: run `zsh scripts/make-signing-cert.sh` once, then `pnpm install-app` again.
- Shutta is free and open source (AGPL-3.0). Support it: https://shutta.marcomargittai.com/support

## Update

```bash
cd ~/Developer/shutta && git pull && pnpm install && bash scripts/fetch-tools.sh && pnpm install-app && open -a Shutta
```

`pnpm install-app` quits a running Shutta before replacing it. Projects are not touched.
