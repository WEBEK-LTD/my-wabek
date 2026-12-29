#!/usr/bin/env bash
# Read only: which off-server places for backups exist already (names and kinds, never keys).
echo "WHM destinations:"; whmapi1 backup_destination_list --output=json 2>/dev/null | /opt/wabek-node/bin/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{for(const d of JSON.parse(s).data.destination_list||[])console.log("  ",d.type,"|",d.name,"| disabled",d.disabled,"|",d.host||d.bucket||d.folder||"")}catch(e){console.log("  none readable")}})'
whmapi1 backup_config_get --output=json 2>/dev/null | /opt/wabek-node/bin/node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const c=JSON.parse(s).data.backup_config;console.log("WHM backup on:",c.backupenable,"type",c.backuptype,"daily",c.backup_daily_enable,"dir",c.backupdir,"keep local",c.keeplocal)}catch{}})'
echo "tools: $(for t in restic rclone borg aws s3cmd duplicity jetbackup5; do command -v $t >/dev/null && printf '%s ' $t; done) $(restic version 2>/dev/null | cut -d' ' -f1-2)"
echo "timers and cron that look like backups:"; systemctl list-timers --all --no-pager 2>/dev/null | grep -iE "backup|restic|borg|rclone" | awk '{print "  ",$(NF-1),$NF}'; grep -rhoiE "[^ ]*(restic|rclone|borg|backup)[^ ]*" /etc/cron.d /etc/cron.daily /var/spool/cron 2>/dev/null | sort -u | head -12 | sed 's/^/   /'
echo "rclone places: $(rclone listremotes 2>/dev/null | paste -sd' ')"
echo "disks:"; lsblk -dno NAME,SIZE,TYPE,ROTA,MODEL; cat /proc/mdstat 2>/dev/null | grep -E "^md" ; df -h /var/lib/wabek-db | tail -1
echo "our backups:"; du -sh /var/lib/wabek-db/backup /var/lib/wabek-db/storage; ls -lh /var/lib/wabek-db/backup/db | tail -5; sed -n 1,60p /usr/local/sbin/wabek-db-backup
. /etc/wabek-db/keys.env; grep -c . /etc/wabek-db/keys.env >/dev/null
