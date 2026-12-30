#!/usr/bin/env bash
# How far the database is from London and Frankfurt (AWS), measured from the server: TCP connect time.
for h in ec2.eu-west-2.amazonaws.com ec2.eu-central-1.amazonaws.com ec2.eu-west-1.amazonaws.com ec2.eu-north-1.amazonaws.com; do
  for i in $(seq 15); do curl -s -o /dev/null -w '%{time_namelookup} %{time_connect}\n' --max-time 4 https://$h/; done | awk -v h=$h '{print ($2-$1)*1000}' | sort -n | awk -v h=$h '{a[NR]=$1} END {printf "%s median %.1f ms (min %.1f)\n",h,a[int((NR+1)/2)],a[1]}'
done
