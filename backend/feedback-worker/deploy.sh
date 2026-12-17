#!/bin/zsh
# Puts Shutta's feedback inbox on Cloudflare's free Workers plan, after a one-time `npx wrangler@4 login`.
# Makes the KV store, an admin key (kept in this Mac's Keychain as "Shutta Feedback Admin"), deploys the Worker,
# and writes its address to electron/feedback-endpoint.json so the next build sends feedback there.
set -e
cd "$(dirname "$0")"
W=(npx -y wrangler@4)
$W whoami 2>&1 | grep -qi "logged in" || { echo "Sign in first"; exit 1; }
if grep -q REPLACE_WITH_KV_ID wrangler.toml; then
  ID=$($W kv namespace create FEEDBACK 2>&1 | grep -oE '[0-9a-f]{32}' | head -1)
  [ -n "$ID" ] || { echo "Could not make the KV store"; exit 1; }
  sed -i '' "s/REPLACE_WITH_KV_ID/$ID/" wrangler.toml
fi
KEY=$(security find-generic-password -s "Shutta Feedback Admin" -w 2>/dev/null || true)
if [ -z "$KEY" ]; then
  KEY=$(openssl rand -hex 24)
  security add-generic-password -s "Shutta Feedback Admin" -a shutta -w "$KEY"
fi
printf %s "$KEY" | $W secret put ADMIN_KEY >/dev/null
URL=$($W deploy 2>&1 | grep -oE 'https://[a-z0-9.-]+\.workers\.dev' | head -1)
[ -n "$URL" ] || { echo "Deploy did not give an address"; exit 1; }
printf '{ "url": "%s/" }\n' "$URL" > ../../electron/feedback-endpoint.json
curl -s "$URL/" ; echo
echo "Feedback inbox: $URL"
