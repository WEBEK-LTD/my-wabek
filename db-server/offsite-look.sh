#!/usr/bin/env bash
# Read only: is the whole server copied somewhere by another program already?
ls -la /var/log/comet_backup.log 2>/dev/null; tail -n 6 /var/log/comet_backup.log 2>/dev/null | cut -c1-200
grep -rhE "comet_backup" /etc/cron.d /var/spool/cron 2>/dev/null | sed -E 's/(pass|key|secret|token)[^ ]*/\1…/Ig' | cut -c1-200
ls -d /opt/comet* /etc/comet* 2>/dev/null; systemctl is-active comet-backup backup-tool jetbackup5d jetmongod 2>/dev/null | paste -sd' '
sq() { grep -E "^$1=" /etc/wabek-baileys.env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
echo "old storage answers: $(curl -s -m 15 -o /dev/null -w '%{http_code}' -H "apikey: $(sq SUPABASE_SERVICE_KEY)" -H "Authorization: Bearer $(sq SUPABASE_SERVICE_KEY)" $(sq SUPABASE_URL)/storage/v1/bucket)"
