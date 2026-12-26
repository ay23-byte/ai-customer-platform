#!/usr/bin/env python3
"""
Real-PostgreSQL verification harness (FINAL-001 / FINAL-007).

Spins up an isolated Postgres (pgserver bundle) + pgvector, stubs the
Supabase `auth` schema the way Supabase provides it (auth.users + auth.uid()
reading the `app.user_id` GUC + authenticated/anon/service_role roles),
then executes THE ACTUAL migration files in supabase/migrations/ verbatim
and asserts tenant isolation, RBAC/RLS, invites, last-owner guard,
hybrid retrieval, EXPLAIN output, the legacy-id upgrade path, and a
pg_dump -> restore cycle.

This verifies the SQL that ships. It does NOT verify Supabase Auth email
flows (those need a real Supabase project — see docs/FINAL_PRODUCTION_LEDGER.md).

Usage:
  pip install pgserver 'psycopg[binary]'
  # pgvector must be available in the pgserver install (build from source:
  # see docs/DEPLOYMENT_GUIDE.md "Local Postgres verification").
  python3 scripts/verify-postgres.py [--keep-data]

Exit code 0 = all checks passed.
"""
import argparse
import pathlib
import subprocess
import sys
import tempfile
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]
RESULTS = []


def check(name, cond, detail=""):
    status = "PASS" if cond else "FAIL"
    RESULTS.append((name, bool(cond)))
    print(f"[{status}] {name}" + (f" — {detail}" if detail and not cond else ""))


STUB_AUTH = """
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text,
  aud text default 'authenticated',
  role text default 'authenticated',
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create or replace function auth.uid() returns uuid
language sql stable as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public to authenticated, anon, service_role;
"""


def grant_supabase_defaults(cur):
    # Harness stand-in for Supabase's creation-time default privileges.
    # Called BEFORE each migration file (see apply_migrations), never after
    # the final file, so in-migration REVOKEs (0005, 0006) are not undone.
    cur.execute("grant all on all tables in schema public to authenticated, anon")
    cur.execute("grant all on all sequences in schema public to authenticated, anon")
    cur.execute("grant all on all functions in schema public to authenticated, anon")
    cur.execute("grant all on all tables in schema public to service_role")


STUB_PGCRYPTO = """
-- pgserver bundle lacks contrib pgcrypto (Supabase ships it). Stub the one
-- function migrations use; gen_random_uuid() is core since PG13.
create or replace function gen_random_bytes(n int) returns bytea
language plpgsql as $$
declare b bytea := ''; i int := 0;
begin
  while octet_length(b) < n loop
    i := i + 1;
    b := b || sha256(convert_to(random()::text || clock_timestamp()::text || txid_current()::text || i::text, 'UTF8'));
  end loop;
  return substring(b from 1 for n);
end $$;
"""


def apply_sql_file(cur, path):
    sql = path.read_text()
    # Only deviation from verbatim execution: pgcrypto extension creation is
    # replaced by the stub above (documented in module docstring).
    sql = sql.replace("create extension if not exists pgcrypto;",
                      "-- pgcrypto stubbed by harness (see scripts/verify-postgres.py)")
    cur.execute(sql)


def apply_migrations(cur, simulate_supabase_defaults=False):
    # Supabase platform default privileges apply when an object is CREATED,
    # i.e. before any REVOKE later in migration order. Simulate faithfully:
    # grant defaults on already-existing objects BEFORE each file runs, so
    # deliberate revokes (0005 rate-limit RPC, 0006 least-privilege) win.
    migs = sorted((ROOT / "supabase/migrations").glob("*.sql"))
    for m in migs:
        if simulate_supabase_defaults:
            grant_supabase_defaults(cur)
        apply_sql_file(cur, m)
    return [m.name for m in migs]


def as_user(cur, user_id):
    cur.execute("set role authenticated")
    cur.execute("select set_config('app.user_id', %s, false)", (str(user_id),))


def as_superuser(cur):
    cur.execute("reset role")
    cur.execute("select set_config('app.user_id', '', false)")


