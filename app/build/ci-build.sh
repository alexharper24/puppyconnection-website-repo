#!/usr/bin/env bash
# The site build (spec section 9, decisions D10 and D11). Cloudflare Workers Builds runs this in
# the site repository, alexharper24/puppyconnection-site, whenever the portal calls the site's
# deploy hook (a publish) and on every push to main (a code change), and then runs
# `npx wrangler deploy`. This file is the source of build/ci-build.sh there, copied by
# app/build/sync-site-repo.mjs, so it is written for that repository's layout.
#
# THIS IS THE STEP THAT TURNS A PUBLISH INTO PAGES. Without it the deploy ships no pages, and a
# breeder's change never reaches the site, which is the Teapup lesson of 2026-09-12.
#
#   Build command in Workers Builds:   bash build/ci-build.sh
#   Deploy command:                     npx wrangler deploy
#   Locally, from the site repository: bash build/ci-build.sh   (add --deploy to deploy too)
#
# Where the data comes from. In hook mode, the default, nothing commits data here, so the build
# fetches it from DATA_URL, the portal's /data/export.json, which is read from the database's
# public views. In commit mode the publish commits data/*.json here, and when all four files are
# in the checkout the build uses them and fetches nothing.
#
# It builds the pages into a folder outside the checkout, checks them with check_site.py, and
# only then copies them into dist/, which wrangler.jsonc names as the assets folder. Anything
# that fails stops the build, so the site already deployed stays as it was. The pages are built
# outside the checkout because check_site.py treats any file in a checkout that git does not track
# as an image nobody committed.
#
# Settings, all optional, set as build variables in Workers Builds:
#   DATA_URL        default https://portal.puppyconnection.workers.dev/data/export.json
#   SITE_URL        the address pages name as canonical, default https://site.puppyconnection.workers.dev/
#   PORTAL_ORIGIN   where the footer's privacy and terms links go, default the staging portal
#   SITE_INDEXABLE  1 at launch, to drop noindex (docs/launch-checklist.md in the app repository)
#   SITE_CHECKS_URL where to fetch check_site.py, default the public alexharper24/site-checks.
#                   When it cannot be fetched, the copy in build/check_site.py is used.
#   PYTHON          the Python to run it with, default python3, then python

set -euo pipefail
cd "$(dirname "$0")/.."

WORK="${TMPDIR:-/tmp}/pc-site-build"
OUT="$WORK/pages"
CHECKER="$WORK/check_site.py"
DATA_URL="${DATA_URL:-https://portal.puppyconnection.workers.dev/data/export.json}"
SITE_CHECKS_URL="${SITE_CHECKS_URL:-https://raw.githubusercontent.com/alexharper24/site-checks/main/check_site.py}"

echo "=== node"
node --version

rm -rf "$WORK"
mkdir -p "$WORK"

echo "=== data"
committed=1
for f in breeds breeders litters puppies; do [ -f "data/$f.json" ] || committed=0; done
if [ "$committed" = "1" ]; then
  echo "using the data/*.json committed here (commit mode)"
  DATA_DIR="."
else
  echo "fetching $DATA_URL"
  node build/fetch-data.mjs "$DATA_URL" "$WORK/data-src"
  DATA_DIR="$WORK/data-src"
fi

echo "=== pages"
args=(--data "$DATA_DIR" --templates templates --out "$OUT")
# The real addresses since launch, 2026-10-31. A Workers Builds variable still overrides either.
args+=(--base "${SITE_URL:-https://www.puppy-connection.com/}")
args+=(--portal "${PORTAL_ORIGIN:-https://portal.puppy-connection.com}")
# Open to search engines since launch, 2026-10-31. SITE_INDEXABLE=0 in Workers Builds closes it again.
[ "${SITE_INDEXABLE:-1}" = "1" ] && args+=(--indexable)
# When each page last changed, read back from the live site, for <lastmod> in the sitemap. The second
# address is the same Worker without the domain's firewall rules, which refused some readers in November 2026.
node build/page-dates.mjs "$WORK/page-dates.json" "${SITE_URL:-https://www.puppy-connection.com/}page-dates.json" "https://site.puppyconnection.workers.dev/page-dates.json" build/page-dates-start.json
args+=(--page-dates "$WORK/page-dates.json")
node build/generate.mjs "${args[@]}"

echo "=== site-checks"
if command -v curl >/dev/null 2>&1 && curl -fsSL --max-time 30 "$SITE_CHECKS_URL" -o "$CHECKER"; then
  echo "using check_site.py from $SITE_CHECKS_URL"
else
  cp build/check_site.py "$CHECKER"
  echo "using the copy in build/check_site.py"
fi
PY="${PYTHON:-}"
if [ -z "$PY" ]; then
  # Run each one rather than only finding it, because Windows has a python3 that only opens the Store.
  if python3 -c '' >/dev/null 2>&1; then PY=python3; else PY=python; fi
fi
"$PY" --version
PYTHONIOENCODING=utf-8 "$PY" "$CHECKER" "$OUT"

# Every link to a puppy page names the puppy it opens, every puppy's address names her, and each
# address she had before a rename forwards to her page (Amber, 2026-12-11). Source:
# app/dev/puppy-link-check.mjs in the app repository.
echo "=== puppy links"
node build/puppy-link-check.mjs --dir "$OUT" --data "$DATA_DIR"

# A newer build may have started while this one ran (the portal starts one about 15 seconds after a
# save, Alex 2026-12-19). When the portal says a build was started for a newer generation than the
# one fetched here, stop, so this older copy never replaces the newer one. An equal generation, as
# on a code push, deploys as normal, and a portal that cannot be reached does not block the deploy.
if [ -f "${DATA_DIR}/build.json" ]; then
  echo "=== newer build check"
  PUBLISHED_URL="${DATA_URL%/export.json}/published.json"
  if ! node -e '
    const fs = require("fs");
    const mine = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).generation;
    fetch(process.argv[2], { headers: { "user-agent": "puppyconnection-site-build" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        const newest = b && Number.isFinite(b.published_generation) ? b.published_generation : null;
        if (mine != null && newest != null && newest > mine) {
          console.log(`a build for generation ${newest} has started since this one fetched ${mine}, so this one stops`);
          process.exit(1);
        }
        console.log(`fetched ${mine}, newest started ${newest ?? "unknown"}, deploying`);
      })
      .catch((e) => console.log(`could not read ${process.argv[2]} (${e.message}), deploying`));
  ' "${DATA_DIR}/build.json" "$PUBLISHED_URL"; then
    echo "superseded by a newer build, not deploying"
    exit 1
  fi
fi

echo "=== dist"
rm -rf dist
mkdir -p dist
cp -R "$OUT"/. dist/
# The checker's settings are for the check only, so they are not served.
rm -f dist/.sitecheck.json
# The generation this build fetched, served at /api/build, so the portal can tell a build that
# finished from one that failed (app/lib/publish.js, checkBuild). Commit mode fetches nothing.
[ -f "${DATA_DIR}/build.json" ] && cp "${DATA_DIR}/build.json" dist/build.json
echo "$(find dist -name '*.html' | wc -l | tr -d ' ') pages in dist"

if [ "${1:-}" = "--deploy" ]; then
  echo "=== deploy"
  npx wrangler deploy
fi

echo "=== done"
