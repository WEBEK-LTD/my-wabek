#!/usr/bin/env bash
# On the running tablet emulator: the native tests of replies, then the app upright and on its side.
set -eu
A=com.webek.wabek; mkdir -p pictures
# The emulator drops the line now and then ("error: closed"): ask again.
adbs() { for i in 1 2 3 4; do adb "$@" && return 0; sleep 4; adb wait-for-device; done; return 1; }
T=$(find mobile/modules/wabek-link/android -name '*-androidTest.apk' | head -1)
adb install -r "$T"
adb shell am instrument -w com.webek.wabek.link.test/androidx.test.runner.AndroidJUnitRunner | tee pictures/reply-tests.txt
grep -q '^OK (' pictures/reply-tests.txt
adb install -r mobile/android/app/build/outputs/apk/release/app-release.apk
adb shell settings put system accelerometer_rotation 0
adb shell am start -W -n $A/.MainActivity; sleep 25
n=0
for r in 0 1 0; do
  adbs shell settings put system user_rotation $r; sleep 5
  adbs exec-out screencap -p > "pictures/tablet-$((n += 1))-$r.png"
done
adb shell dumpsys activity activities | grep -m1 -iE "requestedOrientation|mLastReportedConfig" || true
adbs shell pidof $A
adb logcat -d | grep -E "FATAL EXCEPTION" -A25 > pictures/crash.txt || true
[ ! -s pictures/crash.txt ] || { cat pictures/crash.txt; exit 1; }
