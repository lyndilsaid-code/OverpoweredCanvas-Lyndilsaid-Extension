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
# How many dark pixels each stroke's band has on screen: the pictures cannot be read from the log.
dark() {
	adb exec-out screencap > /tmp/raw.bin
	python3 - "$@" <<'PY'
import struct, sys
b = open("/tmp/raw.bin", "rb").read()
w, h = struct.unpack("<II", b[:8])
px = b[len(b) - w * h * 4:]
out = []
for band in sys.argv[2:]:
    t, d = map(int, band.split("-"))
    out.append("%s=%d" % (band, sum(1 for i in range(t * w, d * w) if px[i * 4 + 1] < 128)))
print("DARK:", sys.argv[1], *out)
PY
}
adb shell wm size
adb install -r apk/*.apk
adb logcat -c
where_all() {
	adb shell uiautomator dump /sdcard/ui.xml > /dev/null
	adb shell cat /sdcard/ui.xml | grep -oE '(text|content-desc)="[^"]+"' | sort -u | head -60 | sed 's/^/SHEET: /'
}
press() {
	adb shell uiautomator dump /sdcard/ui.xml > /dev/null
	local b
	b=$(adb shell cat /sdcard/ui.xml | grep -oE "(text|content-desc)=\"[[:space:]]*$1[^>]*bounds=\"[^\"]*\"" | head -1 | grep -o '\[[0-9,]*\]\[[0-9,]*\]' | tr '][,' '   ')
	set -- $b
	[ $# -eq 4 ] && adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)) || echo "SAYS: no button"
	sleep 2
}
mkdir -p shots
case "$1" in
read)
timeout 60 adb shell am start -W -n $APP/.PaperActivity
sleep 8
timeout 400 node boox-pencil/read-on-emulator.mjs || READ_FAILED=1
;;
book)
timeout 60 adb shell am start -W -n $APP/.PaperActivity
sleep 8
timeout 200 node boox-pencil/book-on-emulator.mjs || READ_FAILED=1
;;
test)
timeout 40 adb shell am start -W -n $APP/.MainActivity
sleep 4
shot 1-start
pen 40 200 280 240 600
pen 40 280 280 400 900
pen 60 480 260 300 400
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
timeout 40 adb shell am start -W -n $APP/.MainActivity --ez boox true
sleep 4
pen 40 200 280 240 600
sleep 1
sleep 1
shot 6-boox-mode1
where
pen 40 280 280 400 900
sleep 1
shot 7-boox-fast
dark before 190-250 270-410 415-435 436-455 456-475 495-515
says Schermo
# Out of the app and back: the page in front must be whole again.
adb shell input keyevent 3
sleep 2
timeout 40 adb shell am start -W -n $APP/.MainActivity --ez boox true
sleep 3
dark front-back 190-250 270-410
# The way without waiting, then the ordinary one: the same strokes must be on screen in both.
for i in 1; do
	tap Diretta
	sleep 1
	pen 40 $((400 + i * 20)) 280 $((410 + i * 20)) 700
	sleep 1
	shot 7-way-$i
	dark way-$i 190-250 270-410 415-435 436-455 456-475 495-515
done
tap Nuovo
sleep 1
pen 40 500 280 510 700
sleep 1
shot 7-way-old
dark way-old 190-250 270-410 415-435 436-455 456-475 495-515
says Vecchio
adb shell input keyevent 3
sleep 2
timeout 40 adb shell am start -W -n $APP/.MainActivity --ez boox true
sleep 3
shot 7-way-back
dark way-back 190-250 270-410 415-435 436-455 456-475 495-515
tap Ridisegna
says Ridisegnato
tap Info
says Android
# Modes 2 and 3 stop here: Onyx's ARM code uses instructions the emulator's translator lacks.
# (Before 0.13: screens F, G and K did too.)
;;
sheets)
# The sheets: a new one, a stroke, a zoom with two taps on +, out of the app and back.
timeout 40 adb shell am start -W -n $APP/.PaperActivity
sleep 8
shot 8-sheets
where
tap "New sheet"
sleep 2
shot 9-sheet
where_all
pen 60 300 240 330 500
pen 60 400 240 380 700
sleep 2
shot 10-sheet-strokes
adb shell am force-stop $APP
timeout 40 adb shell am start -W -n $APP/.PaperActivity
sleep 6
shot 11-sheets-again
where
adb shell run-as $APP sh -c "'cat files/notes/*.canvas'" | tr -d ' \t' | grep -oE '"tool":"[a-z]*"|"nodes"' | sort | uniq -c | sed 's/^/KEPT: /'
# As on a Boox, without its ink (it cannot run here): the sheet moves, is tidied up, and closed.
adb shell am force-stop $APP
adb shell run-as $APP sh -c "'mkdir -p shared_prefs; echo \"<map><int name=\\\"method\\\" value=\\\"0\\\" /></map>\" > shared_prefs/ink.xml; cat shared_prefs/ink.xml'"
timeout 40 adb shell am start -W -n $APP/.PaperActivity --ez boox true
sleep 6
tap "New sheet"
sleep 2
pen 60 300 240 330 500
sleep 2
adb shell input touchscreen swipe 200 450 90 350 700
sleep 2
shot 12-as-boox
adb shell input keyevent 4
sleep 3
shot 13-as-boox-home
where
tap Diagnos
sleep 1
where_all | grep -iE "pulizie|redrawn|Foglio" | head
;;
own-*)
# Our own pencil on a sheet ($1 = own-1 or own-2, its two ways to the screen): the page must show the
# very strokes the layer held, and then the layer goes.
WAY=${1#own-}
prefs() { adb shell run-as $APP sh -c "'mkdir -p shared_prefs; echo \"<map><int name=\\\"method\\\" value=\\\"0\\\" /><int name=\\\"pencil\\\" value=\\\"$1\\\" /></map>\" > shared_prefs/ink.xml; cat shared_prefs/ink.xml'"; }
# The app must have run once to have a folder.
prefs $WAY
# Large enough for the whole pen bar.
adb shell wm size 720x1280
timeout 40 adb shell am start -W -n $APP/.PaperActivity --ez boox true
sleep 7
# The first start of the page may take long.
for try in 1 2 3 4; do
	press "New sheet"
	adb shell uiautomator dump /sdcard/ui.xml > /dev/null
	adb shell cat /sdcard/ui.xml | grep -q "Pen, Black" && break
	sleep 3
done
press "Pen, Black"
press Pencil
# A finger on the sheet closes the pen's panel.
adb shell input tap 400 1000
sleep 2
where_all | grep -i pencil
B="290-330 390-430 540-620 700-760"
dark empty $B
pen 160 310 560 310 900
pen 160 410 560 410 900
pen 160 560 560 600 300
sleep 2
shot 14-live
dark live $B
# Another tool: the page takes the strokes over, and the layer goes.
press Eraser
shot 15-page
dark page $B
press "Pencil, Black"
pen 160 730 560 730 700
sleep 1
dark and-one-more $B
adb shell input keyevent 4
sleep 4
tap Diagnos
sleep 1
adb shell uiautomator dump /sdcard/ui.xml > /dev/null
adb shell cat /sdcard/ui.xml | sed 's/&#10;/\n/g' | grep -A26 "LA NOSTRA MATITA" | cut -c1-300 | sed 's/^/OWN: /'
;;
esac
adb logcat -d > shots/log.txt
grep -E " [IWE] Fogli|chromium" shots/log.txt | cut -c1-300 | head -30
grep -E " W Matita|Fatal signal|ANR in|F DEBUG" shots/log.txt | head -40
# (Only the app itself: the emulator's own tools crash now and then.)
grep -A20 "FATAL EXCEPTION" shots/log.txt | grep -A20 "Process: $APP" && exit 1
[ -n "$READ_FAILED" ] && exit 1
exit 0
