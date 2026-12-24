#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/basket-random-online"
REPO_URL="https://github.com/khhoo0902/BasketRandomOnline.git"
DOMAIN="34-96-136-90.sslip.io"

echo "=== [1/6] Checking system resources & swap ==="
free -m
if ! swapon --show | grep -q '/swapfile'; then
  sudo fallocate -l 1G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=1024
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  if ! grep -q '/swapfile' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
fi

echo "=== [2/6] Installing Node.js, git & curl ==="
sudo apt-get update -y
sudo apt-get install -y git curl ca-certificates nodejs npm

NODE_MAJOR=$(node -v | sed -E 's/^v([0-9]+).*/\1/')
echo "Detected Node version: $(node -v)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Installing Node.js 22 LTS binary..."
  ARCH=$(dpkg --print-architecture)
  NODE_ARCH="x64"
  if [ "$ARCH" = "arm64" ]; then NODE_ARCH="arm64"; fi
  curl -fsSL "https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-${NODE_ARCH}.tar.gz" -o /tmp/node.tar.gz
  sudo tar -xzf /tmp/node.tar.gz -C /usr/local --strip-components=1
  rm -f /tmp/node.tar.gz
  echo "Updated Node version: $(node -v)"
fi

SERVICE_USER="$(id -un)"
if id wongkaho6397 >/dev/null 2>&1; then
  SERVICE_USER="wongkaho6397"
fi

echo "=== [3/6] Deploying app repository to ${APP_DIR} ==="
if [ -d "${APP_DIR}/.git" ]; then
  sudo git -C "${APP_DIR}" fetch --all
  sudo git -C "${APP_DIR}" reset --hard origin/main
else
  sudo rm -rf "${APP_DIR}"
  sudo git clone "${REPO_URL}" "${APP_DIR}"
fi
sudo chown -R "${SERVICE_USER}:${SERVICE_USER}" "${APP_DIR}"

cd "${APP_DIR}/server"
npm install --omit=dev
sudo chown -R "${SERVICE_USER}:${SERVICE_USER}" "${APP_DIR}"

echo "=== [4/6] Configuring systemd service basket-random ==="
pkill -f "basket-random-online/server/index.js" 2>/dev/null || true
sudo tee /etc/systemd/system/basket-random.service >/dev/null <<EOF
[Unit]
Description=Basket Random Online Authoritative Game Server
After=network.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${APP_DIR}/server
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=NODE_ENV=production
Environment=NODE_OPTIONS=--max-old-space-size=384
Environment=MAX_ACTIVE_MATCHES=4
ExecStart=$(command -v node) ${APP_DIR}/server/index.js
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now basket-random.service
sudo systemctl restart basket-random.service

echo "=== [5/6] Installing & configuring Caddy reverse proxy ==="
if ! command -v caddy >/dev/null 2>&1; then
  if apt-cache show caddy >/dev/null 2>&1; then
    sudo apt-get install -y caddy
  else
    ARCH=$(dpkg --print-architecture)
    CADDY_ARCH="amd64"
    if [ "$ARCH" = "arm64" ]; then CADDY_ARCH="arm64"; fi
    curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=${CADDY_ARCH}" -o /tmp/caddy
    sudo install -m 755 /tmp/caddy /usr/local/bin/caddy
    rm -f /tmp/caddy
  fi
fi

sudo mkdir -p /etc/caddy /var/lib/caddy
sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
{
	auto_https disable_redirects
}

${DOMAIN} {
	reverse_proxy 127.0.0.1:3000
}

:80 {
	reverse_proxy 127.0.0.1:3000
}
EOF

CADDY_BIN=$(command -v caddy)
if ! systemctl list-unit-files | grep -q '^caddy.service'; then
  sudo tee /etc/systemd/system/caddy.service >/dev/null <<EOF
[Unit]
Description=Caddy Reverse Proxy
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
ExecStart=${CADDY_BIN} run --environ --config /etc/caddy/Caddyfile
ExecReload=${CADDY_BIN} reload --config /etc/caddy/Caddyfile --force
TimeoutStopSec=5s
LimitNOFILE=1048576
Restart=on-abnormal

[Install]
WantedBy=multi-user.target
EOF
fi

sudo systemctl daemon-reload
sudo systemctl enable --now caddy.service
sudo systemctl restart caddy.service

echo "=== [6/6] Local health verification ==="
sleep 2
curl -fsS http://127.0.0.1:3000/health
echo ""
echo "DEPLOY_SUCCESS"
