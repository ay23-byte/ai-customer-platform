#!/usr/bin/env python3
"""
Demo seed rehearsal (Phase 08.12).

Applies the SHIPPED supabase/demo/seed-demo.sql against a disposable
pgserver PostgreSQL (all migrations 0001-0010 + stub auth), twice
(idempotency), then asserts: seeded counts, [DEMO] labelling, tenant
isolation under RLS (outsider sees nothing; demo owner sees the demo),
hybrid retrieval RPC finds the returns chunk, and reset-demo.sql removes
the workspace completely (cascade) leaving a second tenant untouched.

Evidence: docs/evidence-phase07/demo-seed.json (synthetic data only).
Usage: python3 scripts/demo-rehearsal.py  (exit 0 = pass)
"""
import importlib.util
import json
import pathlib
import sys
import tempfile
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEMO_WS = "de000010-0000-4000-8000-000000000010"
OWNER = "de000001-0000-4000-8000-000000000001"
OUTSIDER = "de000002-0000-4000-8000-000000000002"


def load_harness():
    spec = importlib.util.spec_from_file_location(
        "verify_postgres", ROOT / "scripts" / "verify-postgres.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    try:
        import pgserver
        import psycopg
    except ImportError as e:
        print(f"BLOCKED: pgserver/psycopg unavailable ({e})")
        return 2
    H = load_harness()
    results = []

    def check(name, cond, detail=""):
        results.append({"check": name, "pass": bool(cond), "detail": str(detail)[:240]})
        print(f"{'PASS' if cond else 'FAIL'}  {name}  {detail}")

    seed_sql = (ROOT / "supabase/demo/seed-demo.sql").read_text()
    reset_sql = (ROOT / "supabase/demo/reset-demo.sql").read_text()

    server = pgserver.get_server(tempfile.mkdtemp(prefix="resolveai-demo-"))
    try:
        with psycopg.connect(server.get_uri(), autocommit=True) as conn:
            cur = conn.cursor()
            cur.execute(H.STUB_PGCRYPTO)
            cur.execute(H.STUB_AUTH)
            names = H.apply_migrations(cur, simulate_supabase_defaults=True)
            check("migrations applied", len(names) >= 11, names[-1])

            cur.execute(
                "insert into auth.users(id,email) values (%s,'demo.owner@resolveai.demo'),(%s,'outsider@example.test')",
                (OWNER, OUTSIDER))
            # a second, pre-existing tenant that reset must NOT touch
            cur.execute("insert into public.workspaces(id,name) values ('de0000bb-0000-4000-8000-0000000000bb','Keep Me Tenant')")

            cur.execute(seed_sql)
            counts1 = {}
            for t in ("workspaces", "agents", "knowledge_sources", "knowledge_chunks",
                      "widget_configurations", "conversations", "messages", "tickets", "usage_events"):
                cur.execute(f"select count(*) from public.{t} where workspace_id=%s"
                            if t != "workspaces" else "select count(*) from public.workspaces where id=%s",
                            (DEMO_WS,))
                counts1[t] = cur.fetchone()[0]
            check("seed counts", counts1 == {
                "workspaces": 1, "agents": 1, "knowledge_sources": 2, "knowledge_chunks": 3,
                "widget_configurations": 1, "conversations": 1, "messages": 3,
                "tickets": 1, "usage_events": 2}, str(counts1))

            cur.execute("select name from public.workspaces where id=%s", (DEMO_WS,))
            check("workspace labelled [DEMO]", cur.fetchone()[0].startswith("[DEMO]"))

            cur.execute(seed_sql)  # idempotent re-apply
            cur.execute("select count(*) from public.knowledge_chunks where workspace_id=%s", (DEMO_WS,))
            check("seed idempotent on re-apply", cur.fetchone()[0] == 3)

            H.as_user(cur, uuid.UUID(OUTSIDER))
            cur.execute("select count(*) from public.knowledge_sources where id='de000030-0000-4000-8000-000000000030'")
            check("outsider sees no demo knowledge (RLS)", cur.fetchone()[0] == 0)
            H.as_superuser(cur)

            H.as_user(cur, uuid.UUID(OWNER))
            cur.execute("select count(*) from public.knowledge_sources where workspace_id=%s", (DEMO_WS,))
            check("demo owner sees demo knowledge (RLS)", cur.fetchone()[0] == 2)
            cur.execute(
                "select count(*) from public.match_knowledge_chunks(%s, %s::vector, 'refund 30 days', 5)",
                (DEMO_WS, H.vec()))
            check("retrieval RPC finds demo returns chunk", cur.fetchone()[0] >= 1)
            H.as_superuser(cur)

            # P08-D1 probe: the demo OWNER role (authenticated) deleting its
            # own workspace must succeed post-0011 (cascade past the guard).
            H.as_user(cur, uuid.UUID(OWNER))
            try:
                cur.execute("delete from public.workspaces where id=%s", (DEMO_WS,))
                owner_delete_ok = True
            except Exception as e:
                owner_delete_ok = False
                print("owner-delete error:", str(e)[:200])
            H.as_superuser(cur)
            check("owner can delete own workspace (0011 guard fix)", owner_delete_ok)

            cur.execute(reset_sql)
            cur.execute("select count(*) from public.workspaces where id=%s", (DEMO_WS,))
            gone_ws = cur.fetchone()[0]
            cur.execute("select count(*) from public.knowledge_chunks where workspace_id=%s", (DEMO_WS,))
            gone_chunks = cur.fetchone()[0]
            cur.execute("select count(*) from public.workspaces where id='de0000bb-0000-4000-8000-0000000000bb'")
            kept = cur.fetchone()[0]
            check("reset removes demo workspace + children", gone_ws == 0 and gone_chunks == 0)
            check("reset leaves other tenant untouched", kept == 1)

        evidence = {
            "rehearsal": "supabase/demo/seed-demo.sql + reset-demo.sql on disposable PG 16.2 (synthetic data)",
            "seed_counts": counts1,
            "checks": results,
            "overall_pass": all(r["pass"] for r in results),
        }
        out = ROOT / "docs" / "evidence-phase07" / "demo-seed.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(evidence, indent=2) + "\n")
        print(f"evidence: {out} overall_pass={evidence['overall_pass']}")
        return 0 if evidence["overall_pass"] else 1
    finally:
        try:
            server.cleanup()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
