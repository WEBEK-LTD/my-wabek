#!/usr/bin/env bash
# From mobile/, after "expo prebuild": builds the Apple Watch app and takes its pictures.
set -eu
P=../pictures; mkdir -p $P; T=$(mktemp -d)
(cd ios && xcodebuild -project WABEK.xcodeproj -target WabekWatch -configuration Debug -sdk watchsimulator SYMROOT="$T" CODE_SIGNING_ALLOWED=NO build) > $P/watch-build.log 2>&1 ||
  { grep -E "error:" $P/watch-build.log | sort -u | head -40; tail -5 $P/watch-build.log; exit 1; }
APP=$(find "$T" -name WabekWatch.app -maxdepth 3 | head -1)
# Any large watch will do; Apple takes the pictures of one size for all.
D=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=[(k,x) for k,v in json.load(sys.stdin)['devices'].items() if 'watchOS' in k for x in v]
best=[x for k,x in d if 'Ultra 3' in x['name']] or [x for k,x in d if '46mm' in x['name']] or [x for k,x in d]
print(best[-1]['udid']); print(best[-1]['name'],file=sys.stderr)")
xcrun simctl boot "$D"; xcrun simctl bootstatus "$D" -b > /dev/null
xcrun simctl install "$D" "$APP"
shot() { # name, language, chat
  xcrun simctl terminate "$D" com.webek.wabek.watchkitapp 2>/dev/null || true
  if [ -n "$2" ]; then export SIMCTL_CHILD_WABEK_DEMO=$2; else unset SIMCTL_CHILD_WABEK_DEMO; fi
  if [ -n "$3" ]; then export SIMCTL_CHILD_WABEK_OPEN=$3; else unset SIMCTL_CHILD_WABEK_OPEN; fi
  xcrun simctl launch "$D" com.webek.wabek.watchkitapp; sleep 8
  xcrun simctl io "$D" screenshot "$P/watch-$1.png"
}
shot start '' ''
for l in en ar; do shot "$l-chats" $l ''; shot "$l-chat" $l 1; done
xcrun simctl shutdown "$D"
