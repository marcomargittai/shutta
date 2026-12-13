#!/usr/bin/env python3
"""Shutta bridge: a tiny local MCP server (stdio) that lets a Studio artifact page (scripts/artifact-export.mjs) work on
the running Shutta app itself, from inside the Claude desktop app, where the page calls it as `host:shutta`.

The page then reads and saves its cut in Shutta's own data, through the app's local API (http://127.0.0.1:3126), so the
open Studio in the app and the artifact are the same cut: a change in either shows up in the other within a second or two.

Only what a Studio page needs is let through:
  status  -> is Shutta running here?
  api     -> {method, path, body?}: GET /api/file (a cut), /api/breakdown, /api/studio/edits, /api/studio/edit, /api/poll;
             POST /api/breakdown (the app prepares a film for the Studio); PUT /api/file only for a cut
             (studio/<board>/<cut>.json). Nothing else on the board can be written.
  file    -> {path}: a media file inside Shutta's data folder, as base64 (sounds the page has no copy of), up to 24 MB.

Setup (once): add it to the Claude desktop app's MCP servers and reopen the app, see docs/artifact-live.md.
Standard library only, no installs."""
import base64, json, os, re, sys, threading, urllib.error, urllib.parse, urllib.request

VERSION = "1.0.0"
APP = os.environ.get("SHUTTA_APP", "http://127.0.0.1:3126")
DATA = os.path.realpath(os.environ.get("FILM_BOARD_DATA") or os.path.expanduser("~/Documents/Shutta"))
CUT = re.compile(r"^studio/[\w-]+/[\w~-]+\.json$")
READS = ("/api/file", "/api/breakdown", "/api/studio/edits", "/api/studio/edit", "/api/poll")
MAX_FILE = 24 * 1024 * 1024


def call(method, path, body=None, timeout=10):
    data = None if body is None else (body if isinstance(body, str) else json.dumps(body)).encode()
    req = urllib.request.Request(APP + path, data=data, method=method,
                                 headers={"x-film-board": "1", "content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw, status = r.read(), r.status
    except urllib.error.HTTPError as e:
        raw, status = e.read(), e.code
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        raise ValueError(f"Shutta is not running on this Mac ({getattr(e, 'reason', e)}).")
    try:
        return {"status": status, "body": json.loads(raw or b"null")}
    except ValueError:
        return {"status": status, "body": raw.decode("utf-8", "replace")[:2000]}


def status(_a):
    try:
        call("GET", "/api/studio/edits?board=tunnelvision", timeout=3)
        return {"running": True, "app": APP, "data": DATA, "version": VERSION}
    except ValueError as e:
        return {"running": False, "app": APP, "error": str(e), "version": VERSION}


def api(a):
    method = str(a.get("method", "GET")).upper()
    path = str(a.get("path", ""))
    u = urllib.parse.urlsplit(path)
    if u.scheme or u.netloc or not path.startswith("/api/"):
        raise ValueError("Only Shutta's own API paths.")
    q = urllib.parse.parse_qs(u.query)
    if method == "GET":
        if u.path not in READS:
            raise ValueError(f"{u.path} is not open to artifact pages.")
        if u.path == "/api/file" and not CUT.match((q.get("path") or [""])[0]):
            raise ValueError("Artifact pages read only Studio cuts.")
        return call("GET", path, timeout=25 if u.path == "/api/poll" else 10)
    if method == "POST" and u.path == "/api/breakdown":
        return call("POST", path, {}, timeout=20)      # start the Studio's breakdown of a film (the app's own preview cache)
    if method == "PUT" and u.path == "/api/file":
        if not CUT.match((q.get("path") or [""])[0]):
            raise ValueError("Artifact pages save only Studio cuts.")
        body = a.get("body")
        edit = json.loads(body) if isinstance(body, str) else body
        if not isinstance(edit, dict) or not isinstance(edit.get("clips"), list):
            raise ValueError("That is not a Studio cut.")
        return call("PUT", path, edit)
    raise ValueError(f"{method} {u.path} is not open to artifact pages.")


def file(a):
    rel = str(a.get("path", "")).lstrip("/")
    full = os.path.realpath(os.path.join(DATA, "public", rel) if str(a.get("path", "")).startswith("/") else os.path.join(DATA, rel))
    if not full.startswith(DATA + os.sep) or not os.path.isfile(full):
        raise ValueError("No such file in Shutta's data.")
    if not re.search(r"\.(mp3|m4a|wav|aac|ogg|flac|json|jpe?g|png|webp|webm|mp4|mov|woff2?|ttf|otf)$", full, re.I):
        raise ValueError("Not a media file.")
    if os.path.getsize(full) > MAX_FILE:
        raise ValueError("Too big to send to the page (over 24 MB).")
    with open(full, "rb") as f:
        return {"path": a.get("path"), "b64": base64.b64encode(f.read()).decode()}


TOOLS = [
    {"name": "status", "description": "Whether Shutta is running on this Mac.",
     "inputSchema": {"type": "object", "properties": {}}, "annotations": {"readOnlyHint": True}},
    {"name": "api", "description": "Read or save a Studio cut in the running Shutta app through its local API (cuts, breakdowns, the list of cuts, change events).",
     "inputSchema": {"type": "object", "properties": {
         "method": {"type": "string", "enum": ["GET", "PUT", "POST"]},
         "path": {"type": "string", "description": "e.g. /api/file?path=studio/<board>/<cut>.json"},
         "body": {"type": "string", "description": "PUT only: the cut as JSON."}}, "required": ["path"]},
     "annotations": {"readOnlyHint": False, "destructiveHint": False}},
    {"name": "file", "description": "A media file from Shutta's data folder, as base64.",
     "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]},
     "annotations": {"readOnlyHint": True}},
]
HANDLERS = {"status": status, "api": api, "file": file}


OUT = threading.Lock()   # tool calls run side by side (a 20 s wait for changes never holds up a save)


def reply(mid, result=None, error=None):
    out = {"jsonrpc": "2.0", "id": mid, **({"error": error} if error is not None else {"result": result})}
    with OUT:
        sys.stdout.write(json.dumps(out) + "\n")
        sys.stdout.flush()


def handle(msg):
    method, mid = msg.get("method"), msg.get("id")
    if mid is None:
        return
    if method == "initialize":
        pv = (msg.get("params") or {}).get("protocolVersion", "2025-06-18")
        reply(mid, {"protocolVersion": pv, "capabilities": {"tools": {}}, "serverInfo": {"name": "shutta", "version": VERSION}})
    elif method == "ping":
        reply(mid, {})
    elif method == "tools/list":
        reply(mid, {"tools": TOOLS})
    elif method == "tools/call":
        p = msg.get("params") or {}
        fn = HANDLERS.get(p.get("name"))
        if not fn:
            return reply(mid, error={"code": -32602, "message": "unknown tool"})
        def run():
            try:
                reply(mid, {"content": [{"type": "text", "text": json.dumps(fn(p.get("arguments") or {}))}]})
            except Exception as e:
                reply(mid, {"content": [{"type": "text", "text": str(e)}], "isError": True})
        threading.Thread(target=run, daemon=True).start()
    else:
        reply(mid, error={"code": -32601, "message": "method not found"})


def main():
    for line in sys.stdin:
        line = line.strip()
        if line:
            try:
                handle(json.loads(line))
            except Exception as e:
                sys.stderr.write(f"shutta bridge: {e}\n")


if __name__ == "__main__":
    main()
