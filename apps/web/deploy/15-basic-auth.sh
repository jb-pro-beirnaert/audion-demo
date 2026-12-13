#!/bin/sh
# Optional Basic Auth on the whole demo (front, /api, SSE). Run by the nginx image's
# entrypoint before the templates are rendered. With BASIC_AUTH_USER and
# BASIC_AUTH_PASSWORD set, nginx asks for them; with either empty, the demo stays open.
set -eu

conf=/etc/nginx/basic-auth.conf
if [ -n "${BASIC_AUTH_USER:-}" ] && [ -n "${BASIC_AUTH_PASSWORD:-}" ]; then
  case "$BASIC_AUTH_USER" in
    *:*) echo "BASIC_AUTH_USER must not contain ':'" >&2; exit 1 ;;
  esac
  # nginx reads the {PLAIN} scheme as is; the file never leaves the container.
  printf '%s:{PLAIN}%s\n' "$BASIC_AUTH_USER" "$BASIC_AUTH_PASSWORD" > /etc/nginx/.htpasswd
  chmod 640 /etc/nginx/.htpasswd
  chgrp nginx /etc/nginx/.htpasswd
  printf 'auth_basic "Audion demo";\nauth_basic_user_file /etc/nginx/.htpasswd;\n' > "$conf"
  echo "basic-auth: enabled for user $BASIC_AUTH_USER"
else
  : > "$conf"
  echo "basic-auth: disabled (BASIC_AUTH_USER or BASIC_AUTH_PASSWORD empty)"
fi
