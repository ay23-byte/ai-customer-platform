#!/usr/bin/env python3
"""
Backup/restore rehearsal (Phase 07.26).

Exercises the SHIPPED operator scripts (scripts/backup-db.sh +
scripts/restore-db.sh) end-to-end against a disposable pgserver Postgres
with all real migrations applied and SYNTHETIC data only:

  1. fresh instance + stub auth + migrations 0001-0010 (verify-postgres harness)
  2. synthetic workspace + knowledge rows
  3. backup-db.sh  -> custom-format dump + SHA-256 sidecar (verified)
  4. restore-db.sh --dry-run (touches nothing)
  5. restore-db.sh with WRONG CONFIRM_RESTORE -> refused
  6. restore-db.sh into a fresh empty database (exact CONFIRM_RESTORE)
  7. row-count / policy / extension parity assertions on the restored DB

Evidence: docs/evidence-phase07/backup-restore.json (counts + booleans only;
no connection strings, no credentials — local socket instance has none).

Usage: python3 scripts/backup-rehearsal.py   (exit 0 = rehearsal passed)
"""
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import urllib.parse
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
BIN_DIR = None  # filled from pgserver package location


def load_harness():
    spec = importlib.util.spec_from_file_location(
        "verify_postgres", ROOT / "scripts" / "verify-postgres.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def db_uri(base_uri, dbname):
    parts = urllib.parse.urlparse(base_uri)
    return urllib.parse.urlunparse(parts._replace(path="/" + dbname))


def run(cmd, env_extra=None, expect=0):
    env = dict(os.environ)
    env["PGDUMP_BIN"] = str(pathlib.Path(BIN_DIR) / "pg_dump")
    env["PGRESTORE_BIN"] = str(pathlib.Path(BIN_DIR) / "pg_restore")
    if env_extra:
        env.update(env_extra)
    p = subprocess.run(cmd, capture_output=True, text=True, env=env, cwd=str(ROOT))
    ok = (p.returncode == expect)
    return p, ok


def main():
    global BIN_DIR
    try:
        import pgserver
        import psycopg
    except ImportError as e:
        print(f"BLOCKED: pgserver/psycopg unavailable ({e})")
        return 2
    BIN_DIR = pathlib.Path(pgserver.__file__).resolve().parent / "pginstall" / "bin"
    if not (BIN_DIR / "pg_dump").exists():
        print(f"BLOCKED: bundled pg_dump not found under {BIN_DIR}")
        return 2

    H = load_harness()
    results = []

    def check(name, cond, detail=""):
        results.append({"check": name, "pass": bool(cond), "detail": str(detail)[:300]})
        print(f"{'PASS' if cond else 'FAIL'}  {name}  {detail}")

    data_dir = tempfile.mkdtemp(prefix="resolveai-backup-rehearsal-")
    backup_dir = pathlib.Path(tempfile.mkdtemp(prefix="resolveai-backups-"))
    server = pgserver.get_server(data_dir)
    base_uri = server.get_uri()
    src_uri = db_uri(base_uri, "resolveai_src")
    dst_uri = db_uri(base_uri, "resolveai_dst")
    migration_names = []
    src_counts = {}
    dump_file = None
    try:
        with psycopg.connect(base_uri, autocommit=True) as conn:
            conn.execute("create database resolveai_src")
            conn.execute("create database resolveai_dst")

        with psycopg.connect(src_uri, autocommit=True) as conn:
            cur = conn.cursor()
            cur.execute(H.STUB_PGCRYPTO)
            cur.execute(H.STUB_AUTH)
            migration_names = H.apply_migrations(cur, simulate_supabase_defaults=True)
            check("migrations applied to source", len(migration_names) == 10,
                  ", ".join(migration_names))

            user = uuid.UUID("11111111-1111-1111-1111-111111111111")
            cur.execute("insert into auth.users(id,email) values (%s,'backup-rehearsal@example.test')", (user,))
            H.as_user(cur, user)
            cur.execute("select id, name from public.create_workspace(%s)", ("Synthetic Backup Co",))
            ws_id = cur.fetchone()[0]
            H.as_superuser(cur)

            cur.execute(
                "insert into public.knowledge_sources(workspace_id,title,content,status) "
                "values (%s,'Refund policy','Refund within 30 days with receipt.','ready') returning id",
                (ws_id,))
            src1 = cur.fetchone()[0]
            cur.execute(
                "insert into public.knowledge_sources(workspace_id,title,content,status) "
                "values (%s,'Support hours','Support desk open 9am-5pm Mon-Fri.','ready') returning id",
                (ws_id,))
            src2 = cur.fetchone()[0]
            for i, (src, text, hot) in enumerate([
                    (src1, "Refund within 30 days with receipt.", 1.0),
                    (src1, "Refunds are issued to the original payment method.", 0.8),
                    (src2, "Support desk open 9am-5pm Monday to Friday.", 0.6)]):
                cur.execute(
                    "insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,embedding) "
                    "values (%s,%s,%s,%s,%s::vector)",
                    (ws_id, src, i, text, H.vec(hot_index=i, hot=hot)))

            for t in ("profiles", "workspaces", "workspace_members", "knowledge_sources", "knowledge_chunks"):
                cur.execute(f"select count(*) from public.{t}")
                src_counts[t] = cur.fetchone()[0]
            cur.execute("select count(*) from pg_policies where schemaname='public'")
            src_policies = cur.fetchone()[0]
            cur.execute("select version()")
            pg_version = cur.fetchone()[0]
        check("synthetic data seeded", src_counts.get("knowledge_chunks") == 3
              and src_counts.get("workspaces") == 1, str(src_counts))

        # ---- backup via shipped script -------------------------------------
        p, ok = run(["bash", "scripts/backup-db.sh", str(backup_dir)],
                    {"DATABASE_URL": src_uri})
        dumps = sorted(backup_dir.glob("resolveai-*.dump")) if backup_dir.exists() else []
        dump_file = dumps[0] if dumps else None
        check("backup-db.sh exit 0 + dump written", ok and dump_file is not None,
              (p.stderr or p.stdout).strip().splitlines()[-1:] )

        sha_ok = False
        if dump_file:
            sidecar = pathlib.Path(str(dump_file) + ".sha256")
            sha_ok = sidecar.exists()
            if sha_ok:
                q = subprocess.run(["sha256sum", "-c", sidecar.name], cwd=str(backup_dir),
                                   capture_output=True, text=True)
                sha_ok = q.returncode == 0
        check("SHA-256 sidecar verifies", sha_ok)

        # ---- restore guards -------------------------------------------------
        p, _ = run(["bash", "scripts/restore-db.sh", "--dry-run", str(dump_file)])
        check("restore --dry-run lists contents, exit 0", p.returncode == 0
              and "nothing was restored" in p.stdout)

        p, _ = run(["bash", "scripts/restore-db.sh", str(dump_file)],
                   {"TARGET_DATABASE_URL": dst_uri, "CONFIRM_RESTORE": "wrong_name"})
        check("restore refuses mismatched CONFIRM_RESTORE", p.returncode != 0
              and "does not match" in (p.stderr or ""), f"exit={p.returncode}")

        p, ok = run(["bash", "scripts/restore-db.sh", str(dump_file)],
                    {"TARGET_DATABASE_URL": dst_uri, "CONFIRM_RESTORE": "resolveai_dst"})
        check("restore into empty database exit 0", ok,
              (p.stderr or "").strip().splitlines()[-1:] if p.stderr else "ok")

        # ---- parity assertions on restored DB ------------------------------
        with psycopg.connect(dst_uri, autocommit=True) as conn:
            cur = conn.cursor()
            dst_counts = {}
            for t in src_counts:
                cur.execute(f"select count(*) from public.{t}")
                dst_counts[t] = cur.fetchone()[0]
            check("row counts identical after restore", dst_counts == src_counts,
                  f"src={src_counts} dst={dst_counts}")
            cur.execute("select name from public.workspaces")
            check("workspace row round-trips", cur.fetchone()[0] == "Synthetic Backup Co")
            cur.execute("select count(*) from pg_policies where schemaname='public'")
            check("RLS policies restored", cur.fetchone()[0] == src_policies,
                  f"policies={cur.fetchone() if False else ''}src={src_policies}")
            cur.execute("select extname from pg_extension where extname='vector'")
            check("pgvector extension restored", cur.fetchone() is not None)
            cur.execute(
                "select count(*) from public.match_knowledge_chunks(%s, %s::vector, 'refund', 5)",
                (str(ws_id), H.vec(hot_index=0, hot=1.0)))
            check("hybrid retrieval RPC works post-restore", cur.fetchone()[0] >= 1)

        evidence = {
            "rehearsal": "backup/restore via shipped scripts on disposable pgserver (synthetic data)",
            "postgres_version": pg_version,
            "migrations_applied": migration_names,
            "source_counts": src_counts,
            "restored_counts": dst_counts,
            "rls_policies_source": src_policies,
            "dump_bytes": dump_file.stat().st_size if dump_file else None,
            "checks": results,
            "overall_pass": all(r["pass"] for r in results),
        }
        out = ROOT / "docs" / "evidence-phase07" / "backup-restore.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(evidence, indent=2) + "\n")
        print(f"evidence: {out}  overall_pass={evidence['overall_pass']}")
        return 0 if evidence["overall_pass"] else 1
    finally:
        try:
            server.cleanup()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
