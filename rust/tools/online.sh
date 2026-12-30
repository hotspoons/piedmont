#!/bin/sh
# The page and some maps online, or up to date there, in one go:
#   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… PIEDMONT_HOST=play.example.com sh rust/tools/online.sh data/sites/crofton-md …
# It builds the page (PAGE=<folder> takes one that is built), puts what goes up into $SITE (rust/dist/online), and sends what is
# new. What the rest of the environment says, and how to look and to take it away: services/worldeditor/deploy-rust.mjs.
set -e
[ $# -gt 0 ] || { sed -n '2,5p' "$0"; exit 2; }
HERE=$(cd "$(dirname "$0")" && pwd)
SITE=${SITE:-$HERE/../dist/online}
[ -n "$PAGE" ] || { PAGE=$HERE/../dist/web; OUT=$PAGE sh "$HERE/build-web.sh"; }
python3 "$HERE/site.py" "$PAGE" "$SITE" "$@"
exec node "$HERE/../../services/worldeditor/deploy-rust.mjs" "$SITE"
