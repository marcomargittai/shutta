# Shutta feedback inbox (Cloudflare Workers, free plan)

Testers press the feedback button in Shutta (board and Studio, top right). The app keeps each note on the tester's Mac
first, then posts it here. This Worker keeps it in Workers KV. Free plan: no server, nothing pauses, room for about a
hundred notes a day (KV's 1,000 free writes a day, a note with pictures takes up to 9).

Set up once (on the maintainer's Mac):

    npx wrangler@4 login          # sign in to Cloudflare in the browser (a free account is fine)
    ./deploy.sh                   # KV store, admin key in the Keychain, deploy, writes electron/feedback-endpoint.json

Then build the app (`pnpm install-app`): from then on feedback goes to the Worker's address.

Read it:

    node scripts/pull-feedback.mjs     # new notes and pictures into ~/Library/Application Support/Film Board/feedback/inbox/
    node scripts/triage-feedback.mjs   # sorts them with Claude into feedback-report.md

Safety: the app sends `x-shutta: shutta`, a filter for junk, not a secret. Reading needs the admin key, which only
this Mac's Keychain has ("Shutta Feedback Admin"). Testers never see each other's notes.
