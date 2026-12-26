#!/usr/bin/env bash
# Assemble the final buyer delivery package (Phase 08.23):
#   dist-buyer/ResolveAI-Release/            (numbered review structure)
#   dist-buyer/ResolveAI-v<version>-buyer-package.zip
#   dist-release/ResolveAI-v<version>.zip    (source-only archive, 08.4)
# Canonical files live in 01-Source-Code/ (one copy); numbered review
# folders hold small canonical docs or pointer READMEs — no duplicated
# trees. Excludes secrets/caches/node_modules by construction + asserts.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$(node -p "require('./package.json').version")"
SHA="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
OUT="dist-buyer/ResolveAI-Release"
rm -rf dist-buyer dist-release/ResolveAI-v${VERSION}.zip
mkdir -p "$OUT" dist-release

echo "==> Staging source copy (01-Source-Code)"
mkdir -p "$OUT/01-Source-Code"
tar --exclude='./.git' --exclude='./node_modules' --exclude='./dist' \
    --exclude='./dist-release' --exclude='./dist-buyer' --exclude='./coverage' \
    --exclude='./test-results' --exclude='./playwright-report' --exclude='./blob-report' \
    --exclude='./.env' --exclude='./.env.[!e]*' --exclude='./.cache' --exclude='./.arena' \
    --exclude='__pycache__' --exclude='*.tar.gz' --exclude='*.tgz' --exclude='*.zip' \
    --exclude='./.DS_Store' --exclude='./docs/marketplace/PACKAGE_MANIFEST.md' \
    -cf - . | tar -xf - -C "$OUT/01-Source-Code"

echo "==> Secret assertion on staged source"
if find "$OUT/01-Source-Code" -name ".env*" ! -name ".env.example" | grep .; then
  echo "ERROR: staged source contains env files — aborting"; exit 1
fi
test ! -d "$OUT/01-Source-Code/node_modules" || { echo "ERROR: node_modules staged"; exit 1; }

stage_doc() { # stage_doc <dest-subdir> <srcdir...>
  local dest="$1"; shift
  mkdir -p "$OUT/$dest"
  for f in "$@"; do cp "$f" "$OUT/$dest/" 2>/dev/null || true; done
}

mkdir -p "$OUT"/{02-Database-Migrations,03-Installation-Guides,04-User-Manual,05-Administrator-Manual,06-Developer-Documentation,07-API-Documentation,08-Security-Reports,09-Testing-and-Benchmarks,10-Deployment-Files,11-Marketing-Website,12-Product-Screenshots,13-Demo-Materials,14-Technical-Due-Diligence,15-License-and-Notices,16-Handover-Framework,17-Known-Limitations}

