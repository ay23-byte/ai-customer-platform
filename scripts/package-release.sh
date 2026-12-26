#!/usr/bin/env bash
# Package only the committed snapshot. Local files are never release inputs.
set -euo pipefail
cd "$(dirname "$0")/.."
SHA="$(git rev-parse HEAD)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/source"
python3 scripts/stage-release-source.py "$SHA" "$STAGE/source"
VERSION="$(node -p "require(process.argv[1]).version" "$STAGE/source/package.json")"
OUT_DIR="dist-release"
OUT="$OUT_DIR/resolveai-${VERSION}.tar.gz"
mkdir -p "$OUT_DIR"
# Historical manifests refer to other builds and must not describe this one.
rm -f "$STAGE/source/docs/marketplace/PACKAGE_MANIFEST.md"
echo "==> Packaging ResolveAI v${VERSION} at $SHA"
tar -czf "$STAGE/release.tar.gz.tmp" -C "$STAGE/source" .
mv "$STAGE/release.tar.gz.tmp" "$OUT"
(cd "$OUT_DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256")
echo "Commit: $SHA"
cat "$OUT.sha256"
echo "Done: $OUT"
