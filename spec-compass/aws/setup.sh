#!/bin/bash
# EC2(Amazon Linux 2023)가 처음 켜질 때 한 번 돈다. deploy.sh가 부른다. 받는 값: 설정 파일의 임시 주소
set -euo pipefail
APP="$(cd "$(dirname "$0")/.." && pwd)"; SETTINGS="$1"; ETC="${ETC:-/etc}"; MAILPIT=v1.34.0
echo "프로그램 설치"
dnf install -y -q nginx nodejs22 nodejs22-npm
id compass >/dev/null 2>&1 || useradd --system --no-create-home --shell /sbin/nologin compass
cd "$APP/server" && npm-22 ci --omit=dev --no-audit --no-fund
curl -fsS --retry 5 -o "$APP/global-bundle.pem" https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
curl -fsSL --retry 5 "https://github.com/axllent/mailpit/releases/download/$MAILPIT/mailpit-linux-amd64.tar.gz" | tar xz -C /usr/local/bin mailpit

echo "설정을 기다림"
until curl -fsS -o "$APP/.env" "$SETTINGS" 2>/dev/null; do sleep 5; done
chown root:root "$APP/.env"; chmod 600 "$APP/.env"
chmod -R a+rX "$APP/web" "$APP/server"; chmod a+r "$APP/global-bundle.pem"; chmod a+x "$APP"
bash "$APP/aws/site.sh" "$APP" "$ETC"

cat > "$ETC/systemd/system/compass-mail.service" <<UNIT
[Unit]
Description=spec-compass practice mailbox
[Service]
DynamicUser=yes
ExecStart=/usr/local/bin/mailpit --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025 --webroot /mailbox
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
cat > "$ETC/systemd/system/compass.service" <<UNIT
[Unit]
Description=spec-compass server
After=network-online.target compass-mail.service
Wants=network-online.target
[Service]
User=compass
WorkingDirectory=$APP/server
EnvironmentFile=$APP/.env
ExecStartPre=/usr/bin/node-22 src/seed.js
ExecStart=/usr/bin/node-22 src/index.js
TimeoutStartSec=600
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now nginx compass-mail
systemctl restart nginx
systemctl enable --now compass
echo "준비 끝"
