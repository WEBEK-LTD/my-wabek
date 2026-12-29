#!/usr/bin/env bash
# https://db.webek.org → the database on this server: /rest/v1/ and /storage/v1/ only, a caller needs a key.
set -euo pipefail; umask 022
DOMAIN=db.webek.org; PORT=54321; root=webek.org; sub=db
owner=$(/scripts/whoowns "$DOMAIN" 2>/dev/null || true)
ip=$(curl -fsS4 https://api.ipify.org); dns=$(getent ahostsv4 $DOMAIN | awk 'NR==1{print $1}' || true); echo "dns: ${dns:-none}, server: $ip"
if [ -z "$owner" ]; then
  owner=$(/scripts/whoowns "$(/bin/echo wa.webek.org)" 2>/dev/null || true); r=$(/scripts/whoowns $root 2>/dev/null || true); [ -n "$r" ] && owner=$r
  uapi --user="$owner" SubDomain addsubdomain domain=$sub rootdomain=$root dir=$DOMAIN disallowdot=0 >/tmp/wabek-subdomain.log 2>&1 || true
  [ "$(/scripts/whoowns "$DOMAIN" 2>/dev/null || true)" = "$owner" ] || { cat /tmp/wabek-subdomain.log; echo "ERROR: cPanel refused $DOMAIN"; exit 1; }
fi
# ModSecurity reads database filters as attacks; the key check stands in for it on this address.
conf="<IfModule security2_module>
  SecRuleEngine Off
</IfModule>
<IfModule mod_security2.c>
  SecRuleEngine Off
</IfModule>
<IfModule mod_proxy.c>
  ProxyPreserveHost On
  ProxyRequests Off
  ProxyTimeout 120
  ProxyPass /rest/v1/ http://127.0.0.1:$PORT/rest/v1/ retry=0
  ProxyPass /storage/v1/ http://127.0.0.1:$PORT/storage/v1/ retry=0
</IfModule>"
base=/etc/apache2/conf.d/userdata
for k in std ssl; do mkdir -p $base/$k/2_4/$owner/$DOMAIN; done
# Plain http would carry the key in the open: only the encrypted address is connected.
printf '# WABEK database (db-server/address.sh)\n%s\n' "$conf" > $base/ssl/2_4/$owner/$DOMAIN/wabek-db.conf
/scripts/rebuildhttpdconf >/dev/null
if ! /usr/sbin/apachectl -t >/dev/null 2>&1 && ! /usr/sbin/httpd -t >/dev/null 2>&1; then
  rm -f $base/ssl/2_4/$owner/$DOMAIN/wabek-db.conf; /scripts/rebuildhttpdconf >/dev/null; echo "ERROR: settings refused, taken back"; exit 1; fi
# The gateway listens for this host name too.
sed -i "s#^http://127.0.0.1:$PORT {#http://127.0.0.1:$PORT, http://$DOMAIN:$PORT {#" /etc/wabek-db/Caddyfile
for f in storage; do sed -i "s#^STORAGE_PUBLIC_URL=.*#STORAGE_PUBLIC_URL=https://$DOMAIN#" /etc/wabek-db/$f.env; done
systemctl restart wabek-db-gw wabek-db-storage
/scripts/restartsrv_httpd >/dev/null 2>&1
ok() { curl -s -o /dev/null -m 10 https://$DOMAIN/; }
if ! ok; then echo "asking for a certificate"; timeout 420 /usr/local/cpanel/bin/autossl_check --user="$owner" 2>&1 | grep -F "$DOMAIN" | tail -5 || true; for _ in $(seq 1 12); do ok && break; sleep 5; done; fi
ok && echo "certificate ok" || echo "NO trusted certificate yet"
. /etc/wabek-db/keys.env; H=(-H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY")
for u in "/rest/v1/users?select=id&limit=1" "/storage/v1/bucket" "/auth/v1/settings" "/"; do echo "$u no key $(curl -s -m 10 -o /dev/null -w '%{http_code}' "https://$DOMAIN$u") key $(curl -s -m 10 -o /dev/null -w '%{http_code}' "${H[@]}" "https://$DOMAIN$u")"; done
echo "http: $(curl -s -m 10 -o /dev/null -w '%{http_code}' "${H[@]}" "http://$DOMAIN/rest/v1/users?select=id&limit=1")"
command -v imunify360-agent >/dev/null && echo "imunify360: yes" || true
grep -E "<(perClientConnLimit|staticReqPerSec|dynReqPerSec|softLimit|hardLimit|maxReqBodySize)>" /usr/local/lsws/conf/httpd_config.xml 2>/dev/null | tr -d ' ' | paste -sd' ' || true
