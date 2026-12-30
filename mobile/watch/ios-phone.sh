#!/usr/bin/env bash
# From mobile/, after "expo prebuild": the phone app as it is released, for the simulator.
set -eu
P=../pictures; mkdir -p $P; T=$(mktemp -d)
(cd ios && xcodebuild -workspace WABEK.xcworkspace -scheme WABEK -configuration Release -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$T" CODE_SIGNING_ALLOWED=NO ONLY_ACTIVE_ARCH=NO ARCHS=arm64 build) > $P/phone-build.log 2>&1 ||
  { grep -E "error:" $P/phone-build.log | sort -u | head -40; tail -5 $P/phone-build.log; exit 1; }
APP=$(find "$T/Build/Products" -name WABEK.app -maxdepth 2 | head -1)
ls "$APP/Watch/WabekWatch.app/Info.plist"
plutil -p "$APP/Watch/WabekWatch.app/Info.plist" | grep -E "WKCompanion|CFBundleShortVersion|CFBundleVersion|WKApplication"
pick() { xcrun simctl list devices available -j | python3 -c "
import json,sys
print([x for k,v in json.load(sys.stdin)['devices'].items() if 'iOS' in k for x in v if sys.argv[1] in x['name']][-1]['udid'])" "$1"; }
for d in "iPad Pro 13-inch" "iPhone 17 Pro Max"; do
  D=$(pick "$d"); xcrun simctl boot "$D"; xcrun simctl bootstatus "$D" -b > /dev/null
  xcrun simctl install "$D" "$APP"; xcrun simctl launch "$D" com.webek.wabek; sleep 25
  xcrun simctl io "$D" screenshot "$P/$(echo "$d" | tr ' ' '-').png"
  xcrun simctl spawn "$D" launchctl list | grep -q com.webek.wabek || { echo "::error::The app closed on $d"; exit 1; }
  xcrun simctl shutdown "$D"
done
