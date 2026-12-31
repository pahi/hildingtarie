#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

CERT_DIR=".cert"
mkdir -p "$CERT_DIR"

# Collect LAN IPv4 addresses so the certificate works for the https:// URL
# you will open on the iPhone.
LAN_IPS="$(
  {
    ipconfig getifaddr en0 2>/dev/null || true
    ipconfig getifaddr en1 2>/dev/null || true
    hostname -I 2>/dev/null | tr ' ' '\n' || true
  } | grep -E '^[0-9]+(\.[0-9]+){3}$' | sort -u
)"

SAN="DNS:localhost,IP:127.0.0.1,IP:::1"
SHORT_HOST="$(hostname -s 2>/dev/null | tr -cd 'A-Za-z0-9-' || true)"
if [ -n "$SHORT_HOST" ]; then
  SAN="$SAN,DNS:${SHORT_HOST}.local"
fi
for ip in $LAN_IPS; do
  SAN="$SAN,IP:${ip}"
done
if [ -n "${EXTRA_SAN:-}" ]; then
  SAN="$SAN,${EXTRA_SAN}"
fi

CA_NAME="Hildingtarie Local CA"
if [ ! -f "$CERT_DIR/ca.pem" ] || [ ! -f "$CERT_DIR/ca-key.pem" ]; then
  echo "Creating a local Hildingtarie certificate authority…"
  openssl genrsa -out "$CERT_DIR/ca-key.pem" 2048 >/dev/null 2>&1
  openssl req -x509 -new -key "$CERT_DIR/ca-key.pem" -sha256 -days 3650 \
    -subj "/CN=${CA_NAME}" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$CERT_DIR/ca.pem" >/dev/null 2>&1
else
  # Keep the existing CA so an iPhone that already trusts it does not need a
  # new profile. Read its real display name in case it predates the rename.
  EXISTING_CA_NAME="$(
    openssl x509 -in "$CERT_DIR/ca.pem" -noout -subject 2>/dev/null |
      sed -n -e 's/.*CN *= *//p' -e 's#.*/CN=##p' |
      head -n 1
  )"
  if [ -n "$EXISTING_CA_NAME" ]; then CA_NAME="$EXISTING_CA_NAME"; fi
  echo "Reusing the existing local certificate authority…"
fi

echo "Issuing the server certificate…"

openssl genrsa -out "$CERT_DIR/server-key.pem" 2048 >/dev/null 2>&1
openssl req -new -key "$CERT_DIR/server-key.pem" -subj "/CN=Hildingtarie Local Server" \
  -out "$CERT_DIR/server.csr" >/dev/null 2>&1

cat > "$CERT_DIR/server.ext" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=${SAN}
EOF

openssl x509 -req -in "$CERT_DIR/server.csr" \
  -CA "$CERT_DIR/ca.pem" -CAkey "$CERT_DIR/ca-key.pem" \
  -set_serial "0x$(openssl rand -hex 8)" \
  -out "$CERT_DIR/server.pem" -days 397 -sha256 \
  -extfile "$CERT_DIR/server.ext" >/dev/null 2>&1

cat "$CERT_DIR/server.pem" "$CERT_DIR/ca.pem" > "$CERT_DIR/fullchain.pem"
chmod 600 "$CERT_DIR/ca-key.pem" "$CERT_DIR/server-key.pem" 2>/dev/null || true

echo
echo "Certificate created in .cert/"
echo "  Server certificate: .cert/fullchain.pem"
echo "  Server key:         .cert/server-key.pem"
echo "  CA to trust:        .cert/ca.pem"
echo
echo "Addresses covered by the certificate:"
echo "  ${SAN}"
echo
echo "To use the camera on an iPhone over your local network:"
echo "  1. Start the HTTPS server:  npm run https"
echo "  2. Send .cert/ca.pem to the iPhone (AirDrop is easiest) and install it:"
echo "     Settings → Profile Downloaded → Install."
echo "  3. Enable full trust: Settings → General → About → Certificate Trust Settings"
echo "     → turn on full trust for “${CA_NAME}”."
echo "  4. Open the https:// Network address printed by the server and allow camera access."
echo
echo "If your network address changes later, run:"
echo "  npm run cert"
echo
echo "Alternative without installing a certificate: use an HTTPS tunnel"
echo "(for example, Tailscale Serve or Cloudflare Tunnel) in front of the HTTP server."
