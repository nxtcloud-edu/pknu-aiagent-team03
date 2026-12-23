#!/bin/bash
# Nginx 설정을 만든다. web/nginx.conf를 EC2에 맞게 고치고, 연습 메일함을 비밀번호 뒤에 붙인다
set -euo pipefail
APP="$1"; ETC="$2"; . <(grep '^MAILBOX_PASSWORD=' "$APP/.env")
cat > "$ETC/nginx/compass-mailbox.conf" <<'CONF'
  # 로그인 숫자와 마감 알림이 쌓이는 연습용 메일함. 밖으로는 나가지 않는다
  location /mailbox/ {
    auth_basic "mailbox";
    auth_basic_user_file /etc/nginx/compass-mailbox.htpasswd;
    add_header X-Content-Type-Options nosniff always;
    proxy_pass http://127.0.0.1:8025;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Authorization "";
  }
CONF
sed -i "s#/etc/nginx/#$ETC/nginx/#" "$ETC/nginx/compass-mailbox.conf"
printf 'compass:%s\n' "$(openssl passwd -apr1 "$MAILBOX_PASSWORD")" > "$ETC/nginx/compass-mailbox.htpasswd"
chmod 640 "$ETC/nginx/compass-mailbox.htpasswd"; chgrp nginx "$ETC/nginx/compass-mailbox.htpasswd" 2>/dev/null || chmod 644 "$ETC/nginx/compass-mailbox.htpasswd"
{
  printf 'worker_processes auto;\nerror_log /var/log/nginx/error.log;\npid /run/nginx.pid;\nevents { worker_connections 1024; }\nhttp {\n  include /etc/nginx/mime.types;\n  default_type application/octet-stream;\n  sendfile on;\n  server_tokens off;\n  gzip on;\n  gzip_types text/css application/javascript text/javascript application/json image/svg+xml;\n'
  sed -e "s#root /usr/share/nginx/html;#root $APP/web;\n  include $ETC/nginx/compass-mailbox.conf;#" -e 's#http://api:3000#http://127.0.0.1:3000#' "$APP/web/nginx.conf"
  printf '}\n'
} > "$ETC/nginx/nginx.conf"
nginx -t -c "$ETC/nginx/nginx.conf"
