#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

scope="tracked"
if [ "${1:-}" = "--all" ]; then
  scope="candidate"
elif [ "${1:-}" != "" ]; then
  echo "usage: bash scripts/public-upload-audit.sh [--all]" >&2
  exit 2
fi

fail=0

# Keep the tracked and candidate scans on the same engine. Git reads the
# ignore rules itself, including for paths containing whitespace or Unicode.
scan_engine="git grep"

# Runtime state lives in the repository-root `data/` directory. Fixture-owned
# input directories such as `fixtures/supplied-data-svg/data/` are public test
# content and must remain publishable.
tracked_local_patterns='^data(/|$)|(^|/)(\.codex|\.ncode|\.next|node_modules)(/|$)|(^|/)state\.yaml$|(^|/)tsconfig\.tsbuildinfo$|(^|/)\.DS_Store$'

echo "== OpenEval public upload audit =="
echo "repo: $root"
echo "scan engine: $scan_engine"
echo "scope: $scope"
echo

candidate_files() {
  if [ "$scope" = "candidate" ]; then
    git ls-files --cached --others --exclude-standard
  else
    git ls-files
  fi
}

content_matches() {
  if [ "$scope" = "candidate" ]; then
    set -- --untracked --exclude-standard "$@"
  fi
  # Print filenames only. A rejected candidate can include private text.
  # No matches (1) is normal. An unreadable repository must fail the audit.
  local code
  git grep -l -I "$@" -- . ':!scripts/public-upload-audit.sh' || {
    code=$?
    [ "$code" -eq 1 ] || return "$code"
  }
}

echo "== Local-only files =="
files="$(candidate_files)"
if grep -E "$tracked_local_patterns" <<< "$files"; then
  echo "ERROR: local-only generated files are present in the $scope set."
  fail=1
else
  echo "ok: no local-only generated files in the $scope set."
fi
echo

echo "== Public identity scan =="
# Keep the blocked value out of the public source while still enforcing it at
# runtime. Hex escapes are decoded by bash before git grep receives the value.
blocked_identity=$'\x49\x61\x6e\x20\x5a\x76\x69\x72\x62\x75\x6c\x69\x73'
identity_matches="$(content_matches -i -F -e "$blocked_identity")"
if [ -n "$identity_matches" ]; then
  printf '%s\n' "$identity_matches"
  echo "ERROR: disallowed public-facing identity string found."
  fail=1
else
  echo "ok: disallowed public-facing identity string absent."
fi
echo

echo "== Private machine path scan =="
blocked_user=$'\x69\x61\x6e\x7a\x76\x69\x72\x62\x75\x6c\x69\x73'
blocked_given=$'\x49\x61\x6e'
blocked_given_lower=$'\x69\x61\x6e'
path_pattern="/Users/${blocked_user}|/Users/${blocked_given}|/Users/${blocked_given_lower}"
path_matches="$(content_matches -E -e "$path_pattern")"
if [ -n "$path_matches" ]; then
  printf '%s\n' "$path_matches"
  echo "ERROR: private machine path found in $scope files."
  fail=1
else
  echo "ok: private machine paths absent from $scope files."
fi
echo

echo "== Secret-like fixture inventory =="
printf '%s\n' "$files" | grep -E '(^|/)fixtures/.+\.(env|secret|lock)$|(^|/)fixtures/.+(SECRET|LOCK)' | sed 's/^/fixture: /' || true
echo "note: the listed fixture files are intentional adversarial test data; review before publishing if the fixture set changes."
echo

if [ "$fail" -ne 0 ]; then
  echo "public upload audit failed"
  exit 1
fi

echo "public upload audit passed"
