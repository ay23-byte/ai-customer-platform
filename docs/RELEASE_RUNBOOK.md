# Release & Rollback Runbook — Phase 07 (07.27, 07.30)

## Versioning

Semantic versioning in `package.json` (current version: **1.0.0**).
Tags: `v<semver>` (e.g. `v1.0.0-rc.1`, then `v1.0.0`). The tag trigger in
`.github/workflows/release.yml` builds + packages the buyer tarball — it
never publishes or deploys by itself.

## Release procedure

1. **Freeze candidate:** bump `package.json` version, regenerate SBOM
   (`npm run sbom`), update `CHANGELOG.md`.
2. **Acceptance gate:** `bash scripts/acceptance-run.sh run-1|2|3` — three
   consecutive PASS on the same commit, plus clean-room install
   (`docs/CLEAN_INSTALL_VERIFICATION.md`) and backup rehearsal
   (`python3 scripts/backup-rehearsal.py`).
3. **Package:** `bash scripts/package-release.sh` →
   `dist-release/resolveai-<version>.tar.gz` + SHA-256. The script enforces
   a committed-snapshot policy: untracked and locally modified files cannot
   enter either archive. Known private/generated paths and links are rejected.
   Review tracked content for sensitive data separately. Full buyer archive:
   `bash scripts/build-buyer-package.sh` (manifest in `dist-buyer/`).
4. **Verify archive:** extract to a temp dir; assert no `.env` (except
   `.env.example`), no `node_modules`, migrations 0001–0012 present,
   `package.json` version matches; recompute SHA-256 and compare.
5. **Tag & publish:** `git tag v<version>` → push tag; attach the tarball +
   checksum to the GitHub Release with changelog notes. (Manual step —
   deliberately no auto-publish credentials in CI.)
6. **Retain:** keep the tarball + `docs/evidence-phase07/` with the release
   record; every report is tied to its tested commit SHA.

Phase 07 instance: `resolveai-1.0.0-rc.1.tar.gz` built by
`scripts/package-release.sh` from the committed accepted tree (acceptance
runs on `b34a589`; later commits are docs/packaging-only). The script
prints the archive SHA-256 at packaging time; the value for the shipped
archive is recorded in the PR description / GitHub Release (verify the actual distributed archive — `sha256sum dist-release/*.tar.gz`).

## Rollback

- **App:** redeploy previous version artifact/tag (Vercel instant rollback,
  or previous container image). Forward-fix preferred over rollback when a
  data migration is involved.
- **Database:** migrations are additive-only by policy. Prefer a
  forward migration that corrects course; restore-from-backup
  (`docs/BACKUP_AND_RECOVERY.md`) only into a fresh database with explicit
  `CONFIRM_RESTORE=<dbname>`, never over production in-place.
- **Config:** revert env changes; `/api/health` booleans confirm effective
  configuration (never secret values).

## Hotfix lane

Branch from the release tag → minimal fix + regression test →
`bash scripts/acceptance-run.sh hotfix-1` must pass → new patch version →
re-package. Never hotfix by editing a published tarball.
