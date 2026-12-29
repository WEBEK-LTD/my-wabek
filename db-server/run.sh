#!/usr/bin/env bash
# Why db.webek.org has no certificate yet.
D=db.webek.org; o=$(/scripts/whoowns $D)
r=$(grep -h -A12 "ServerName $D" /etc/apache2/conf/httpd.conf | awk '/DocumentRoot/{print $2;exit}'); echo "root found: $([ -n "$r" ] && [ -d "$r" ] && echo yes || echo "no ($r)")"
mkdir -p $r/.well-known/acme-challenge; echo hi > $r/.well-known/acme-challenge/wabek-t; chown -R $o:$o $r/.well-known
echo "http check: $(curl -s -m 8 -w ' %{http_code}' http://$D/.well-known/acme-challenge/wabek-t | head -c 60)"; rm -f $r/.well-known/acme-challenge/wabek-t
timeout 420 /usr/local/cpanel/bin/autossl_check --user=$o > /tmp/wabek-ssl.log 2>&1; echo "rc $? lines $(wc -l < /tmp/wabek-ssl.log)"
tail -12 /tmp/wabek-ssl.log | cut -c1-240
L=$(ls -1dt /var/cpanel/logs/autossl/*/ | head -1); ls $L; grep -hE "$D|error|rate|limit|wildcard" $L/txt 2>/dev/null | cut -c1-260 | tail -14
curl -s -m 8 -o /dev/null -w 'https %{http_code} %{errormsg}\n' https://$D/ || true
rm -f /tmp/wabek-ssl.log
