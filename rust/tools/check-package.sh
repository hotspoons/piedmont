#!/bin/sh
# Looks a finished package over by playing it, in a small window and without a sound:
#   sh check-package.sh <Piedmont.app, its .dmg, or the program itself> <folder> [leap] [missile] [slow] [f9]
#   leap     10 km over the map: put down on ground, with everything there, within $LEAP s (30)
#   missile  a helicopter's missiles go off 1 m beside five parked cars: each is struck. How far and how fast they are
#            thrown is said and not judged. REACH=0 takes the blast from the missiles: then it has to fail
#   slow     ray tracing on a card made slow on purpose: its trial turns it off by itself, and the game goes on
#   f9       ray tracing draws, and what the F9 key does turns it off. (That the system hands the key to the
#            program is not shown: to press one from outside needs a permission.)
# One line each, on the terminal and in <folder>/results.txt; <what>.png is what was to be seen, <what>.log what the
# program said. It ends with 0 only if all of them are well. Every run has a HOME of its own in the folder: nobody's
# settings, log or cache is read or written. It needs a build with --check. On a Mac the folder should not be on the
# Desktop, in Documents or in Downloads: macOS asks before a program may write there, and nowhere else.
set -u
[ $# -ge 2 ] || { sed -n '2,14s/^# \{0,1\}//p' "$0"; exit 2; }
app=$1 out=$2
shift 2
[ $# -gt 0 ] || set -- leap missile slow f9
for c in "$@"; do case $c in leap | missile | slow | f9) ;; *) echo "there is no check called $c" >&2; exit 2 ;; esac; done
mkdir -p "$out" && out=$(cd "$out" && pwd -P) || exit 2
# s until a run gives up; it is ended from outside if it does not
most=${MOST:-600}
pid= disk=
end() { [ -z "$pid" ] || kill -9 "$pid" 2>/dev/null; [ -z "$disk" ] || hdiutil detach "$disk" >/dev/null 2>&1; }
trap end EXIT
trap 'exit 130' INT TERM
case $app in *.dmg)
	disk=$out/disk
	mkdir -p "$disk"
	hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$disk" "$app" >"$out/disk.log" 2>&1 </dev/null || { cat "$out/disk.log" >&2; disk=; exit 2; }
	app=$disk/Piedmont.app ;;
esac
[ ! -d "$app" ] || app=$app/Contents/MacOS/piedmont
[ -f "$app" ] && [ -x "$app" ] || { echo "no program at $app" >&2; exit 2; }
app=$(cd "$(dirname "$app")" && pwd -P)/$(basename "$app")
: >"$out/results.txt"
bad=0
for c in "$@"; do
	home=$out/$c-home
	rm -rf "$home" "$out/$c.txt" "$out/$c.png" "$out/$c.log"
	if [ "$(uname)" = Darwin ]; then set_=$home/Library/Application\ Support/Piedmont log=$home/Library/Logs/Piedmont/piedmont.log; else set_=$home/.config/piedmont log=$out/cache/piedmont.log; fi
	mkdir -p "$set_" "$out/cache"
	# (what one run made for the card the next one need not make again; that a run ended while rays were tried is not its business)
	rm -f "$out/cache/rays-on-trial" "$out/cache/piedmont.log"
	echo '{ "rays": { "on": false } }' >"$set_/settings.json"
	what=$c rays=off slow=
	case $c in leap) what=leap:${LEAP:-30} ;; missile) what=missile${REACH:+:$REACH} ;; slow) rays=low slow=400 ;; f9) rays=low ;; esac
	[ "$rays" = off ] || echo '{ "rays": { "on": true } }' >"$set_/settings.json"
	(
		unset XDG_CONFIG_HOME XDG_CACHE_HOME PIEDMONT_DATA PIEDMONT_RAYS_SLOW
		[ -z "$slow" ] || export PIEDMONT_RAYS_SLOW="$slow"
		export HOME="$home" PIEDMONT_CACHE="$out/cache"
		exec "$app" --check "$what" "$out" --seconds "$most" --size 640x360 --time 14 --weather clear --traffic 40 --seed 1 --rays "$rays"
	) </dev/null >"$out/$c.log" 2>&1 &
	pid=$! t=0
	while kill -0 "$pid" 2>/dev/null && [ "$t" -lt $((most + 60)) ]; do sleep 1; t=$((t + 1)); done
	late=
	if kill -0 "$pid" 2>/dev/null; then late=" after $t s, when it was ended from outside"; kill -9 "$pid" 2>/dev/null; fi
	wait "$pid" 2>/dev/null
	code=$? pid=
	# (without a terminal the program of a bundle writes to its log, and nothing to us)
	[ ! -f "$log" ] || cat "$log" >>"$out/$c.log"
	line=$(cat "$out/$c.txt" 2>/dev/null)
	said() { grep -q "$1" "$out/$c.log"; }
	# what the program says of itself is not all: its log has to agree
	why=
	[ -s "$out/$c.png" ] || why="there is no picture"
	! said 'panicked at' || why="it panicked"
	case $c in
	slow) said '^rays: ready after' && said '^rays: off\. ' && ! said '^rays: off\. .*(F9)' || why="its log does not have rays ready and then off by themselves" ;;
	f9) said '^rays: small pictures were quick enough' && said '^rays: off\. .*(F9)' || why="its log does not have rays drawing and then off by F9" ;;
	esac
	[ "$code" = 0 ] || why="the program ended with $code$late"
	case $line in
	"ok "*) [ -z "$why" ] || line="FAIL $c: $why; it said: $line" ;;
	"FAIL "*) ;;
	*) line="FAIL $c: no result, $why; the last it said: $(tail -n 1 "$out/$c.log")" ;;
	esac
	case $line in "ok "*) ;; *) bad=$((bad + 1)) ;; esac
	echo "$line" | tee -a "$out/results.txt"
done
[ "$bad" = 0 ]
