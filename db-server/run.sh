#!/usr/bin/env bash
# What the server has room for. Read only; nothing about the other sites on it.
echo "os: $(. /etc/os-release; echo "$PRETTY_NAME") $(uname -m) kernel $(uname -r) virt=$(systemd-detect-virt 2>/dev/null)"
echo "cpu: $(nproc) x $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2) load $(cut -d' ' -f1-3 /proc/loadavg) up $(uptime -p)"
free -m; df -hT -x tmpfs -x devtmpfs -x overlay | awk '{print $2,$3,$4,$5,$6,$7}'
echo "sar cpu idle: $(vmstat 1 4 | tail -1 | awk '{print $15"% idle, io wait "$16"%"}')"
echo "selinux: $(getenforce 2>/dev/null) cgroup: $(stat -fc %T /sys/fs/cgroup)"
for c in docker podman psql pg_dump csf firewall-cmd nft lsws litespeed httpd restic rclone; do p=$(command -v $c 2>/dev/null) && echo "has $c: $p"; done
[ -d /usr/local/lsws ] && echo "litespeed: yes"
if command -v docker >/dev/null; then docker version --format 'docker {{.Server.Version}}' 2>&1 | head -1; docker compose version 2>&1 | head -1; echo "containers running: $(docker ps -q 2>/dev/null | wc -l) of $(docker ps -aq 2>/dev/null | wc -l)"; docker info --format 'driver {{.Driver}} root {{.DockerRootDir}}' 2>/dev/null; fi
systemctl is-active postgresql docker containerd csf lfd firewalld mysqld mariadb 2>/dev/null | paste -sd' ' | sed 's/^/active(postgresql docker containerd csf lfd firewalld mysqld mariadb): /'
echo "listening ports: $(ss -Hltn | awk '{n=split($4,a,":"); print a[n]}' | sort -nu | paste -sd' ')"
echo "wabek services: $(systemctl is-active wabek-baileys wabek-voice 2>/dev/null | paste -sd' ')"
dnf -q list --available 'docker-ce' 'podman' 'postgresql17*' 2>/dev/null | awk '{print $1,$2,$3}' | head -8
