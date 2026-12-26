# ResolveAI — Backup and Recovery

## What to back up

- **Database** (authoritative): full `pg_dump` — schema + data +
  migration end-state. This is the only disaster-recovery artifact the
  application needs; source code is in git and `.env` values are
  re-issued by the hosting platform.
- **Migration history**: the ordered files in `supabase/migrations/`
  (git-tagged with releases). Restoring an older dump onto newer code
  requires running migrations forward — never edit applied migrations.
- **Secrets**: `SUPABASE_SERVICE_ROLE_KEY`, Stripe/AI keys live only in
  the host's secret store; they are **not** in dumps (except
  `webhook_endpoints.signing_secret` rows inside the DB — another reason
  dumps are confidential).

## Tools shipped in this repo

| Script | Purpose | Safety |
|---|---|---|
| `scripts/backup-db.sh` | `pg_dump --format=custom --no-owner --no-privileges` from `DATABASE_URL`, SHA-256 sidecar, readability check (`pg_restore --list`) | URL read from env, never printed; exits 2 without config |
| `scripts/restore-db.sh --dry-run <dump>` | Lists dump contents (tables, blobs, sizes) | Reads only; touches nothing |
| `scripts/restore-db.sh <dump>` | Restores into `TARGET_DATABASE_URL` | Refuses unless `CONFIRM_RESTORE` exactly equals the target DB name; `--exit-on-error` |

```bash
# Nightly (cron/systemd timer on the operator host):
DATABASE_URL='postgres://…' ./scripts/backup-db.sh /var/backups/resolveai
# Quarterly drill (disposable DB):
./scripts/restore-db.sh --dry-run /var/backups/resolveai/resolveai-<stamp>.dump
TARGET_DATABASE_URL='postgres://…/resolveai_drill' CONFIRM_RESTORE=resolveai_drill \
  ./scripts/restore-db.sh /var/backups/resolveai/resolveai-<stamp>.dump
```

Confidentiality: store dumps encrypted at rest (e.g. `age`/cloud KMS)
and off-host; they contain full tenant data incl. customer emails and
message contents. Rotate per your retention policy (suggested: 7 daily
+ 4 weekly, then delete; document deviations).

## Recovery procedure

1. **Stop writes**: point the app host at a maintenance page / scale to
   zero so no new rows land during restore.
2. **Pick the dump**: nearest good backup ≤ incident time; verify
   `.sha256` first (`sha256sum -c <dump>.sha256`).
3. **Dry-run**: `restore-db.sh --dry-run` — confirm expected tables and
   a sane timestamp in the filename.
4. **Restore into a NEW database** (never over the live one first):
   create empty DB `<name>_drill`, run the guarded restore with
   `CONFIRM_RESTORE=<name>_drill`.
5. **Validate the restored DB**: row counts per table vs backup-time
   expectations; run the RLS/isolation checks
   (`python3 scripts/verify-postgres.py` against a disposable copy for
   schema regressions; for a data restore, spot-check: sign in as two
   workspace members and confirm cross-workspace invisibility);
   `/api/health` against the drill DB.
6. **Cut over**: repoint `SUPABASE_URL`/pooler to the restored database
   (or restore over the original only after step 5 passes and a fresh
   pre-restore dump of the broken DB exists for forensics).
7. **Post-incident**: keep the broken DB snapshot until root cause is
   understood; record the incident in your ops log.

## Platform note (Supabase-hosted)

Supabase projects also have managed backups/PITR (plan-dependent) via
Dashboard → Database → Backups. Prefer platform PITR for point-in-time
recovery of the hosted project itself; use these scripts for
cross-project moves, air-gapped copies, and pre-upgrade snapshots
(pre-migration dumps are mandatory in `DATABASE_SCHEMA.md`'s legacy
procedure). **Never test a restore against production without the
explicit confirm-name guard above passing on a disposable target.**

## Evidence in this repository

- `scripts/verify-postgres.py` performs a real `pg_dump` → restore into
  a fresh database on every run and asserts row counts survive and
  tenant isolation holds afterwards (49→79 checks across phases,
  incl. Phase 02).
- The backup/restore scripts were sandbox-verified end-to-end on a
  disposable PostgreSQL: backup + checksum + dry-run listing + guarded
  restore + row verification; mismatched `CONFIRM_RESTORE` refusal and
  missing-config exits verified.
- Hosted Supabase restore drills remain **[BLOCKED]** pending a staging
  project (credentials unavailable in the authoring sandbox).

## Phase 06 verification

The local harness re-verified the full cycle in Phase 06: **107/107**
checks including `pg_dump`/restore row-count preservation and tenant
isolation on the restored database (`scripts/verify-postgres.py`), plus
`check-sql.py` clean across migrations 0001–0010. Hosted Supabase restore
drills remain **[BLOCKED]** pending operator staging credentials
(SEC-27). Data classes needing scheduled purges (audit logs, email
bodies, delivered-webhook ledgers) are inventoried in
`docs/DATA_RETENTION_POLICY.md`.

---

## Phase 07 rehearsal (07.26, 2026-12-26)

`python3 scripts/backup-rehearsal.py` exercises the shipped
`scripts/backup-db.sh` / `scripts/restore-db.sh` end-to-end on a disposable
PostgreSQL 16.2 (pgvector 0.8.0) with all migrations 0001–0010 and synthetic
data (1 workspace, 2 knowledge sources, 3 chunks): **12/12 checks pass** —
dump + SHA-256 sidecar verification, `--dry-run` listing, refusal on
mismatched `CONFIRM_RESTORE`, restore into a fresh empty database, and
row-count / RLS-policy (40) / pgvector-extension parity plus a working
`match_knowledge_chunks` RPC post-restore. Evidence:
`docs/evidence-phase07/backup-restore.json`. Operator note: restore targets
an **empty** database by design; move dumps to encrypted/off-host storage.
