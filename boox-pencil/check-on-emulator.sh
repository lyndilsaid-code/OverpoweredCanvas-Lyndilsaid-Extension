#!/usr/bin/env bash
# Starts the app, draws with a pen, presses the buttons and keeps a picture of each step.
set -x
mkdir -p shots
APP=com.lyndilsaid.matita
shot() { adb exec-out screencap -p > "shots/$1.png"; }
pen() { adb shell input stylus swipe "$@"; }
# Taps the middle of the view with this text.
tap() {
	adb shell uiautomator dump /sdcard/ui.xml > /dev/null
	local b
	b=$(adb shell cat /sdcard/ui.xml | grep -o "text=\"$1[^>]*bounds=\"[^\"]*\"" | head -1 | grep -o '\[[0-9,]*\]\[[0-9,]*\]' | tr '][,' '   ')
	set -- $b
	[ $# -eq 4 ] && adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2))
	sleep 2
}
# Writes every text on screen and where it is.
where() {
	adb shell uiautomator dump /sdcard/ui.xml > /dev/null
	adb shell cat /sdcard/ui.xml | grep -o 'text="[^"]\+"[^>]*' | sed 's/text="\([^"]*\)".*bounds="\([^"]*\)".*/PLACE: \2 \1/'
}
# Writes the texts on screen that contain this.
says() {
	adb shell uiautomator dump /sdcard/ui.xml > /dev/null
	echo "SAYS: $(adb shell cat /sdcard/ui.xml | grep -o 'text="[^"]*"' | grep "$1")"
}
adb shell wm size 1404x1872
adb shell wm density 227
sleep 3
adb install -r apk/*.apk
adb logcat -c
adb shell am start -W -n $APP/.MainActivity
sleep 4
shot 1-start
pen 200 500 1200 600 600
pen 200 700 1200 1100 900
pen 300 1300 1100 800 400
sleep 1
shot 2-strokes
tap Ridisegna
shot 3-redrawn
says Ridisegnato
tap Annulla
tap Matita
shot 4-pencil
where
tap Chiudi
tap Info
shot 5-info
says Android
adb shell am force-stop $APP
adb shell am start -W -n $APP/.MainActivity --ez boox true
sleep 4
pen 200 500 1200 600 600
sleep 1
shot 6-boox-mode1
where
# Modes 2 and 3 stop here: Onyx's ARM code uses instructions the emulator's translator lacks.
adb logcat -d > shots/log.txt
grep -E " W Matita|Fatal signal|ANR in|F DEBUG" shots/log.txt | head -40
grep -A20 "FATAL EXCEPTION" shots/log.txt && exit 1
exit 0
