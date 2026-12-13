# Studio artifacts, live with the app

A Studio cut can be a claude.ai artifact page (`scripts/artifact-export.mjs`). The page runs Shutta's own Studio code
(`src/studio/`), not a copy. On its own it shows the cut as it was exported, and saves changes in the page.

Opened in the **Claude desktop app on the Mac where Shutta runs**, it goes live: it works on Shutta's own cut through
a small bridge, `scripts/artifact-bridge.py` (a local MCP server the page calls as `host:shutta`).

- Opening the page reads the cut from the app, so it is always the newest one.
- A change in the page is saved in the app's data. The app's open Studio takes it as one undoable step.
- A change in the app (yours or Claude's) shows up in the page within a second or two.
- The top bar says "Live with Shutta on this Mac: the same cut as in the app".

Without the bridge (on a phone, in a browser, Shutta closed) the page goes back to the exported cut. It checks again
every 15 s.

## One-time setup

1. Add the bridge to the Claude desktop app's MCP servers:

   ```bash
   python3 -c "import json,os;p=os.path.expanduser('~/Library/Application Support/Claude/claude_desktop_config.json');d=json.load(open(p));d.setdefault('mcpServers',{})['shutta']={'command':'/usr/bin/python3','args':[os.path.expanduser('~/Developer/shutta/scripts/artifact-bridge.py')]};json.dump(d,open(p,'w'),indent=2);print('ok')"
   ```

2. Quit and reopen the Claude app.
3. The artifact has to declare it: `mcp` with `{"server": "host:shutta", "tools": ["status", "api", "file"]}`.

## What the bridge lets through

Only what a Studio page needs:

- reading a cut, a film's breakdown, the list of cuts, and the app's change events;
- starting a film's breakdown;
- saving a cut (`studio/<board>/<cut>.json`);
- media files from the data folder, up to 24 MB.

It cannot write boards or anything else.

## Making one

```bash
node scripts/artifact-export.mjs --board tunnelvision --cut <cut id> --out <folder>
```

Then publish the folder's `files.json`, and declare `db` and the `mcp` above.

## Limits

- Pictures play from the exported copies, so a film added to the cut after the export shows no picture in the page.
  Its sounds come through the bridge. Export again to bring new films.
- Export, cut-outs and Ask Claude stay in the app.
