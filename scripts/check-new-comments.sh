#!/usr/bin/env bash
# Uso: check-new-comments.sh [base]   (padrão HEAD; no CI use origin/main)
# Falha se o diff contra base, mais arquivos novos não rastreados, adicionar comentários
# fora dos formatos permitidos: WHY:, SAFETY:, TODO(ref):, doc comments e diretivas.
# COMMENTS_IGNORE: regex de caminhos ignorados.
set -euo pipefail
base="${1:-HEAD}"
ignore="${COMMENTS_IGNORE:-(^|/)(vendor|node_modules|dist|build|generated|third_party)/}"
git rev-parse --git-dir >/dev/null

{
  git diff -U0 --no-color --no-prefix "$base" --
  git ls-files --others --exclude-standard -z | while IFS= read -r -d '' f; do
    git diff -U0 --no-color --no-prefix --no-index /dev/null "$f" || true
  done
} | awk -v ignore="$ignore" '
function marker(e) {
  if (e ~ /^(js|jsx|ts|tsx|mjs|cjs|mts|cts|go|rs|java|kt|kts|c|h|cc|cpp|hpp|cs|swift|scala|dart|php|zig|qml|vue|svelte)$/) return "//"
  if (e ~ /^(py|sh|bash|zsh|rb|ex|exs|pl|r|nim|cr|fish)$/) return "#"
  if (e ~ /^(lua|sql|hs|elm)$/) return "--"
  return ""
}
function allowed(body) { return body ~ /^(WHY|SAFETY|TODO\([^)]+\)):/ }
/^\+\+\+ / {
  f = substr($0, 5)
  ext = f; if (ext ~ /\./) sub(/.*\./, "", ext); else ext = ""
  m = (f ~ ignore) ? "" : marker(ext); next
}
/^@@/ { match($0, /\+[0-9]+/); ln = substr($0, RSTART + 1, RLENGTH - 1) - 1; next }
/^\+/ {
  ln++; if (m == "") next
  s = substr($0, 2); sub(/^[ \t]+/, "", s); bad = 0
  if (m == "//") {
    if (s ~ /^\/\/[\/!]/ || s ~ /^\/\*\*/ || s ~ /^\/\/go:/ || s ~ /^\/\/ ?\+build/ || s ~ /SPDX-License-Identifier/) next
    if (s ~ /^\/\// || s ~ /^\/\*/) { b = s; sub(/^\/[\/*][ \t]*/, "", b); bad = !allowed(b) }
  } else if (m == "#") {
    if (s ~ /^#!/ || s ~ /^#\[/ || s ~ /-\*-/ || s ~ /frozen_string_literal/ || s ~ /SPDX-License-Identifier/) next
    if (s ~ /^#/) { b = s; sub(/^#+[ \t]*/, "", b); bad = !allowed(b) }
  } else if (s ~ /^--/) {
    b = s; sub(/^--+[ \t|]*/, "", b); bad = !allowed(b)
  }
  if (bad) { printf "%s:%d: %s\n", f, ln, s; n++ }
}
END {
  if (n) {
    printf "\n%d comentário(s) novo(s) fora do padrão.\n", n
    print "Comentários ficam desatualizados e viram desculpa para não resolver a causa."
    print "Prefira nomes, tipos e testes. Se o porquê não dá para deduzir do código, use:"
    print "  WHY: ...   SAFETY: ...   TODO(#issue): ...   (doc comments de API pública são permitidos)"
    exit 1
  }
}'
