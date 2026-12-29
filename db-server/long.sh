#!/usr/bin/env bash
# The part that puts long requests back together, behind the key check of the database's own gateway.
set -euo pipefail; umask 022
NODE=/opt/wabek-node/bin/node; [ -x $NODE ] || { echo "no node"; exit 1; }
C=/etc/wabek-db/Caddyfile; IMG=$(awk -F= '/^Image=/{print $2}' /etc/containers/systemd/wabek-db-gw.container)
install -d -m 755 /opt/wabek-db; echo Ly8gUnVucyBvbiB0aGUgZGF0YWJhc2Ugc2VydmVyICgxMjcuMC4wLjEgb25seSwgYmVoaW5kIHRoZSBrZXkgY2hlY2sgb2YgdGhlIGdhdGV3YXkpLgovLyBXQUJFSyBzZW5kcyBhIHJlcXVlc3Qgd2hvc2UgYWRkcmVzcyB3b3VsZCBiZSB0b28gbG9uZyBmb3IgdGhlIHdlYiBzZXJ2ZXIgYXMgYSBQT1NUIHdpdGgKLy8geyBxdWVyeSwgYm9keSB9IGFuZCBpdHMgcmVhbCBtZXRob2QgaW4geC13YWJlay1sb25nIChsaWIvZGItc2VydmVyLnRzKS4gSGVyZSBpdCBiZWNvbWVzCi8vIHRoZSBvcmlnaW5hbCByZXF1ZXN0IGFnYWluIGFuZCBnb2VzIHRvIFBvc3RnUkVTVC4KY29uc3QgaHR0cCA9IHJlcXVpcmUoJ2h0dHAnKQpjb25zdCBNRVRIT0RTID0gbmV3IFNldChbJ0dFVCcsICdIRUFEJywgJ1BPU1QnLCAnUEFUQ0gnLCAnREVMRVRFJ10pCmNvbnN0IE1BWCA9IDUwICogMTAyNCAqIDEwMjQKCmZ1bmN0aW9uIGNyZWF0ZUxvbmdSZXF1ZXN0cyh7IHBvcnQsIGhvc3QgPSAnMTI3LjAuMC4xJyB9KSB7CiAgcmV0dXJuIGh0dHAuY3JlYXRlU2VydmVyKChyZXEsIHJlcykgPT4gewogICAgY29uc3QgZmFpbCA9IChzdGF0dXMsIG1lc3NhZ2UpID0+IHsgaWYgKCFyZXMuaGVhZGVyc1NlbnQpIHJlcy53cml0ZUhlYWQoc3RhdHVzLCB7ICdjb250ZW50LXR5cGUnOiAnYXBwbGljYXRpb24vanNvbicgfSk7IHJlcy5lbmQoSlNPTi5zdHJpbmdpZnkoeyBtZXNzYWdlIH0pKSB9CiAgICBjb25zdCBtZXRob2QgPSBTdHJpbmcocmVxLmhlYWRlcnNbJ3gtd2FiZWstbG9uZyddIHx8ICcnKQogICAgaWYgKHJlcS5tZXRob2QgIT09ICdQT1NUJyB8fCAhTUVUSE9EUy5oYXMobWV0aG9kKSkgcmV0dXJuIGZhaWwoNDAwLCAnTm90IGEgbG9uZyByZXF1ZXN0JykKICAgIGNvbnN0IHBhcnRzID0gW107IGxldCBzaXplID0gMAogICAgcmVxLm9uKCdlcnJvcicsICgpID0+IHJlcy5kZXN0cm95KCkpCiAgICByZXEub24oJ2RhdGEnLCBkID0+IHsgc2l6ZSArPSBkLmxlbmd0aDsgaWYgKHNpemUgPiBNQVgpIHsgZmFpbCg0MTMsICdUb28gbGFyZ2UnKTsgcmVxLmRlc3Ryb3koKSB9IGVsc2UgcGFydHMucHVzaChkKSB9KQogICAgcmVxLm9uKCdlbmQnLCAoKSA9PiB7CiAgICAgIGxldCBzZW50CiAgICAgIHRyeSB7IHNlbnQgPSBKU09OLnBhcnNlKEJ1ZmZlci5jb25jYXQocGFydHMpLnRvU3RyaW5nKCd1dGY4JykpIH0gY2F0Y2ggeyByZXR1cm4gZmFpbCg0MDAsICdOb3QgSlNPTicpIH0KICAgICAgaWYgKHR5cGVvZiBzZW50Py5xdWVyeSAhPT0gJ3N0cmluZycgfHwgL1tccyNdLy50ZXN0KHNlbnQucXVlcnkpIHx8IChzZW50LmJvZHkgIT09IG51bGwgJiYgdHlwZW9mIHNlbnQuYm9keSAhPT0gJ3N0cmluZycpKSByZXR1cm4gZmFpbCg0MDAsICdOb3QgYSBsb25nIHJlcXVlc3QnKQogICAgICBjb25zdCBoZWFkZXJzID0geyAuLi5yZXEuaGVhZGVycyB9CiAgICAgIGZvciAoY29uc3QgaCBvZiBbJ3gtd2FiZWstbG9uZycsICdjb250ZW50LWxlbmd0aCcsICd0cmFuc2Zlci1lbmNvZGluZycsICdjb25uZWN0aW9uJywgJ2V4cGVjdCddKSBkZWxldGUgaGVhZGVyc1toXQogICAgICBpZiAoc2VudC5ib2R5ID09PSBudWxsKSBkZWxldGUgaGVhZGVyc1snY29udGVudC10eXBlJ10KICAgICAgZWxzZSBoZWFkZXJzWydjb250ZW50LWxlbmd0aCddID0gQnVmZmVyLmJ5dGVMZW5ndGgoc2VudC5ib2R5KQogICAgICBjb25zdCB0byA9IGh0dHAucmVxdWVzdCh7IGhvc3QsIHBvcnQsIG1ldGhvZCwgcGF0aDogYCR7cmVxLnVybC5zcGxpdCgnPycpWzBdfT8ke3NlbnQucXVlcnl9YCwgaGVhZGVycyB9LCBmcm9tID0+IHsKICAgICAgICByZXMud3JpdGVIZWFkKGZyb20uc3RhdHVzQ29kZSwgZnJvbS5oZWFkZXJzKQogICAgICAgIGZyb20ucGlwZShyZXMpCiAgICAgIH0pCiAgICAgIHRvLm9uKCdlcnJvcicsIGUgPT4gZmFpbCg1MDIsIGUuY29kZSB8fCAnTm8gYW5zd2VyJykpCiAgICAgIHJlcy5vbignY2xvc2UnLCAoKSA9PiB0by5kZXN0cm95KCkpCiAgICAgIHRvLmVuZChzZW50LmJvZHkgPz8gdW5kZWZpbmVkKQogICAgfSkKICB9KQp9Cgptb2R1bGUuZXhwb3J0cyA9IHsgY3JlYXRlTG9uZ1JlcXVlc3RzIH0KaWYgKHJlcXVpcmUubWFpbiA9PT0gbW9kdWxlKSBjcmVhdGVMb25nUmVxdWVzdHMoeyBwb3J0OiArcHJvY2Vzcy5lbnYuUkVTVF9QT1JUIH0pLmxpc3RlbigrcHJvY2Vzcy5lbnYuUE9SVCwgJzEyNy4wLjAuMScpCg== | base64 -d > /opt/wabek-db/long-requests.js; chmod 644 /opt/wabek-db/long-requests.js
echo "54326 belongs to: $(ss -Hltnp | grep ':54326 ' | grep -oE '\(\("[^"]+"' | head -1)"
ss -Hltn | grep -q ':54329 ' && ! systemctl is-active -q wabek-db-long && { echo "port 54329 is taken"; exit 1; }
cat > /etc/systemd/system/wabek-db-long.service <<X
[Unit]
Description=WABEK database: long requests
After=network.target
[Service]
Environment=PORT=54329 REST_PORT=54323
ExecStart=$NODE /opt/wabek-db/long-requests.js
DynamicUser=yes
ProtectSystem=strict
ProtectHome=yes
NoNewPrivileges=yes
MemoryMax=1G
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
X
systemctl daemon-reload; systemctl enable -q wabek-db-long; systemctl restart wabek-db-long; sleep 2; echo "long: $(systemctl is-active wabek-db-long)"
if ! grep -q X-Wabek-Long $C; then
  cp -p $C $C.before-long
  awk '/handle_path \/rest\/v1\/\* \{/ && !d {print "\t\t@long {\n\t\t\tmethod POST\n\t\t\tpath /rest/v1/*\n\t\t\theader X-Wabek-Long *\n\t\t}\n\t\thandle @long {\n\t\t\turi strip_prefix /rest/v1\n\t\t\treverse_proxy 127.0.0.1:54329\n\t\t}"; d=1} {print}' $C.before-long > $C
  if ! podman run --rm --network=none -v $C:/etc/caddy/Caddyfile:ro $IMG caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/tmp/wabek-caddy.log 2>&1 </dev/null; then tail -3 /tmp/wabek-caddy.log; cat $C.before-long > $C; echo "gateway settings refused, taken back"; exit 1; fi
fi
systemctl restart wabek-db-gw; sleep 3
. /etc/wabek-db/keys.env
t() { curl -s -m 15 -o /dev/null -w '%{http_code}' "$@"; }
B='{"query":"select=id&limit=1","body":null}'
for g in http://127.0.0.1:54321 https://db.webek.org; do echo "$g normal $(t -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" "$g/rest/v1/users?select=id&limit=1") long $(t -X POST -H 'X-Wabek-Long: GET' -H 'content-type: application/json' -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" -d "$B" $g/rest/v1/users) long without key $(t -X POST -H 'X-Wabek-Long: GET' -d "$B" $g/rest/v1/users) long with public key $(t -X POST -H 'X-Wabek-Long: GET' -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" -d "$B" $g/rest/v1/users)"; done
echo "listening outside this server: $(ss -Hltn | awk '{print $4}' | grep -E ':5432[1-9]$' | grep -v ^127 | wc -l)"
for n in pg rest auth storage gw long; do printf '%s ' "$n=$(systemctl is-active wabek-db-$n)"; done; echo
