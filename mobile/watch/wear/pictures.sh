#!/usr/bin/env bash
# The watch app with invented chats, in English and Arabic (the running emulator, a debug build).
set -eu
A=com.webek.wabek; mkdir -p pictures
adb install -r mobile/watch/wear/build/outputs/apk/debug/WABEK-Wear-debug.apk
adb shell settings put global animator_duration_scale 0
adb shell svc power stayon true; adb shell settings put system screen_off_timeout 600000; adb shell settings put global ambient_enabled 0 || true
# A fresh emulator shows its own "Starting…" for a while, then the watch face comes to the front.
sleep 75; WAIT=20
shot() { # name, then the extras
  local name=$1; shift
  adb shell am force-stop $A; adb shell am start -W -n $A/.wear.MainActivity "$@"; sleep "$WAIT"; WAIT=8
  adb exec-out screencap -p > "pictures/$name.png"
}
shot start
for l in en ar; do shot "$l-chats" --es demo $l; shot "$l-chat" --es demo $l --es open 0; done
adb logcat -d | grep "FATAL EXCEPTION" -A12 > pictures/crash.txt || true
[ ! -s pictures/crash.txt ] || { cat pictures/crash.txt; exit 1; }
