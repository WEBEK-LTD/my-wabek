#!/usr/bin/env bash
# on-runner
# The same page that hung, with fresh addresses and normal use, on both versions.
set -uo pipefail
P=https://6b3437bffa1b38d55a749a46--wabek.netlify.app
run() { local b=$1 n=$2 c=$3 f=/tmp/r$RANDOM; seq 1 $n | xargs -P $c -I{} curl -s -m 60 -o /dev/null -w '%{http_code} %{exitcode} %{time_total} %{time_connect} %{time_appconnect}\n' "$b?z=$RANDOM{}" > $f; echo "$(awk '{print $1,$2}' $f | sort | uniq -c | paste -sd';') middle/max $(sort -k3 -n $f | awk '{a[NR]=$3} END {print a[int((NR+1)/2)]"/"a[NR]}')$(awk '$3>5{print " SLOW "$0}' $f | head -3 | paste -sd';')"; }
for r in 1 2 3; do
 ( echo "new  plans $(run $P/api/plans 60 10)" ) & ( echo "live plans $(run https://waabek.com/api/plans 60 10)" ) & wait
 ( echo "new  blog  $(run $P/blog 30 6)" ) & ( echo "live blog  $(run https://waabek.com/blog 30 6)" ) & wait
done
ssh wabek-host 'journalctl -u wabek-db-rest -u wabek-db-gw -u wabek-db-long --since -40min --no-pager -o cat | grep -iE "error|timeout|refused|aborted" | cut -c1-200 | sort | uniq -c | sort -rn | head -5' 2>/dev/null; echo end
