#!/bin/sh
# usage: scripts/serve-dist.sh [port]   serves dist/client with the production nginx.conf in Docker
set -e
cd "$(dirname "$0")/.."
PORT=${1:-8088}
docker rm -f lily-web-dist >/dev/null 2>&1 || true
sed "s/__PORT__/80/" nginx.conf > dist/nginx.conf
docker run -d --name lily-web-dist -p "$PORT:80" \
  -v "$PWD/dist/client:/usr/share/nginx/html:ro" \
  -v "$PWD/dist/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$PWD/dist/redirects.map:/etc/nginx/redirects.map:ro" nginx:alpine >/dev/null
# On a Linux host Docker gives the container a bridge and a veth. Their IPv6 link-local addresses stay tentative for
# 1 to 2 s after `docker run` returns, and when one becomes valid Chrome fails each request it is resolving or
# connecting with ERR_NETWORK_CHANGED. The consent check lost its Google Analytics download to that (#628). So a
# check may start only once no address is tentative. The count bounds the wait at 10 s, for an address that stays so.
if [ "$(uname)" = Linux ] && command -v ip >/dev/null 2>&1; then
  tries=0
  while [ "$tries" -lt 100 ] && ip -6 addr show tentative | grep -q .; do
    tries=$((tries + 1))
    sleep 0.1
  done
fi
echo "http://127.0.0.1:$PORT"
