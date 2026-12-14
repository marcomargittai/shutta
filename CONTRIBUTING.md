# Contributing to Shutta

Thanks for helping. Shutta is a Mac app (Electron, React, Vite) for planning and making short films shot by shot.

## Run it

```bash
pnpm install
pnpm dev
```

`pnpm dev` opens the app from the source. Changes in `src/` reload by themselves; changes in `electron/` need a restart. Before you send a change, run:

```bash
pnpm typecheck
```

`AGENTS.md` explains the board file format and where things live in the code. `docs/generation.md` explains how pictures and clips are made.

## Send a change

1. Open an issue first for anything bigger than a small fix, so we can agree on the idea before you build it.
2. Fork the repo, make a branch, and keep the change focused on one thing.
3. Open a pull request that says what changed and why. Add a screenshot for anything you can see.
4. The first time, a bot asks you to sign the Contributor License Agreement (below) by leaving a comment. It takes a minute.

Only the maintainer merges into `main`.

## Style

- Copy in the app is short, plain English. No em dashes.
- Keep byte-range requests working in `electron/server.mjs`: video seeking depends on them.
- Never commit API keys, boards or media.

## License and CLA

Shutta is licensed under the GNU Affero General Public License v3 (`LICENSE`). To keep the project able to offer other licenses later (for example a commercial license), every contributor signs the Contributor License Agreement in `CLA.md`. You keep the copyright to your work; the CLA gives the maintainer the right to license it, including under other terms.

In plain words: by sending a contribution you agree that it comes under the AGPL-3.0 like the rest of the project, and that you also grant Marco Margittai the right to relicense it, for example under a commercial license next to the AGPL. Why: if every contributor kept the sole right to their lines, the project could never be offered under a second license, even with everyone's goodwill, because it would need every author's permission. This way the project can be dual-licensed later without chasing anyone. You still own your work and can use it anywhere else. The full text is `CLA.md`, and it wins if the two differ.
