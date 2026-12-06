#!/usr/bin/env bash
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="$HERE/dist"
OUT_FILE="$OUT_DIR/drex-dubbing.zip"
mkdir -p "$OUT_DIR"
python3 -m py_compile "$HERE/lambda_function.py"
rm -f "$OUT_FILE"
(cd "$HERE" && zip -q -j "$OUT_FILE" lambda_function.py)
echo "Built $OUT_FILE"
