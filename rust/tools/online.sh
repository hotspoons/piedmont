#!/bin/sh
# The game online, or up to date there, in one go, from a commit:
#   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… PIEDMONT_HOST=play.example.com sh rust/tools/online.sh <commit> <map's folder>…
# It builds that commit's page in a tree of its own, puts it and the maps into $SITE (rust/dist/online/site), tries it in a
# browser, sends what Cloudflare does not have, and looks at what is live then. If any of that fails it stops, and until the
# last step nothing online has changed.
#   LOOK=1 …       all of it but the sending; needs no token
#   sh rust/tools/online.sh --back [version]      the version before is online again; --check says which there are
# MEASURED=<folder of baked maps> has greenness.json, nightsky.json and airports.json for a map that is trimmed already and lacks them (site.py).
# PAGE=<folder> takes a page that is built. What the rest of the environment says: services/worldeditor/deploy-rust.mjs.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
DEPLOY=$ROOT/services/worldeditor/deploy-rust.mjs
case "$1" in --back | --check) exec node "$DEPLOY" "$@" ;; esac
[ $# -gt 1 ] || { sed -n '2,12p' "$0"; exit 2; }
[ -n "$LOOK" ] || [ -n "$CLOUDFLARE_API_TOKEN" ] && [ -n "$LOOK$CLOUDFLARE_ACCOUNT_ID" ] || { echo "CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are not set (LOOK=1 needs neither)" >&2; exit 2; }
AT=$(git -C "$ROOT" rev-parse --verify "$1^{commit}")
shift
WORK=$ROOT/rust/dist/online
SITE=${SITE:-$WORK/site}
mkdir -p "$WORK"
if [ -z "$PAGE" ]; then
  PAGE=$WORK/page-$AT
  if [ ! -e "$PAGE/built" ]; then
    # (a tree of its own: what is being worked on here does not go online by accident)
    TREE=$WORK/tree
    [ -e "$TREE" ] || git -C "$ROOT" worktree add --detach "$TREE" "$AT"
    git -C "$TREE" checkout -q --detach "$AT"
    [ -e "$TREE/node_modules" ] || ln -s "$(readlink -f "$ROOT/node_modules")" "$TREE/node_modules"
    rm -rf "$WORK"/page-*
    CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$ROOT/rust/target} OUT=$PAGE sh "$TREE/rust/tools/build-web.sh"
    touch "$PAGE/built"
  fi
fi
VERSION=$(git -C "$ROOT" rev-parse --short=12 "$AT") python3 "$HERE/site.py" "$PAGE" "$SITE" "$@"
rm -f "$SITE/page/built"
node "$DEPLOY" --look "$SITE"
node "$HERE/online-check.mjs" "$SITE" "$WORK/pictures"
[ -z "$LOOK" ] || { echo "not sent: $SITE is ready, pictures in $WORK/pictures"; exit 0; }
exec node "$DEPLOY" "$SITE"
