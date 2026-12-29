#!/usr/bin/env bash
# on-runner
# The unpublished version of the site on Netlify: does it reach the new database?
set -uo pipefail
P=https://6b3437bffa1b38d55a749a46--wabek.netlify.app
for u in /api/plans /api/seo/public /auth/login /pricing /api/auth/me /blog; do echo "$u $(for i in 1 2 3; do curl -s -m 30 -o /tmp/o -w '%{http_code}/%{time_total} ' $P$u; done) $(wc -c < /tmp/o)b"; done
curl -s $P/api/plans | head -c 200; echo
echo "live site: $(for i in 1 2 3; do curl -s -m 30 -o /dev/null -w '%{http_code}/%{time_total} ' https://waabek.com/api/plans; done)"
seq 1 200 | xargs -P 25 -I{} curl -s -m 30 -o /dev/null -w '%{http_code}\n' "$P/api/plans?x={}" | sort | uniq -c
ssh wabek-host 'f=$(ls /etc/apache2/logs/domlogs/db.webek.org-ssl_log /usr/local/apache/domlogs/db.webek.org-ssl_log 2>/dev/null | head -1); echo "log: $(tail -n 400 $f | awk "{print \$1, \$9}" | sort | uniq -c | sort -rn | head -12)"; tail -n 3 $f | cut -c1-220; imunify360-agent blacklist ip list --limit 5 2>/dev/null | head -5' 2>/dev/null
