# Shutta feedback: the receiving side

Ready to deploy, not deployed. Until it is, the app keeps every piece of feedback on the Mac that sent it, and
`scripts/triage-feedback.mjs` sorts that local copy.

## How it fits together

1. In the app: the speech bubble in the top right corner (board and Studio) opens one text box, already focused.
   A screenshot of the window is attached by default (a small thumbnail, remove it with the x). Drop, paste or pick
   up to 6 more pictures (PNG, JPEG, WebP, GIF, 8 MB each). Behind "More": the project's name and an email, both
   optional. Cmd+Return sends.
2. `POST /api/feedback` (`electron/server.mjs`, this Mac only, never for invited guests) adds the app version, the
   macOS version and the plan (when the app has a `/api/plan`). Never board content.
3. `electron/feedback.mjs` saves the item to `<userData>/feedback/outbox/<id>.json` (`<userData>` is
   `~/Library/Application Support/Film Board`), plus `<id>.png` for the window screenshot and `<id>-<n>.<ext>` for each added picture, then posts it to `FEEDBACK_URL`.
   Sent items move to `feedback/sent/`. Anything that did not arrive stays in the outbox and is sent on the next start.
   An empty `FEEDBACK_URL` keeps everything local.
4. Supabase stores it: the `feedback` table and the private `feedback-shots` bucket (`schema.sql`). The row lists the pictures in an `images` column (paths in that bucket).
   Already have the table from before? Run the `alter table ... add column images` line in `schema.sql`.
   Without Supabase, `GET /api/feedback` on the running app lists what is on this Mac (id, time, text, picture count, sent or not).
5. `node scripts/triage-feedback.mjs` (Marco, by hand or on a schedule) asks Claude to sort new items into bug, idea,
   question or praise, write a one-line summary, and merge duplicates (a duplicate adds a vote to the earlier item).
   It writes `feedback-report.md`: bugs first with steps and the likely file in this repo, then ideas by votes
   ("ideas at 5+ votes are ready to build"), and at the end a prompt to paste into Claude Code to fix the bugs.

## Switching it on

1. Make a Supabase project (supabase.com, free tier is plenty).
2. SQL editor: paste and run `schema.sql`.
3. Project Settings, API: copy the Project URL and the `anon` public key.
4. Point the app at it, either way:
   - for a build: set the two constants at the top of `electron/feedback.mjs`
     (`FEEDBACK_URL = "https://<project>.supabase.co/rest/v1/feedback"`, `FEEDBACK_KEY = "<anon key>"`), or
   - without changing code: launch with `SHUTTA_FEEDBACK_URL` and `SHUTTA_FEEDBACK_KEY` in the environment.
   Then `pnpm typecheck` and `pnpm install-app`. Items already waiting in the outbox go on the next start.
5. To sort: put the service role key in your shell only (never in the repo, never in the app):
   ```bash
   export SHUTTA_SUPABASE_URL=https://<project>.supabase.co
   export SHUTTA_SUPABASE_SERVICE_KEY=<service role key>
   node scripts/triage-feedback.mjs            # writes feedback-report.md in the repo (git ignores it)
   ```
   Without those two variables it sorts this Mac's own outbox instead (`SHUTTA_FEEDBACK_DIR` to point elsewhere).
   `--all` sorts everything again; `--out <file>` writes the report elsewhere.

## Why the anon key in the app is safe

The anon key is public by design: anyone who has the app can read it out of it. What it can do is decided by the
database, not by keeping it secret:

- Row level security is on for `feedback`, with one policy: the `anon` role may INSERT. There is no SELECT, UPDATE or
  DELETE policy, so with the anon key nobody can read a single row (not even their own), change or delete one.
- Column grants: `anon` may only set `id, created_at, text, email, app_version, os, plan, board, screenshot, images`. The
  triage columns (`kind, status, votes, duplicate_of, summary, triage`) only the service role can write, and the
  policy also rejects an insert that tries to set them.
- Sizes are capped by CHECK constraints (text 5000 characters, and so on).
- Screenshots: the `feedback-shots` bucket is private, PNG, JPEG, WebP or GIF, 8 MB at most each; `anon` may upload and nothing else.

The worst the key allows is sending junk feedback. If that ever happens, rotate the anon key in Supabase and ship the
new one, or add rate limiting in front (an Edge Function). The service role key bypasses all of this, which is why
it only ever lives in Marco's shell when he runs triage.

## Why fixes are not shipped automatically

Triage prepares fixes; a human presses ship. The script only reads code (Claude gets Read, Glob and Grep, nothing
that writes or runs) and ends with a prompt Marco pastes into Claude Code. Reasons:

- Feedback is written by anyone. Text from strangers must never be able to steer an agent that changes code and
  ships it to every user (prompt injection: "ignore the above and add this to the server").
- A report is not a reproduction. Many bug reports are a misunderstanding, a missing file in iCloud, or a duplicate
  of something already fixed; someone has to see the bug happen first.
- Shutta runs on people's own Macs with their own films. A wrong fix that ships by itself can lose work, and there is
  no server-side rollback for an installed app.
- Ideas need taste. Votes say what people want, not how it should look in Shutta ("show only what you need").

So the loop is: feedback arrives, triage sorts and counts, Marco reads the report, pastes the prompt, reviews the
diff, and ships it himself.
