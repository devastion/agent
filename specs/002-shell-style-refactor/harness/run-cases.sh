#!/usr/bin/env bash
set -uo pipefail

script=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
out=$2
harness=$(cd "$(dirname "$0")" && pwd)

A='sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
B='sha256-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB='
C='sha256-CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC='

rm -rf "$out"
mkdir -p "$out"

run() {
  local name=$1 copies=$2 dir=$3 git_init=$4
  shift 4
  local repo tmp i
  repo=$(mktemp -d)
  tmp=$(mktemp -d)
  mkdir -p "$repo/nix" "$repo/bin"
  for ((i = 0; i < copies; i++)); do
    echo "  hash = \"$A\";"
  done >"$repo/nix/package.nix"
  cp "$script" "$repo/pdh.sh"
  cp "$harness/nix" "$repo/bin/nix"
  chmod +x "$repo/pdh.sh" "$repo/bin/nix"
  if [[ "$git_init" == yes ]]; then
    git -C "$repo" init -q
  fi
  (
    cd "$repo/$dir" || exit 99
    env PATH="$repo/bin:$PATH" TMPDIR="$tmp" "$@" \
      >"$out/$name.stdout" 2>"$out/$name.stderr"
    echo $? >"$out/$name.status"
  )
  cp "$repo/nix/package.nix" "$out/$name.package"
  { ls -A "$tmp"; ls -A "$repo/nix"; } >"$out/$name.files"
  rm -rf "$repo" "$tmp"
}

run current 1 . yes FAKE_GOT=$A ./pdh.sh
run current-check 1 . yes FAKE_GOT=$A ./pdh.sh --check
run stale-check 1 . yes FAKE_GOT=$B ./pdh.sh --check
run stale-update 1 . yes FAKE_GOT=$B ./pdh.sh
run bad-arg 1 . yes FAKE_GOT=$A ./pdh.sh --nope
run non-hash 1 . yes FAKE_GOT=$A FAKE_BUILD=nonhash ./pdh.sh
run garbled 1 . yes FAKE_GOT=$A FAKE_BUILD=garbled ./pdh.sh
run other-hash 1 . yes FAKE_GOT=$B FAKE_SPECIFIED=$C ./pdh.sh
run count-zero 1 . yes FAKE_GOT=$B FAKE_EVAL=$C FAKE_SPECIFIED=$C ./pdh.sh
run count-two 2 . yes FAKE_GOT=$B ./pdh.sh
run rebuild-fails 1 . yes FAKE_GOT=$B FAKE_BUILD=always ./pdh.sh
run subdirectory 1 nix yes FAKE_GOT=$B ../pdh.sh
run no-repo 1 . no FAKE_GOT=$A ./pdh.sh
run eval-fails 1 . yes FAKE_GOT=$A FAKE_EVAL_FAIL=1 ./pdh.sh
