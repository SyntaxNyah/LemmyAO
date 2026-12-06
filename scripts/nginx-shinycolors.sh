#!/usr/bin/env bash
# Adds (or with --remove, removes) the /shinycolors/ proxy in the
# webao.miku.pizza nginx server block. The Live2D tab and streamed ShinyColors
# costumes need it because cf-static.shinycolors.moe sends no CORS headers.
#
#   sudo bash scripts/nginx-shinycolors.sh            # add
#   sudo bash scripts/nginx-shinycolors.sh --remove   # undo
#
# It backs up the edited config, runs nginx -t, restores on failure, and
# reloads only when the test passes.
set -euo pipefail

DOMAIN="webao.miku.pizza"
BEGIN="# BEGIN shinycolors-proxy"
END="# END shinycolors-proxy"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run me with sudo." >&2
  exit 1
fi

find_config() {
  local f
  # The enabled site, through its symlink first.
  for f in $(readlink -f /etc/nginx/sites-enabled/* 2>/dev/null); do
    if grep -q "server_name[[:space:]]\+$DOMAIN" "$f" 2>/dev/null; then
      echo "$f"
      return 0
    fi
  done
  for f in /etc/nginx/sites-available/* /etc/nginx/conf.d/*.conf /etc/nginx/nginx.conf; do
    if [ -f "$f" ] && grep -q "server_name[[:space:]]\+$DOMAIN" "$f" 2>/dev/null; then
      echo "$f"
      return 0
    fi
  done
  return 1
}

CONF="$(find_config)" || {
  echo "Could not find a config containing 'server_name $DOMAIN'. Edit it by hand." >&2
  exit 1
}
echo "Config: $CONF"

if [ "${1:-}" = "--remove" ]; then
  if ! grep -qF "$BEGIN" "$CONF"; then
    echo "The proxy is not present; nothing to remove."
    exit 0
  fi
  cp -a "$CONF" "$CONF.bak.$(date +%s)"
  sed -i "/$BEGIN/,/$END/d" "$CONF"
  if nginx -t && systemctl reload nginx; then
    echo "Proxy removed."
  else
    echo "nginx rejected the config; restoring the backup." >&2
    cp -a "$(ls -t "$CONF".bak.* | head -n1)" "$CONF"
    exit 1
  fi
  exit 0
fi

if grep -qF "$BEGIN" "$CONF"; then
  echo "The proxy is already present; nothing to do."
  exit 0
fi

# Insert the proxy just before the 443 server's 'location / {' block.
awk -v begin="$BEGIN" -v end="$END" '
  /listen 443 ssl;/ { ssl = 1 }
  ssl && !done && /^[[:space:]]*location \/ \{/ {
    print "    " begin;
    print "    location /shinycolors/ {";
    print "        proxy_pass https://cf-static.shinycolors.moe/;";
    print "        proxy_set_header Host cf-static.shinycolors.moe;";
    print "        proxy_ssl_server_name on;";
    print "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;";
    print "        add_header Cache-Control \"public, max-age=31536000, immutable\";";
    print "    }";
    print "    " end;
    print "";
    done = 1;
  }
  { print }
' "$CONF" > "$CONF.new"

if ! grep -qF "$BEGIN" "$CONF.new"; then
  echo "Could not find the 443 server block to patch (no change made)." >&2
  rm -f "$CONF.new"
  exit 1
fi

cp -a "$CONF" "$CONF.bak.$(date +%s)"
mv "$CONF.new" "$CONF"

if nginx -t && systemctl reload nginx; then
  echo "Proxy added (backup saved next to the config)."
else
  echo "nginx rejected the config; restoring the backup." >&2
  cp -a "$(ls -t "$CONF".bak.* | head -n1)" "$CONF"
  nginx -t || true
  exit 1
fi

echo -n "Check from the server: "
curl -sk -o /dev/null -w '%{http_code}\n' -H "Host: $DOMAIN" \
  "https://localhost/shinycolors/spine/idols/stand/1040260010/data.atlas" || true
