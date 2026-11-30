#!/usr/bin/env bash
# Clone the 7 public repos, extract manifests, score against hand labels.
#   bash bench/validate/run.sh /tmp/targets
set -euo pipefail
T="${1:-/tmp/targets}"; OUT="$T/_manifests"; mkdir -p "$T" "$OUT"
node -e "const l=require('./bench/validate/labels.json').repos;for(const [n,r] of Object.entries(l))console.log(n,r)" | while read -r name repo; do
  [ -d "$T/$name" ] || git clone -q --depth 1 "https://github.com/$repo" "$T/$name"
  npx tsx src/extractor/cli.ts "$T/$name/src" "$OUT/$name.json" >/dev/null 2>&1 || echo "extractor failed on $name"
done
node bench/validate/score.mjs "$OUT" v
