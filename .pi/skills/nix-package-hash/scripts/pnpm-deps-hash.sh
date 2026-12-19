#!/usr/bin/env bash
set -euo pipefail

check_only=false
case "${1:-}" in
  '') ;;
  --check) check_only=true ;;
  *)
    echo "usage: $0 [--check]" >&2
    exit 2
    ;;
esac

cd "$(git rev-parse --show-toplevel)"
file=nix/package.nix
attr='.#agent.pnpmDeps'
log=$(mktemp)
trap 'rm -f "$log"' EXIT

current=$(nix eval --raw "$attr.outputHash")

if nix build --no-link -L "$attr" >"$log" 2>&1; then
  echo "pnpmDeps.hash is current: $current"
  exit 0
fi

if ! grep -q 'hash mismatch in fixed-output derivation' "$log"; then
  tail -n 40 "$log" >&2
  echo "pnpmDeps failed, but not with a hash mismatch: not a hash problem" >&2
  exit 1
fi

specified=$(sed -n 's/^ *specified: *\(sha256-[A-Za-z0-9+/=]*\)$/\1/p' "$log" | head -n 1)
got=$(sed -n 's/^ *got: *\(sha256-[A-Za-z0-9+/=]*\)$/\1/p' "$log" | head -n 1)

if [ -z "$specified" ] || [ -z "$got" ]; then
  tail -n 40 "$log" >&2
  echo "could not read specified and got values from the log" >&2
  exit 1
fi

if [ "$specified" != "$current" ]; then
  echo "mismatch is for $specified, which is not pnpmDeps.hash ($current); check nix/pnpm-13.nix" >&2
  exit 1
fi

if [ "$check_only" = true ]; then
  echo "pnpmDeps.hash is stale: $current -> $got" >&2
  exit 1
fi

matches=$(grep -cF "\"$current\"" "$file" || true)
if [ "$matches" != 1 ]; then
  echo "expected one \"$current\" in $file, found $matches" >&2
  exit 1
fi

sed -i.bak "s|\"$current\"|\"$got\"|" "$file"
rm -f "$file.bak"

if ! nix build --no-link -L "$attr" >"$log" 2>&1; then
  tail -n 40 "$log" >&2
  echo "pnpmDeps still fails after setting $got" >&2
  exit 1
fi

echo "pnpmDeps.hash updated: $current -> $got"
