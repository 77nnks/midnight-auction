#!/usr/bin/env bash
# 通信の形(shared/src/protocol.ts)を変えたのに PROTOCOL_VERSION を上げていなければ止める。
# 使い方: scripts/check-protocol-version.sh <比べる元のコミット>
# コメントだけの変更は数えない。
set -euo pipefail
BASE="$1"
FILE=shared/src/protocol.ts
CHANGED=$(git diff -U0 "$BASE" -- "$FILE" | grep -E '^[+-]' | grep -vE '^(\+\+\+|---)' |
  sed -E 's/^[+-]//' | grep -vE '^\s*($|//|/\*|\*)' || true)
if [ -z "$CHANGED" ]; then
  echo "通信の形は変わっていません"
  exit 0
fi
before=$(git show "$BASE:$FILE" | grep -oE 'PROTOCOL_VERSION = [0-9]+' || echo none)
after=$(grep -oE 'PROTOCOL_VERSION = [0-9]+' "$FILE")
echo "変わった行:"; echo "$CHANGED"
echo "版: $before → $after"
b=${before##* }; a=${after##* }
if [ "$b" = none ]; then exit 0; fi
if [ "$a" -le "$b" ]; then
  echo "::error file=$FILE::通信の形が変わっています。古いアプリが止まらないよう PROTOCOL_VERSION を1つ上げてください(下げてはいけません)"
  exit 1
fi
