#!/bin/sh
# What the bake needs from the system, in one step: after a container was made anew, run
#
#     sh scripts/bake-needs.sh          # install what is missing, and look
#     sh scripts/bake-needs.sh --check  # only look; exit status 1 when something is missing
#
# The Python packages live in bake/.venv, which `npm run setup` makes.
set -u
cd "$(dirname "$0")/.." || exit 1

missing() {
  for tool in gdalbuildvrt gdaladdo gdalwarp; do command -v "$tool" >/dev/null 2>&1 || echo "$tool"; done
}

if [ "${1:-}" != --check ] && [ -n "$(missing)" ]; then
  root=; [ "$(id -u)" = 0 ] || root='sudo -n'
  # sudo drops the environment, and with it the way out of a container that has only a proxy
  via=${http_proxy:-${HTTP_PROXY:-}}
  set --
  [ -n "$via" ] && set -- -o "Acquire::http::Proxy=$via" -o "Acquire::https::Proxy=$via"
  $root apt-get "$@" -o Acquire::Retries=3 update -qq
  $root env DEBIAN_FRONTEND=noninteractive apt-get "$@" -o Acquire::Retries=3 install -y -qq --no-install-recommends gdal-bin
fi

bad=0
for tool in $(missing); do echo "missing: $tool (Debian and Ubuntu: gdal-bin)"; bad=1; done
python=${PIEDMONT_PYTHON:-bake/.venv/bin/python}
if "$python" -c 'import numpy, rasterio, shapely, scipy, laspy' 2>/dev/null; then :; else echo "missing: the bake's Python packages at $python (npm run setup)"; bad=1; fi
[ $bad = 0 ] && echo "the bake has what it needs: $(gdalbuildvrt --version)"
exit $bad
