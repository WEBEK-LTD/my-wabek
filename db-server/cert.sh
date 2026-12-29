#!/usr/bin/env bash
# The check folder of db.webek.org readable for the web server, then the certificate.
umask 022; D=db.webek.org; o=$(/scripts/whoowns $D)
r=$(grep -h -A12 "ServerName $D" /etc/apache2/conf/httpd.conf | awk '/DocumentRoot/{print $2;exit}')
w=$(grep -h -A12 "ServerName wa.webek.org" /etc/apache2/conf/httpd.conf | awk '/DocumentRoot/{print $2;exit}')
stat -c 'before %a %U:%G' $r $r/.well-known $r/.well-known/acme-challenge | paste -sd' '; stat -c 'wa %a %U:%G' $w $w/.well-known 2>/dev/null | paste -sd' '
stat -c '%a %n' /etc/apache2/conf/httpd.conf /etc/apache2/conf.d/userdata/ssl/2_4/$o/{db,wa}.webek.org{,/*.conf} 2>/dev/null
chmod 755 $r/.well-known $r/.well-known/acme-challenge; chmod --reference=$w $r; chown --reference=$w $r
chmod 755 /etc/apache2/conf.d/userdata/{std,ssl}/2_4/$o/$D; chmod 644 /etc/apache2/conf.d/userdata/ssl/2_4/$o/$D/wabek-db.conf
echo hi > $r/.well-known/acme-challenge/wabek-t; chown $o:$o $r/.well-known/acme-challenge/wabek-t
echo "http check: $(curl -s -m 8 -w ' %{http_code}' http://$D/.well-known/acme-challenge/wabek-t | head -c 60)"; rm -f $r/.well-known/acme-challenge/wabek-t
timeout 420 /usr/local/cpanel/bin/autossl_check --user=$o >/dev/null 2>&1
L=$(ls -1dt /var/cpanel/logs/autossl/*/ | head -1); grep -hE "db\.webek\.org|rate|installed" $L/txt | cut -c1-230 | tail -8
for i in $(seq 1 15); do curl -s -m 8 -o /dev/null https://$D/ && break; sleep 5; done; curl -s -m 8 -o /dev/null -w 'https %{http_code} %{errormsg}\n' https://$D/ || true
echo "sites answering 5xx or nothing: $(for d in $(awk -F: '{print $1}' /etc/trueuserdomains); do c=$(curl -sk -m 8 -o /dev/null -w '%{http_code}' --resolve $d:443:127.0.0.1 https://$d/); case $c in 5*|000) echo x;; esac; done | wc -l) of $(wc -l < /etc/trueuserdomains)"
