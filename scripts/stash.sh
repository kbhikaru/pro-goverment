#!/bin/sh
# ビルドしてバンドルを Worker の KV に置く（反映は Cloudflare API でこの KV の値を読んで行う）
# 使い方: RUN_TOKEN=... sh scripts/stash.sh
set -e
cd "$(dirname "$0")/.."
OUT=${OUT:-/tmp/gov-watch.min.js}
npx --yes esbuild@0.28.2 src/index.js --bundle --format=esm --minify --charset=utf8 --platform=neutral --target=es2022 --outfile="$OUT" --log-level=warning
sha256sum "$OUT"
curl -sS -X POST --data-binary @"$OUT" -H 'content-type: text/plain; charset=utf-8' "https://gov-watch.kb-hikaru.workers.dev/admin/stash?token=$RUN_TOKEN"
echo