def vec(n=1536, hot_index=0, hot=1.0, base=0.001):
    vals = [base] * n
    vals[hot_index] = hot
    return "[" + ",".join(str(v) for v in vals) + "]"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep-data", action="store_true")
    args = ap.parse_args()

    try:
        import pgserver
        import psycopg
    except ImportError as e:
        print(f"BLOCKED: pgserver/psycopg unavailable ({e}). pip install pgserver 'psycopg[binary]'")
        return 2

    data_dir = tempfile.mkdtemp(prefix="resolveai-pgtest-")
    server = pgserver.get_server(data_dir)
    uri = server.get_uri()
    print(f"Postgres up at {data_dir} ({server.get_sys_info() if hasattr(server,'get_sys_info') else 'pgserver'})")
    failures = 0
    try:
        with psycopg.connect(uri, autocommit=True) as conn:
            cur = conn.cursor()
            # ---------- FRESH INSTALL ----------
            cur.execute(STUB_PGCRYPTO)
            cur.execute(STUB_AUTH)
            names = apply_migrations(cur, simulate_supabase_defaults=True)
            print(f"applied migrations: {names}")
            cur.execute("select count(*) from information_schema.tables where table_schema='public'")
            check("fresh install creates schema", cur.fetchone()[0] >= 20, f"tables={cur.fetchone()}")
            cur.execute("select count(*) from pg_policies where schemaname='public'")
            check("RLS policies exist", cur.fetchone()[0] >= 20)
            cur.execute("select relname, relrowsecurity from pg_class where relname in ('knowledge_chunks','conversations','subscriptions','messages') order by 1")
            check("RLS enabled on core tables", all(r[1] for r in cur.fetchall()))

            # ---------- USERS ----------
            A = uuid.UUID("11111111-1111-1111-1111-111111111111")
            B = uuid.UUID("22222222-2222-2222-2222-222222222222")
            C = uuid.UUID("33333333-3333-3333-3333-333333333333")
            cur.execute("insert into auth.users(id,email) values (%s,'a@example.test'),(%s,'b@example.test'),(%s,'c@example.test')",
                        (A, B, C))
            cur.execute("select count(*) from public.profiles")
            check("profiles auto-created by trigger", cur.fetchone()[0] == 3)

            def create_ws(user, name):
                as_user(cur, user)
                cur.execute("select id, name from public.create_workspace(%s)", (name,))
                row = cur.fetchone()
                as_superuser(cur)
                return row

            ws_a, _ = create_ws(A, "Workspace A")
            ws_b, _ = create_ws(B, "Workspace B")
            check("create_workspace RPC bootstraps tenant", bool(ws_a and ws_b))
            cur.execute("select count(*) from public.widget_configurations where public_key like 'rw_pub_%'")
            check("widget configs created with public keys", cur.fetchone()[0] == 2)
            cur.execute("select plan_name, status from public.subscriptions where workspace_id=%s", (ws_a,))
            check("trial subscription created", cur.fetchone() == ("trial", "trialing"))

            # ---------- TENANT ISOLATION (knowledge) ----------
            as_user(cur, A)
            cur.execute("insert into public.knowledge_sources(workspace_id,title,content,status) values (%s,'A refunds','Refund within 30 days with receipt.','ready') returning id", (ws_a,))
            src_a = cur.fetchone()[0]
            as_superuser(cur)  # ingestion pipeline writes chunks server-side (service role), never via clients
            cur.execute("insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,embedding) values (%s,%s,0,'Refund within 30 days with receipt.', %s::vector)",
                        (ws_a, src_a, vec(hot_index=0, hot=1.0)))
            as_user(cur, A)
            cur.execute("insert into public.conversations(workspace_id,customer_name,subject,status) values (%s,'Cust A','Where is my refund?','open') returning id", (ws_a,))
            conv_a = cur.fetchone()[0]
            as_superuser(cur)

            as_user(cur, B)
            cur.execute("select count(*) from public.knowledge_sources where id=%s", (src_a,))
            check("B cannot read A's knowledge (RLS)", cur.fetchone()[0] == 0)
            cur.execute("select count(*) from public.conversations where id=%s", (conv_a,))
            check("B cannot read A's conversations (RLS)", cur.fetchone()[0] == 0)
            try:
                cur.execute("insert into public.knowledge_sources(workspace_id,title,content) values (%s,'injected','x')", (ws_a,))
                check("B cannot insert into A's workspace", False, "insert unexpectedly succeeded")
            except Exception:
                conn.rollback()
                check("B cannot insert into A's workspace", True)
            try:
                cur.execute("select count(*) from public.match_knowledge_chunks(%s, %s::vector, 'refund', 5)", (str(ws_a), vec(hot_index=0, hot=1.0)))
                n = cur.fetchone()[0]
                check("retrieval RPC blocked for non-member B", n == 0, f"leaked {n} rows")
            except Exception as e:
                conn.rollback()
                check("retrieval RPC blocked for non-member B", True, str(e)[:80])
            as_superuser(cur)

            # ---------- RETRIEVAL (member + keyword + service path) ----------
            as_user(cur, A)
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, %s::vector, 'refund', 5)", (str(ws_a), vec(hot_index=0, hot=1.0)))
            check("member retrieval returns own chunk (vector)", cur.fetchone()[0] >= 1)
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, null::vector, 'refund receipt', 5)", (str(ws_a),))
            check("member retrieval returns own chunk (keyword/tsvector)", cur.fetchone()[0] >= 1)
            as_superuser(cur)
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, %s::vector, 'refund', 5)", (str(ws_a), vec(hot_index=0)))
            check("service path (auth.uid null) retrieves after server-side authz", cur.fetchone()[0] >= 1)

            # ---------- ROLES ----------
            # C joins A as viewer (direct membership insert as superuser fixture)
            cur.execute("insert into public.workspace_members(workspace_id,user_id,role) values (%s,%s,'viewer')", (ws_a, C))
            as_user(cur, C)
            cur.execute("select count(*) from public.knowledge_sources where workspace_id=%s", (ws_a,))
            check("viewer can read knowledge", cur.fetchone()[0] >= 1)
            try:
                cur.execute("insert into public.agents(workspace_id,name) values (%s,'rogue bot')", (ws_a,))
                check("viewer cannot create agents", False)
            except Exception:
                conn.rollback(); check("viewer cannot create agents", True)
            try:
                cur.execute("insert into public.conversations(workspace_id,customer_name,subject) values (%s,'x','y')", (ws_a,))
                check("viewer cannot create conversations (no reply perm)", False)
            except Exception:
                conn.rollback(); check("viewer cannot create conversations (no reply perm)", True)
            try:
                cur.execute("insert into public.subscriptions(workspace_id,plan_name) values (%s,'business')", (ws_a,))
                check("viewer (any client) cannot write subscriptions", False)
            except Exception:
                conn.rollback(); check("viewer (any client) cannot write subscriptions", True)
            as_superuser(cur)
            # downgrade C to agent: conversations insert allowed, agents still denied
            cur.execute("update public.workspace_members set role='agent' where workspace_id=%s and user_id=%s", (ws_a, C))
            as_user(cur, C)
            cur.execute("insert into public.conversations(workspace_id,customer_name,subject) values (%s,'x','y') returning id", (ws_a,))
            check("agent can create conversations", cur.fetchone() is not None)
            try:
                cur.execute("insert into public.messages(workspace_id,conversation_id,sender,content) values (%s,%s,'ai','spoofed')", (ws_a, conv_a))
                check("agent cannot spoof ai sender", False)
            except Exception:
                conn.rollback(); check("agent cannot spoof ai sender", True)
            cur.execute("insert into public.messages(workspace_id,conversation_id,sender,content) values (%s,%s,'agent','real reply')", (ws_a, conv_a))
            check("agent can post agent messages", True)
            as_superuser(cur)

            # ---------- LAST OWNER GUARD ----------
            as_user(cur, A)
            try:
                cur.execute("update public.workspace_members set role='admin' where workspace_id=%s and user_id=%s", (ws_a, A))
                check("last owner cannot be demoted", False)
            except Exception:
                conn.rollback(); check("last owner cannot be demoted", True)
            as_superuser(cur)

            # ---------- INVITES ----------
            import hashlib
            token = "test-invite-token-123"
            thash = hashlib.sha256(token.encode()).hexdigest()
            as_user(cur, A)
            cur.execute("insert into public.workspace_invites(workspace_id,email,role,token_hash,expires_at,created_by) values (%s,'c@example.test','analyst',%s,now()+interval '7 days',%s)",
                        (ws_a, thash, A))
            as_superuser(cur)
            D = uuid.UUID("44444444-4444-4444-4444-444444444444")
            cur.execute("insert into auth.users(id,email) values (%s,'d@example.test')", (D,))
            as_user(cur, D)
            try:
                cur.execute("select public.accept_workspace_invite(%s)", (thash,))
                check("invite rejected for wrong email", False)
            except Exception:
                conn.rollback(); check("invite rejected for wrong email", True)
            as_superuser(cur)
            # C's role is 'agent' now; invite accept is on-conflict-do-nothing, role stays agent.
            # Use a fresh user E with matching email to prove join works.
            E = uuid.UUID("55555555-5555-5555-5555-555555555555")
            cur.execute("insert into auth.users(id,email) values (%s,'c2@example.test')", (E,))
            # re-issue invite for E's email
            cur.execute("update public.workspace_invites set email='c2@example.test' where token_hash=%s", (thash,))
            as_user(cur, E)
            cur.execute("select id from public.accept_workspace_invite(%s)", (thash,))
            check("invite accepted by matching email", cur.fetchone() is not None)
            as_superuser(cur)
            cur.execute("select role from public.workspace_members where workspace_id=%s and user_id=%s", (ws_a, E))
            check("invited member role applied (analyst)", cur.fetchone() == ("analyst",))

            # ---------- EXPLAIN retrieval ----------
            cur.execute("""
              insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,embedding)
              select %s, %s, 100+g, 'bulk chunk '||g||' about shipping and orders', %s::vector
              from generate_series(1,200) g
            """, (ws_a, src_a, vec(hot_index=5, hot=0.5, base=0.002)))
            as_user(cur, A)
            cur.execute("explain analyze select * from public.match_knowledge_chunks(%s, %s::vector, 'refund', 5)", (str(ws_a), vec()))
            plan = "\n".join(r[0] for r in cur.fetchall())
            check("retrieval EXPLAIN ANALYZE produced a plan", "Execution Time" in plan, plan[:200])
            print("---- EXPLAIN (retrieval) ----")
            print("\n".join(plan.splitlines()[:8]))
            as_superuser(cur)

            # ---------- PERSISTENT RATE LIMITING (0005) ----------
            as_superuser(cur)
            outcomes = []
            for _ in range(4):
                cur.execute("select allowed, remaining, reset_at > now() from public.consume_rate_limit('harness-key', 60, 3)")
                outcomes.append(cur.fetchone())
            check("rate-limit RPC allows up to limit", [o[0] for o in outcomes] == [True, True, True, False])
            check("rate-limit RPC reports remaining/reset", outcomes[0][1] == 2 and outcomes[0][2] is True)
            cur.execute("select allowed from public.consume_rate_limit('harness-other', 60, 3)")
            check("rate-limit keys are independent", cur.fetchone()[0] is True)
            as_user(cur, C)
            try:
                cur.execute("select count(*) from public.rate_limit_windows")
                rl_visible = cur.fetchone()[0]
            except Exception:
                rl_visible = 0  # 0006: no table privilege at all — equally denied
            check("clients cannot read rate-limit counters (RLS/privilege)", rl_visible == 0)
            blocked = False
            try:
                cur.execute("select public.consume_rate_limit('harness-key', 60, 3)")
            except Exception:
                blocked = True
            check("clients cannot call rate-limit RPC (revoked)", blocked)
            as_superuser(cur)

            # ---------- LEAST-PRIVILEGE GRANTS (0006) ----------
            # information_schema assertions (role-agnostic, run as superuser)
            as_superuser(cur)
            cur.execute("""
              select count(*) from information_schema.table_privileges
              where table_schema='public' and grantee='anon' and privilege_type in ('SELECT','INSERT','UPDATE','DELETE')
            """)
            check("0006: anon has no table privileges", cur.fetchone()[0] == 0)
            cur.execute("""
              select count(*) from information_schema.table_privileges
              where table_schema='public' and grantee='authenticated'
                and table_name <> 'rate_limit_windows'
                and privilege_type in ('SELECT','INSERT','UPDATE','DELETE')
            """)
            auth_grants = cur.fetchone()[0]
            check("0006: authenticated granted on all app tables (20 tables x 4 ops)", auth_grants >= 80, f"grants={auth_grants}")
            cur.execute("""
              select count(*) from information_schema.table_privileges
              where table_schema='public' and grantee='authenticated' and table_name='rate_limit_windows'
            """)
            check("0006: authenticated has nothing on rate_limit_windows", cur.fetchone()[0] == 0)
            cur.execute("""
              select has_function_privilege('anon','public.create_workspace(text)','execute'),
                     has_function_privilege('authenticated','public.create_workspace(text)','execute'),
                     has_function_privilege('authenticated','public.consume_rate_limit(text,int,int)','execute'),
                     has_function_privilege('service_role','public.consume_rate_limit(text,int,int)','execute'),
                     has_function_privilege('authenticated','public.touch_updated_at()','execute'),
                     has_function_privilege('authenticated','public.match_knowledge_chunks(uuid,vector,text,int)','execute')
            """)
            a,b,c,d,e,f = cur.fetchone()
            check("0006: anon cannot execute create_workspace", a is False)
            check("0006: authenticated can execute create_workspace", b is True)
            check("0006: authenticated cannot execute consume_rate_limit", c is False)
            check("0006: service_role can execute consume_rate_limit", d is True)
            check("0006: authenticated cannot execute trigger function directly", e is False)
            check("0006: authenticated can execute match_knowledge_chunks", f is True)
            # behavioral: anon role is denied at the privilege layer
            cur.execute("set role anon")
            denied = False
            try:
                cur.execute("select count(*) from public.messages")
            except Exception:
                denied = True
            finally:
                cur.execute("reset role")
            check("0006: anon SELECT on messages denied (permission)", denied)
            as_superuser(cur)

            # ---------- LEGACY UPGRADE (serial -> uuid + migrations) ----------
            from urllib.parse import urlparse, urlunparse
            def with_db(u, db):
                parts = urlparse(u)
                return urlunparse(parts._replace(path="/" + db))
            with psycopg.connect(with_db(uri, "postgres"), autocommit=True) as ac:
                ac.execute("drop database if exists legacydb")
                ac.execute("create database legacydb")
            with psycopg.connect(with_db(uri, "legacydb"), autocommit=True) as lc:
                lcur = lc.cursor()
                lcur.execute(STUB_PGCRYPTO)
                lcur.execute(STUB_AUTH)
                lcur.execute("""
                  create table public.agents(id serial primary key, name text, role text, status text, email text, resolved_count int default 0, created_at timestamptz default now());
                  create table public.knowledge_sources(id serial primary key, title text, type text, category text, content text, source_url text default '', status text, is_active boolean default true, chunks int default 0, views int default 0, created_at timestamptz default now());
                  create table public.conversations(id serial primary key, customer_name text, customer_email text, channel text, subject text, status text, priority text, assigned_to bigint references public.agents(id), satisfaction int, created_at timestamptz default now(), updated_at timestamptz default now());
                  create table public.messages(id serial primary key, conversation_id bigint references public.conversations(id), sender text, content text, confidence int, source_title text default '', created_at timestamptz default now());
                  create table public.bot_settings(id serial primary key, bot_name text, welcome_message text, fallback_message text, tone text, escalation_threshold int, working_hours text);
                  create table public.subscriptions(id serial primary key, plan_name text, monthly_fee numeric, included_messages int, overage_rate numeric, ai_messages_used int default 0, human_handoffs int default 0, status text, created_at timestamptz default now());
                  create table public.invoices(id serial primary key, invoice_number text, description text, amount numeric, due_date date, status text, created_at timestamptz default now());
                  insert into public.agents(name,role,status) values ('Legacy Agent','Staff','online');
                  insert into public.knowledge_sources(title,type,content,status) values ('Legacy refunds','document','Legacy refund text','ready');
                  insert into public.conversations(customer_name,subject,status,assigned_to) values ('Old Customer','Legacy chat','escalated',1);
                  insert into public.messages(conversation_id,sender,content) values (1,'customer','legacy hello'),(1,'ai','legacy reply');
                  insert into public.bot_settings(bot_name) values ('Legacy Bot');
                  insert into public.subscriptions(plan_name,monthly_fee,status) values ('Starter',29,'active');
                  insert into public.invoices(invoice_number,amount,status) values ('INV-1',29,'open');
                """)
                lcur.execute((ROOT / "supabase/legacy/convert_legacy_ids.sql").read_text())
                lcur.execute("select data_type from information_schema.columns where table_name='agents' and column_name='id'")
                check("legacy agents.id converted to uuid", lcur.fetchone() == ("uuid",))
                lcur.execute("select count(*) from public.messages m join public.conversations c on c.id = m.conversation_id")
                check("legacy messages still linked to conversations", lcur.fetchone()[0] == 2)
                lcur.execute("select count(*) from public.conversations where assigned_to is not null")
                check("legacy assigned_to cleared (pointed at agent rows)", lcur.fetchone()[0] == 0)
                apply_migrations(lcur)
                grant_supabase_defaults(lcur)
                lcur.execute("select count(*) from public.knowledge_sources where title='Legacy refunds'")
                check("legacy rows survive full migration", lcur.fetchone()[0] == 1)
                lcur.execute("select data_type from information_schema.columns where table_name='knowledge_sources' and column_name='workspace_id'")
                check("legacy tables gained workspace_id", lcur.fetchone() == ("uuid",))
                lcur.execute("insert into public.agents(name) values ('Post-upgrade Agent') returning id")
                check("post-upgrade inserts get uuid defaults", lcur.fetchone() is not None)
            conn2 = psycopg.connect(uri, autocommit=True)
            conn2.close()

            # ---------- BACKUP / RESTORE ----------
            bindir = pathlib.Path(pgserver.__file__).parent / "pginstall" / "bin"
            dump = pathlib.Path(tempfile.gettempdir()) / "resolveai-test.dump"
            env = {"PATH": str(bindir)}
            subprocess.run([str(bindir / "pg_dump"), "-Fc", "-f", str(dump), uri], check=True, capture_output=True)
            cur.execute("select (select count(*) from public.conversations), (select count(*) from public.knowledge_chunks)")
            before = cur.fetchone()
            conn.close()
            from urllib.parse import urlparse, urlunparse
            def with_db(u, db):
                parts = urlparse(u)
                return urlunparse(parts._replace(path="/" + db))
            admin_uri = with_db(uri, "postgres")
            restored_uri = with_db(uri, "restoredb")
            with psycopg.connect(admin_uri, autocommit=True) as ac:
                ac.execute("drop database if exists restoredb")
                ac.execute("create database restoredb")
            subprocess.run([str(bindir / "pg_restore"), "-d", restored_uri, str(dump)], check=True, capture_output=True)
            with psycopg.connect(restored_uri, autocommit=True) as rc:
                rcur = rc.cursor()
                rcur.execute("select (select count(*) from public.conversations), (select count(*) from public.knowledge_chunks)")
                after = rcur.fetchone()
                check("pg_dump/restore preserves row counts", before == after, f"{before} -> {after}")
                rcur.execute(STUB_AUTH)
                rcur.execute("select set_config('app.user_id', %s, false)", (str(B),))
                rcur.execute("set role authenticated")
                rcur.execute("select count(*) from public.knowledge_sources where workspace_id=%s", (str(ws_a),))
                check("restored DB still isolates tenants", rcur.fetchone()[0] == 0)
            dump.unlink(missing_ok=True)
    finally:
        try:
            server.cleanup()
        except Exception:
            pass
        if not args.keep_data:
            import shutil
            shutil.rmtree(data_dir, ignore_errors=True)

    total = len(RESULTS)
    failures = sum(1 for _, ok in RESULTS if not ok)
    print(f"\n{total - failures}/{total} checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
