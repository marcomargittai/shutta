#!/bin/zsh
# Makes "Film Board Local Signing", a code-signing certificate that lives only in your login Keychain.
# The installer signs every build with it, so macOS sees each update as the same app: it stops asking again
# for access to your Documents folder and to the Keychain after every update. Run it once:
#
#   zsh scripts/make-signing-cert.sh
#
# Nothing leaves this Mac. To undo: Keychain Access > login > My Certificates > delete "Film Board Local Signing".
set -e
NAME="Film Board Local Signing"
if security find-certificate -c "$NAME" >/dev/null 2>&1; then
  echo "\"$NAME\" is already in your Keychain."
  exit 0
fi
DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT
cat > "$DIR/cert.cnf" <<EOF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
basicConstraints = critical, CA:false
EOF
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$DIR/key.pem" -out "$DIR/cert.pem" -days 3650 -config "$DIR/cert.cnf" 2>/dev/null
PASS=$(openssl rand -hex 16)
openssl pkcs12 -export -legacy -inkey "$DIR/key.pem" -in "$DIR/cert.pem" -out "$DIR/cert.p12" -passout "pass:$PASS" 2>/dev/null \
  || openssl pkcs12 -export -inkey "$DIR/key.pem" -in "$DIR/cert.pem" -out "$DIR/cert.p12" -passout "pass:$PASS"
security import "$DIR/cert.p12" -k "$HOME/Library/Keychains/login.keychain-db" -P "$PASS" -T /usr/bin/codesign
echo "Done. Run pnpm install-app (or ask Claude to) and the next build is signed with \"$NAME\"."
