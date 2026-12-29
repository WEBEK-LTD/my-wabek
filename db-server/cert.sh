#!/usr/bin/env bash
# Why db.webek.org has no certificate yet (and asks again).
D=db.webek.org; o=$(/scripts/whoowns $D); echo "same account as wa: $([ "$o" = "$(/scripts/whoowns wa.webek.org)" ] && echo yes || echo no)"
curl -s -m 8 -o /dev/null -w 'https %{http_code} %{errormsg}\n' https://$D/
echo | openssl s_client -connect $D:443 -servername $D 2>/dev/null | openssl x509 -noout -issuer -ext subjectAltName -dates 2>/dev/null | grep -E "issuer|not" 
r=$(uapi --user=$o DomainInfo single_domain_data domain=$D 2>/dev/null | awk '/documentroot/{print $2;exit}'); mkdir -p $r/.well-known/acme-challenge; echo hi > $r/.well-known/acme-challenge/wabek-t; chown -R $o:$o $r/.well-known; echo "http check: $(curl -s -m 8 http://$D/.well-known/acme-challenge/wabek-t | head -c 60)"; rm -f $r/.well-known/acme-challenge/wabek-t
timeout 400 /usr/local/cpanel/bin/autossl_check --user=$o 2>&1 | grep -iE "$D|error|limit|queue|provider|complete" | grep -vE "(www|mail|webmail|cpanel|webdisk|cpcontacts|cpcalendars|autodiscover)\.$D" | cut -c1-260 | tail -14
sleep 20; curl -s -m 8 -o /dev/null -w 'https %{http_code} %{errormsg}\n' https://$D/
