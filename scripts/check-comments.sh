#!/usr/bin/env bash
set -euo pipefail
base="$(git rev-parse -q --verify HEAD || git hash-object -t tree /dev/null)"
export COMMENTS_IGNORE='(^|/)(node_modules|dist)/|^scripts/check-new-comments[.]sh$'
exec bash scripts/check-new-comments.sh "$base"