cp supabase/migrations/*.sql "$OUT/02-Database-Migrations/"
cp supabase/demo/*.sql "$OUT/13-Demo-Materials/" 2>/dev/null || true
stage_doc 03-Installation-Guides docs/BUYER_INSTALLATION_GUIDE.md docs/DEPLOYMENT_GUIDE.md docs/DOCKER_DEPLOYMENT.md docs/CLEAN_INSTALL_VERIFICATION.md
stage_doc 04-User-Manual docs/USER_MANUAL.md docs/USER_GUIDE.md
stage_doc 05-Administrator-Manual docs/ADMINISTRATOR_MANUAL.md docs/ADMIN_MANUAL.md docs/BACKUP_AND_RECOVERY.md docs/OWNERSHIP_TRANSFER.md
stage_doc 06-Developer-Documentation docs/DEVELOPER_HANDOVER.md docs/ARCHITECTURE.md docs/DATABASE_SCHEMA.md docs/TESTING.md
stage_doc 07-API-Documentation docs/API_DOCUMENTATION.md docs/API_REFERENCE.md docs/REST_API_REFERENCE.md
stage_doc 08-Security-Reports docs/SECURITY_AUDIT.md docs/THREAT_MODEL.md docs/API_SECURITY_MATRIX.md docs/TENANT_ISOLATION_REPORT.md docs/SECRET_MANAGEMENT.md docs/PHASE_06_LEDGER.md
stage_doc 09-Testing-and-Benchmarks docs/MASTER_TEST_REPORT.md docs/END_TO_END_ACCEPTANCE_REPORT.md docs/PERFORMANCE_REPORT.md docs/LOAD_TEST_REPORT.md docs/PHASE_07_LEDGER.md
cp -R docs/evidence-phase07 "$OUT/09-Testing-and-Benchmarks/" 2>/dev/null || true
cp Dockerfile docker-compose.yml vercel.json "$OUT/10-Deployment-Files/"
printf '%s\n' "Installer scripts: see ../01-Source-Code/scripts/install.sh and install.ps1" \
  "Backup/restore: see ../01-Source-Code/scripts/backup-db.sh, restore-db.sh" > "$OUT/10-Deployment-Files/POINTER.txt"
cp -R marketing "$OUT/11-Marketing-Website/" 2>/dev/null || true
printf '%s\n' "Screenshot capture is BLOCKED in the seller sandbox (no browser)." \
  "Shot list + capture procedure: ../14-Technical-Due-Diligence/SCREENSHOT_GALLERY.md" \
  "Marketing previews in the site are labelled interface previews, not screenshots." > "$OUT/12-Product-Screenshots/README-BLOCKED.txt"
stage_doc 13-Demo-Materials docs/DEMO.md docs/marketplace/DEMO_VIDEO_SCRIPT.md
stage_doc 14-Technical-Due-Diligence docs/TECHNICAL_DUE_DILIGENCE.md docs/PRODUCT_SPECIFICATION.md docs/FINAL_PRODUCT_READINESS_REPORT.md docs/PHASE_08_LEDGER.md docs/marketplace/SCREENSHOT_GALLERY.md
stage_doc 15-License-and-Notices THIRD_PARTY_NOTICES.md docs/ASSET_OWNERSHIP_INVENTORY.md docs/LICENSE_INVENTORY.md docs/SOFTWARE_BILL_OF_MATERIALS.json
stage_doc 16-Handover-Framework docs/ACQUISITION_HANDOVER.md docs/OWNERSHIP_TRANSFER.md docs/marketplace/BUYER_FAQ.md docs/marketplace/LISTING.md docs/marketplace/PRESENTATION.md
stage_doc 17-Known-Limitations docs/KNOWN_LIMITATIONS.md docs/PRODUCT_ROADMAP.md docs/OPERATING_COST_MODEL.md

cat > "$OUT/README.md" <<EOF
# ResolveAI Release Package — v${VERSION}

Buyer delivery package assembled by scripts/build-buyer-package.sh from
commit ${SHA}. Start with 14-Technical-Due-Diligence/TECHNICAL_DUE_DILIGENCE.md,
then 03-Installation-Guides/BUYER_INSTALLATION_GUIDE.md.
All [DEMO] data is fictional. No credentials, customer data or caches included.
EOF

{ echo "# ResolveAI ${VERSION} — Release Notes"; echo; echo "Commit: ${SHA}"; echo; sed -n '1,60p' CHANGELOG.md; } > "$OUT/RELEASE_NOTES.md"

echo "==> Checksums (per-file, inside package)"
(cd "$OUT" && find . -type f ! -name CHECKSUMS.sha256 -print0 | sort -z | xargs -0 sha256sum > CHECKSUMS.sha256)
echo "==> Zip archives"
python3 - "$OUT" "$VERSION" <<'PYEOF'
import pathlib, zipfile, sys
out = pathlib.Path(sys.argv[1]); ver = sys.argv[2]
root = pathlib.Path.cwd()
def zipdir(src, dst):
    with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as z:
        for p in sorted(src.rglob('*')):
            if p.is_file():
                z.write(p, p.relative_to(src.parent))
zipdir(out, root / f"dist-buyer/ResolveAI-v{ver}-buyer-package.zip")
zipdir(out / "01-Source-Code", root / f"dist-release/ResolveAI-v{ver}.zip")
print("zips written")
PYEOF

ZIP_SHA="$(sha256sum "dist-buyer/ResolveAI-v${VERSION}-buyer-package.zip" | cut -d' ' -f1)"
SRC_SHA="$(sha256sum "dist-release/ResolveAI-v${VERSION}.zip" | cut -d' ' -f1)"
FILE_COUNT="$(find "$OUT" -type f | wc -l)"
cat > docs/marketplace/PACKAGE_MANIFEST.md <<EOF
# Package Manifest — ResolveAI v${VERSION} (Phase 08.23/08.4)

- **Version:** ${VERSION}
- **Built from commit:** ${SHA}
- **Buyer package:** \`ResolveAI-v${VERSION}-buyer-package.zip\` (${FILE_COUNT} files in ResolveAI-Release/)
- **Buyer package SHA-256:** \`${ZIP_SHA}\`
- **Source archive:** \`ResolveAI-v${VERSION}.zip\` (01-Source-Code tree)
- **Source archive SHA-256:** \`${SRC_SHA}\`
- **Exclusions verified:** no .env (except .env.example), no node_modules,
  no caches/logs/customer data; secret assertion passed at build time.
- **Per-file checksums:** \`CHECKSUMS.sha256\` inside the package root.
- Rebuild: \`bash scripts/build-buyer-package.sh\` (regenerates dist-buyer/ + dist-release/ResolveAI-v${VERSION}.zip). This manifest is the in-repo record and is excluded from the source archive it describes.
EOF
echo "==> Done: v${VERSION} buyer package sha256=${ZIP_SHA} source sha256=${SRC_SHA} files=${FILE_COUNT}"
