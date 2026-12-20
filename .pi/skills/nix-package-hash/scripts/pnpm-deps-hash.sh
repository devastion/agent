#!/usr/bin/env bash
set -euo pipefail

readonly PACKAGE_FILE='nix/package.nix'
readonly PNPM_DEPS_ATTR='.#agent.pnpmDeps'

function _fail() {
  echo "$*" >&2
  exit 1
}

function _fail_with_log() {
  tail -n 40 "$BUILD_LOG" >&2
  _fail "$@"
}

function _read_log_hash() {
  local label=$1
  sed -n "s/^ *${label}: *\(sha256-[A-Za-z0-9+/=]*\)\$/\1/p" "$BUILD_LOG" \
    | head -n 1
}

CHECK_ONLY=false
case "${1:-}" in
  '') ;;
  --check) CHECK_ONLY=true ;;
  *)
    echo "usage: $0 [--check]" >&2
    exit 2
    ;;
esac
readonly CHECK_ONLY

REPO_ROOT=$(git rev-parse --show-toplevel) \
  || _fail "not inside a Git repository"
readonly REPO_ROOT
cd "$REPO_ROOT" || _fail "cannot enter $REPO_ROOT"

BUILD_LOG=$(mktemp) || _fail "cannot create a temporary build log"
readonly BUILD_LOG
trap 'rm -f "$BUILD_LOG"' EXIT

CURRENT_HASH=$(nix eval --raw "$PNPM_DEPS_ATTR.outputHash") \
  || _fail "cannot read pnpmDeps.hash from $PNPM_DEPS_ATTR"
readonly CURRENT_HASH

if nix build --no-link -L "$PNPM_DEPS_ATTR" >"$BUILD_LOG" 2>&1; then
  echo "pnpmDeps.hash is current: $CURRENT_HASH"
  exit 0
fi

if ! grep -q 'hash mismatch in fixed-output derivation' "$BUILD_LOG"; then
  _fail_with_log "pnpmDeps failed, but not with a hash mismatch:" \
    "not a hash problem"
fi

SPECIFIED_HASH=$(_read_log_hash specified)
readonly SPECIFIED_HASH
GOT_HASH=$(_read_log_hash got)
readonly GOT_HASH

if [[ -z "$SPECIFIED_HASH" || -z "$GOT_HASH" ]]; then
  _fail_with_log "could not read specified and got values from the log"
fi

if [[ "$SPECIFIED_HASH" != "$CURRENT_HASH" ]]; then
  _fail "mismatch is for $SPECIFIED_HASH, which is not pnpmDeps.hash" \
    "($CURRENT_HASH); check nix/pnpm-13.nix"
fi

if [[ "$CHECK_ONLY" = true ]]; then
  _fail "pnpmDeps.hash is stale: $CURRENT_HASH -> $GOT_HASH"
fi

HASH_COUNT=$(grep -cF "\"$CURRENT_HASH\"" "$PACKAGE_FILE" || true)
readonly HASH_COUNT
if [[ "$HASH_COUNT" != 1 ]]; then
  _fail "expected one \"$CURRENT_HASH\" in $PACKAGE_FILE, found $HASH_COUNT"
fi

sed -i.bak "s|\"$CURRENT_HASH\"|\"$GOT_HASH\"|" "$PACKAGE_FILE" \
  || _fail "cannot rewrite $PACKAGE_FILE"
rm -f "$PACKAGE_FILE.bak"

if ! nix build --no-link -L "$PNPM_DEPS_ATTR" >"$BUILD_LOG" 2>&1; then
  _fail_with_log "pnpmDeps still fails after setting $GOT_HASH"
fi

echo "pnpmDeps.hash updated: $CURRENT_HASH -> $GOT_HASH"
