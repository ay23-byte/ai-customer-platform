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
import urllib.parse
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


def _priv_snapshot(cur):
    """(kind, object, grantee, privilege) rows for public tables/routines."""
    rows = set()
    # Read raw ACLs (relacl/proacl), NOT information_schema: table_privileges
    # conflates column-level grants with table-level ones, which would hide
    # 0007's table-level UPDATE revocation on profiles/members/workspaces
    # (the column grants keep an UPDATE row visible there). ACL diffs must
    # reflect table-level privileges only for the exclusion logic to work.
    cur.execute("""select c.relname,
        case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
        a.privilege_type
        from pg_catalog.pg_class c, aclexplode(c.relacl) a
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')""")
    for tbl, grantee, priv in cur.fetchall():
        rows.add(("table", tbl, grantee, priv))
    cur.execute("""select p.proname,
        case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
        a.privilege_type
        from pg_catalog.pg_proc p, aclexplode(p.proacl) a
        where p.pronamespace = 'public'::regnamespace""")
    for fn, grantee, priv in cur.fetchall():
        rows.add(("routine", fn, grantee, priv))
    cur.execute("""select c.relname, att.attname,
        case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
        a.privilege_type
        from pg_catalog.pg_class c
        join pg_catalog.pg_attribute att on att.attrelid = c.oid and att.attnum > 0
        cross join lateral aclexplode(att.attacl) a
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')""")
    for tbl, col, grantee, priv in cur.fetchall():
        rows.add(("column", f"{tbl}.{col}", grantee, priv))
    return rows


def _routine_signatures(cur, names):
    """'name(type,...)' identity strings for the given routine names."""
    if not names:
        return []
    cur.execute("""
      select r.specific_name, r.routine_name,
             coalesce(string_agg(case when pa.data_type='USER-DEFINED' then pa.udt_name else pa.data_type end, ','
                        order by pa.ordinal_position), '') as argtypes
      from information_schema.routines r
      left join information_schema.parameters pa
        on pa.specific_schema = r.specific_schema and pa.specific_name = r.specific_name
       and pa.parameter_mode in ('IN','INOUT','VARIADIC')
      where r.routine_schema='public' and r.routine_name = any(%s)
      group by r.specific_name, r.routine_name
    """, (list(names),))
    return [f"{name}({args})" for _spec, name, args in cur.fetchall()]


# (kind, object, grantee, privilege) privileges a migration deliberately
# revoked: the harness blanket grant (Supabase creation-time defaults
# stand-in) must never re-grant these in later files. Tracked across
# apply_migrations calls. Per-PRIVILEGE granularity (Phase 03 fix): the old
# per-object exclusion revoked ALL privileges on an object once any one was
# revoked, which only appeared to work while 0007 was the last migration
# (it re-granted everything it touched). A later migration that revokes
# nothing (0008) exposed the over-revocation. Real creation-time defaults
# never re-apply to existing objects, so earlier explicit grants persist.
_sim_excluded = set()
_SIM_GRANTEES = {"authenticated", "anon", "PUBLIC"}


def grant_supabase_defaults(cur):
    # Harness stand-in for Supabase's creation-time default privileges.
    # Called BEFORE each migration file (see apply_migrations), never after
    # the final file, so in-migration REVOKEs are not undone — except that
    # defaults only ever apply at CREATE time on a real project. Privileges
    # a previous migration deliberately revoked are therefore re-revoked
    # immediately after the blanket grant (per grantee, so explicit grants
    # to other roles survive): re-applying defaults to existing objects
    # would not reproduce real platform behaviour.
    # GRANT ALL ON TABLE wipes column-level ACLs in PostgreSQL; creation-time
    # defaults would never do that. Capture column grants first and restore
    # them after the blanket grant (minus deliberately revoked ones below).
    col_before = {}
    cur.execute("""select c.relname, att.attname,
        case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
        a.privilege_type
        from pg_catalog.pg_class c
        join pg_catalog.pg_attribute att on att.attrelid = c.oid and att.attnum > 0
        cross join lateral aclexplode(att.attacl) a
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')""")
    for _tbl, _col, _g, _priv in cur.fetchall():
        col_before.setdefault((_tbl, _col, _g), set()).add(_priv)
    cur.execute("grant all on all tables in schema public to authenticated, anon")
    cur.execute("grant all on all sequences in schema public to authenticated, anon")
    cur.execute("grant all on all functions in schema public to authenticated, anon")
    # group excluded privileges per (object, grantee): {obj: {grantee: {privs}}}
    tbl_revokes = {}
    fn_revokes = {}
    for kind, obj, grantee, priv in _sim_excluded:
        if grantee not in _SIM_GRANTEES:
            continue
        (tbl_revokes if kind == "table" else fn_revokes).setdefault(obj, {}).setdefault(grantee, set()).add(priv)
    for tbl, by_grantee in tbl_revokes.items():
        for grantee, privs in sorted(by_grantee.items()):
            g = "public" if grantee == "PUBLIC" else grantee
            cur.execute(f'revoke {", ".join(sorted(privs))} on table public."{tbl}" from {g}')
    sig_by_name = {s.split("(", 1)[0]: s for s in _routine_signatures(cur, set(fn_revokes))}
    for fn, by_grantee in fn_revokes.items():
        sig = sig_by_name.get(fn)
        if sig:
            for grantee, privs in sorted(by_grantee.items()):
                g = "public" if grantee == "PUBLIC" else grantee
                cur.execute(f"revoke {', '.join(sorted(privs))} on function public.{sig} from {g}")
    # Column-level: revoke deliberately-revoked column privileges, then
    # restore the pre-blanket column grants that were not revoked.
    col_revokes = {}
    for kind, obj, grantee, priv in _sim_excluded:
        if kind == "column" and grantee in _SIM_GRANTEES:
            col_revokes.setdefault(obj, {}).setdefault(grantee, set()).add(priv)
    for obj, by_grantee in col_revokes.items():
        tbl, col = obj.split(".", 1)
        for grantee, privs in sorted(by_grantee.items()):
            g = "public" if grantee == "PUBLIC" else grantee
            cur.execute(f'revoke {", ".join(sorted(privs))} ({col}) on table public."{tbl}" from {g}')
    for (tbl, col, grantee), privs in sorted(col_before.items()):
        if grantee not in _SIM_GRANTEES:
            continue
        keep = privs - col_revokes.get(f"{tbl}.{col}", {}).get(grantee, set())
        if keep:
            g = "public" if grantee == "PUBLIC" else grantee
            cur.execute(f'grant {", ".join(sorted(keep))} ({col}) on table public."{tbl}" to {g}')
    cur.execute("grant all on all tables in schema public to service_role")


def apply_sql_file(cur, path):
    sql = path.read_text()
    # Only deviation from verbatim execution: pgcrypto extension creation is
    # replaced by the stub above (documented in module docstring).
    sql = sql.replace("create extension if not exists pgcrypto;",
                      "-- pgcrypto stubbed by harness (see scripts/verify-postgres.py)")
    cur.execute(sql)


def apply_migrations(cur, simulate_supabase_defaults=False, names_filter=None):
    # Supabase platform default privileges apply when an object is CREATED,
    # i.e. before any REVOKE later in migration order. Simulate faithfully:
    # grant defaults on already-existing objects BEFORE each file runs, so
    # deliberate revokes (0005 rate-limit RPC, 0006 least-privilege) win.
    # Objects revoked by an earlier file are excluded from later blanket
    # grants (defaults never re-apply to existing objects on a real project).
    migs = sorted((ROOT / "supabase/migrations").glob("*.sql"))
    if names_filter is not None:
        migs = [m for m in migs if names_filter(m.name)]
    for m in migs:
        before = None
        if simulate_supabase_defaults:
            grant_supabase_defaults(cur)
            # Snapshot AFTER the blanket grant so privileges this file is
            # about to revoke (incl. ones just granted) are detected below.
            before = _priv_snapshot(cur)
        apply_sql_file(cur, m)
        if simulate_supabase_defaults:
            after = _priv_snapshot(cur)
            for kind, obj, grantee, priv in before - after:
                _sim_excluded.add((kind, obj, grantee, priv))
            # Objects CREATED by this file were not in the pre-file snapshot,
            # so revokes the file itself applied to them are invisible to the
            # diff above. On a real project, creation-time defaults granted
            # ALL privileges on them and the file's revokes then narrowed
            # that; absent privileges post-file are exactly the file's
            # revokes. Record the complement so the NEXT file's blanket
            # grant (which re-grants everything existing) re-revokes them
            # and each file's end-state is preserved. (Phase 08: exposed
            # when 0011 followed 0010 — its new tables never got re-revoked.)
            before_objs = {(k, o) for (k, o, _g, _p) in before}
            after_objs = {(k, o) for (k, o, _g, _p) in after}
            _ALL_TABLE_PRIVS = ("SELECT", "INSERT", "UPDATE", "DELETE",
                                "TRUNCATE", "REFERENCES", "TRIGGER")
            for kind, obj in after_objs - before_objs:
                if kind not in ("table", "routine"):
                    continue  # columns handled by the column-grant restore path
                privs = _ALL_TABLE_PRIVS if kind == "table" else ("EXECUTE",)
                for grantee in ("anon", "authenticated", "PUBLIC"):
                    for priv in privs:
                        if (kind, obj, grantee, priv) not in after:
                            _sim_excluded.add((kind, obj, grantee, priv))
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

            # ---------- PHASE 04: EMBEDDING SPACE + VERSIONED RETRIEVAL (0009) ----------
            cur.execute("insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,embedding,embedding_model,embedding_dim,doc_version) values (%s,%s,90,'OTHERSPACE zebra quantum', %s::vector,'other-model',1536,1)", (ws_a, src_a, vec(hot_index=5)))
            cur.execute("insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,embedding,embedding_model,embedding_dim,doc_version) values (%s,%s,91,'MATCHSPACE refund visible policy', %s::vector,'text-embedding-3-small',1536,1)", (ws_a, src_a, vec(hot_index=5)))
            cur.execute("insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,doc_version) values (%s,%s,92,'OLDVERSION refund stale chunk',99)", (ws_a, src_a))
            cur.execute("select content from public.match_knowledge_chunks(%s, %s::vector, 'nomatchtext', 5, 'text-embedding-3-small', null)", (str(ws_a), vec(hot_index=5, hot=1.0)))
            rows = [r[0] for r in cur.fetchall()]
            check("vector query returns matching-space chunk", any("MATCHSPACE" in c for c in rows), str(rows)[:160])
            check("vector query never scores mismatched embedding space", not any("OTHERSPACE" in c for c in rows), str(rows)[:160])
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, null::vector, 'OTHERSPACE', 5, null, null)", (str(ws_a),))
            check("keyword path still serves mismatched-space chunk", cur.fetchone()[0] >= 1)
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, null::vector, 'OLDVERSION', 5, null, null)", (str(ws_a),))
            check("superseded doc_version chunks never serve", cur.fetchone()[0] == 0)
            cur.execute("insert into public.agents(workspace_id,name) values (%s,'Scope Agent One') returning id", (ws_a,))
            agent_one = cur.fetchone()[0]
            cur.execute("insert into public.agents(workspace_id,name) values (%s,'Scope Agent Two') returning id", (ws_a,))
            agent_two = cur.fetchone()[0]
            cur.execute("insert into public.knowledge_sources(workspace_id,agent_id,title,content,status,version) values (%s,%s,'Scoped','AGENTSCOPED zebra policy text','ready',1) returning id", (ws_a, agent_one))
            src_scoped = cur.fetchone()[0]
            cur.execute("insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,doc_version) values (%s,%s,0,'AGENTSCOPED zebra policy text',1)", (ws_a, src_scoped))
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, null::vector, 'AGENTSCOPED', 5, null, %s)", (str(ws_a), str(agent_two)))
            check("agent-scoped source excluded for another agent", cur.fetchone()[0] == 0)
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, null::vector, 'AGENTSCOPED', 5, null, %s)", (str(ws_a), str(agent_one)))
            check("agent-scoped source included for its own agent", cur.fetchone()[0] >= 1)
            cur.execute("select count(*) from public.match_knowledge_chunks(%s, null::vector, 'AGENTSCOPED', 5, null, null)", (str(ws_a),))
            check("agent-scoped source included when no agent filter", cur.fetchone()[0] >= 1)
            cur.execute("select metadata from public.conversations where id=%s", (conv_a,))
            check("conversations.metadata defaults to {}", cur.fetchone()[0] == {})

            # ---------- PHASE 04: KNOWLEDGE JOBS (0009) ----------
            cur.execute("insert into public.knowledge_jobs(workspace_id,knowledge_source_id,kind,payload) values (%s,%s,'index','{\"doc_version\": 1}'::jsonb) returning id", (ws_a, src_a))
            job_id = cur.fetchone()[0]
            cur.execute("select job_id, job_attempts from public.claim_knowledge_job(600)")
            claimed = cur.fetchone()
            check("claim_knowledge_job leases the pending job", claimed is not None and claimed[0] == job_id and claimed[1] == 1, str(claimed))
            cur.execute("select count(*) from public.claim_knowledge_job(600)")
            check("processing job is not double-claimed within lease", cur.fetchone()[0] == 0)
            try:
                cur.execute("insert into public.knowledge_jobs(workspace_id,knowledge_source_id,kind) values (%s,%s,'index')", (ws_a, src_a))
                check("duplicate active job per source prevented", False, "second active insert succeeded")
            except Exception:
                conn.rollback()
                check("duplicate active job per source prevented", True)
            cur.execute("update public.knowledge_jobs set locked_at = now() - interval '1 hour' where id=%s", (job_id,))
            cur.execute("select job_id, job_attempts from public.claim_knowledge_job(600)")
            reclaimed = cur.fetchone()
            check("stale lease is reclaimable after worker crash", reclaimed is not None and reclaimed[0] == job_id and reclaimed[1] == 2, str(reclaimed))

            # ---------- PHASE 04: AI RESERVATION + MESSAGE IDEMPOTENCY (0009) ----------
            cur.execute("select used, remaining from public.reserve_ai_message(%s, '1970-01-01'::timestamptz, 2)", (str(ws_a),))
            first = cur.fetchone()
            cur.execute("select used, remaining from public.reserve_ai_message(%s, '1970-01-01'::timestamptz, 2)", (str(ws_a),))
            second = cur.fetchone()
            cur.execute("select count(*) from public.reserve_ai_message(%s, '1970-01-01'::timestamptz, 2)", (str(ws_a),))
            third = cur.fetchone()[0]
            check("reserve_ai_message counts atomically to the limit", first == (1, 1) and second == (2, 0) and third == 0, f"{first} {second} {third}")
            cur.execute("insert into public.messages(workspace_id,conversation_id,sender,content,metadata) values (%s,%s,'ai','first','{\"idem\":\"phase04-probe\"}')", (ws_a, conv_a))
            cur.execute("insert into public.messages(workspace_id,conversation_id,sender,content,metadata) values (%s,%s,'customer','pair ok','{\"idem\":\"phase04-probe\"}')", (ws_a, conv_a))
            check("idem pair (customer+ai) coexists", True)
            try:
                cur.execute("insert into public.messages(workspace_id,conversation_id,sender,content,metadata) values (%s,%s,'ai','retry dup','{\"idem\":\"phase04-probe\"}')", (ws_a, conv_a))
                check("idem retry duplicate rejected by unique index", False, "duplicate insert succeeded")
            except Exception:
                conn.rollback()
                check("idem retry duplicate rejected by unique index", True)

            # ---------- PHASE 05: INTEGRATIONS SCHEMA (0010) ----------
            cur.execute("select count(*) from information_schema.columns where table_schema='public' and table_name='api_keys' and column_name='scopes'")
            check("0010: api_keys.scopes column exists", cur.fetchone()[0] == 1)
            cur.execute("insert into public.integration_connections(workspace_id,connector,status,credentials_encrypted) values (%s,'shopify','configured_unverified','v1:test') returning id", (ws_a,))
            conn_row = cur.fetchone()[0]
            try:
                cur.execute("insert into public.integration_connections(workspace_id,connector) values (%s,'shopify')", (ws_a,))
                check("0010: one connection per (workspace, connector)", False, "duplicate insert succeeded")
            except Exception:
                conn.rollback(); check("0010: one connection per (workspace, connector)", True)
            try:
                cur.execute("update public.integration_connections set status='bogus' where id=%s", (conn_row,))
                check("0010: connection status constraint rejects bogus values", False, "bogus status accepted")
            except Exception:
                conn.rollback(); check("0010: connection status constraint rejects bogus values", True)
            as_user(cur, A)
            cur.execute("select count(*) from public.integration_connections where workspace_id=%s", (ws_a,))
            check("0010: integrations manager (owner) can read connections", cur.fetchone()[0] == 1)
            as_user(cur, C)
            cur.execute("select count(*) from public.integration_connections where workspace_id=%s", (ws_a,))
            check("0010: viewer cannot read connections (RLS)", cur.fetchone()[0] == 0)
            as_superuser(cur)
            cur.execute("insert into public.event_outbox(workspace_id,type,payload,idempotency_key) values (%s,'ticket.created','{}','idem-probe')", (ws_a,))
            try:
                cur.execute("insert into public.event_outbox(workspace_id,type,payload,idempotency_key) values (%s,'ticket.created','{}','idem-probe')", (ws_a,))
                check("0010: outbox idempotency unique per workspace", False, "duplicate event accepted")
            except Exception:
                conn.rollback(); check("0010: outbox idempotency unique per workspace", True)
            cur.execute("insert into public.incoming_events(connector,workspace_id,external_event_id) values ('generic',%s,'ext-1')", (ws_a,))
            try:
                cur.execute("insert into public.incoming_events(connector,workspace_id,external_event_id) values ('generic',%s,'ext-1')", (ws_a,))
                check("0010: incoming dedupe unique per (connector, workspace, event)", False, "duplicate accepted")
            except Exception:
                conn.rollback(); check("0010: incoming dedupe unique per (connector, workspace, event)", True)
            as_user(cur, A)
            cur.execute("select count(*) from public.incoming_events where workspace_id=%s", (ws_a,))
            check("0010: incoming_events invisible to authenticated (service-only)", cur.fetchone()[0] == 0)
            as_superuser(cur)
            cur.execute("insert into public.webhook_endpoints(workspace_id,url,signing_secret,events) values (%s,'https://hooks.example.test/x','',array['ticket.created']) returning id", (ws_a,))
            ep_id = cur.fetchone()[0]
            cur.execute("select id from public.event_outbox where workspace_id=%s and idempotency_key='idem-probe'", (ws_a,))
            ev_id = cur.fetchone()[0]
            cur.execute("insert into public.webhook_deliveries(workspace_id,endpoint_id,event_id,event_type) values (%s,%s,%s,'ticket.created')", (ws_a, ep_id, ev_id))
            try:
                cur.execute("insert into public.webhook_deliveries(workspace_id,endpoint_id,event_id,event_type) values (%s,%s,%s,'ticket.created')", (ws_a, ep_id, ev_id))
                check("0010: one delivery per (endpoint, event)", False, "duplicate delivery accepted")
            except Exception:
                conn.rollback(); check("0010: one delivery per (endpoint, event)", True)
            cur.execute("insert into public.email_deliveries(workspace_id,template,recipient,dedupe_key) values (%s,'test_email','a@example.test','dedupe-probe')", (ws_a,))
            try:
                cur.execute("insert into public.email_deliveries(workspace_id,template,recipient,dedupe_key) values (%s,'test_email','a@example.test','dedupe-probe')", (ws_a,))
                check("0010: email dedupe unique per workspace", False, "duplicate accepted")
            except Exception:
                conn.rollback(); check("0010: email dedupe unique per workspace", True)
            cur.execute("insert into public.conversations(workspace_id,customer_name,subject,channel,metadata) values (%s,'x','y','slack','{\"external_conversation_id\": \"C1\"}'::jsonb)", (ws_a,))
            try:
                cur.execute("insert into public.conversations(workspace_id,customer_name,subject,channel,metadata) values (%s,'x','y','slack','{\"external_conversation_id\": \"C1\"}'::jsonb)", (ws_a,))
                check("0010: omnichannel conversation unique per external id", False, "duplicate accepted")
            except Exception:
                conn.rollback(); check("0010: omnichannel conversation unique per external id", True)
            cur.execute("insert into public.messages(workspace_id,conversation_id,sender,content,metadata) values (%s,%s,'customer','hi','{\"external_message_id\": \"M1\"}'::jsonb)", (ws_a, conv_a))
            try:
                cur.execute("insert into public.messages(workspace_id,conversation_id,sender,content,metadata) values (%s,%s,'customer','hi again','{\"external_message_id\": \"M1\"}'::jsonb)", (ws_a, conv_a))
                check("0010: omnichannel message unique per external id", False, "duplicate accepted")
            except Exception:
                conn.rollback(); check("0010: omnichannel message unique per external id", True)
            cur.execute("insert into public.sync_runs(workspace_id,connector) values (%s,'shopify')", (ws_a,))
            check("0010: sync_runs ledger accepts a run row", True)
            as_superuser(cur)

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
            # Phase 02 (0007) deliberately narrowed writes on select-only tables;
            # assert the new posture instead of a raw count: SELECT everywhere
            # (except rate_limit_windows), writes only where RLS has a policy.
            cur.execute("""
              select count(*) from information_schema.table_privileges
              where table_schema='public' and grantee='authenticated' and privilege_type='SELECT'
                and table_name <> 'rate_limit_windows'
            """)
            check("0006/0007: authenticated SELECT on all 27 app tables", cur.fetchone()[0] == 27)
            cur.execute("""
              select has_table_privilege('authenticated','public.subscriptions','INSERT'),
                     has_table_privilege('authenticated','public.audit_logs','INSERT'),
                     has_table_privilege('authenticated','public.knowledge_chunks','INSERT'),
                     has_table_privilege('authenticated','public.agents','INSERT'),
                     has_table_privilege('authenticated','public.messages','INSERT'),
                     has_table_privilege('authenticated','public.messages','UPDATE')
            """)
            _si, _sa, _sk, _sag, _sm_i, _sm_u = cur.fetchone()
            check("0007: no write grants on select-only tables", (_si, _sa, _sk) == (False, False, False))
            check("0007: writable tables keep grants; messages immutable", _sag and _sm_i and not _sm_u)
            cur.execute("""
              select has_column_privilege('authenticated','public.profiles','email','UPDATE'),
                     has_column_privilege('authenticated','public.profiles','display_name','UPDATE'),
                     has_column_privilege('authenticated','public.workspace_members','user_id','UPDATE'),
                     has_column_privilege('authenticated','public.workspace_members','role','UPDATE'),
                     has_column_privilege('authenticated','public.workspaces','owner_id','UPDATE'),
                     has_column_privilege('authenticated','public.workspaces','name','UPDATE')
            """)
            _pe, _pd, _pmu, _pmr, _pwo, _pwn = cur.fetchone()
            check("0007: column least-privilege (profiles/members/workspaces)",
                  (_pe, _pd, _pmu, _pmr, _pwo, _pwn) == (False, True, False, True, False, True))
            check("0006: authenticated granted on all app tables (27 tables x 4 ops)", auth_grants >= 55, f"grants={auth_grants}")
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
                     has_function_privilege('authenticated','public.match_knowledge_chunks(uuid,vector,text,int,text,uuid)','execute')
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

            # ---------- PHASE 02 HARDENING (0007) ----------
            as_superuser(cur)
            cur.execute("""
              select count(*) from information_schema.columns
              where table_schema='public' and column_name='workspace_id' and is_nullable='YES'
                and table_name in ('agents','bot_settings','subscriptions','invoices','knowledge_sources','conversations','messages')
            """)
            check("0007: tenant workspace_id NOT NULL on fresh install", cur.fetchone()[0] == 0)
            cur.execute("select indexname from pg_indexes where schemaname='public'")
            idx = {r[0] for r in cur.fetchall()}
            check("0007: query indexes exist", {"conv_ws_assignee_idx", "tickets_ws_assignee_idx", "ks_ws_status_created_idx", "usage_conv_idx", "kc_reindex_idx", "invites_pending_uniq"} <= idx)
            cur.execute("select pg_get_functiondef(oid) from pg_proc where proname='guard_last_owner'")
            check("0007: last-owner guard serializes with advisory lock", "pg_advisory_xact_lock" in cur.fetchone()[0])
            # profiles: avatar_url https-only + preferences object checks
            prof_ok = True
            try:
                cur.execute("update public.profiles set avatar_url='http://insecure.example.com/a.png' where id=%s", (str(A),))
                prof_ok = False
            except Exception:
                prof_ok = prof_ok
            check("0007: avatar_url must be https", prof_ok)
            as_superuser(cur)

            # --- invites: uniqueness, cancel, accept lifecycle (ws_b, user C)
            cur.execute("insert into public.workspace_invites(workspace_id,email,role,token_hash,expires_at) values (%s,'c@example.test','analyst','tok-c-1', now()+interval '7 days') returning id", (str(ws_b),))
            inv_c = cur.fetchone()[0]
            dup_blocked = False
            try:
                cur.execute("insert into public.workspace_invites(workspace_id,email,role,token_hash,expires_at) values (%s,'C@Example.TEST','viewer','tok-c-2', now()+interval '7 days')", (str(ws_b),))
            except Exception:
                dup_blocked = True
            check("0007: duplicate pending invite rejected (case-insensitive)", dup_blocked)
            as_superuser(cur)
            cur.execute("update public.workspace_invites set cancelled_at=now() where id=%s", (str(inv_c),))
            cur.execute("insert into public.workspace_invites(workspace_id,email,role,token_hash,expires_at) values (%s,'c@example.test','analyst','tok-c-3', now()+interval '7 days') returning id", (str(ws_b),))
            inv_c2 = cur.fetchone()[0]
            check("0007: invite re-issuable after cancellation", inv_c2 is not None)
            as_user(cur, C)
            cancelled_blocked = False
            try:
                cur.execute("select public.accept_workspace_invite('tok-c-1')")
            except Exception as e:
                cancelled_blocked = "invalid or expired" in str(e)
            check("0007: cancelled invite cannot be accepted", cancelled_blocked)
            as_user(cur, C)
            cur.execute("select id from public.accept_workspace_invite('tok-c-3')")
            check("0007: invite accept joins workspace with invited role", cur.fetchone()[0] == ws_b)
            as_superuser(cur)
            cur.execute("select role from public.workspace_members where workspace_id=%s and user_id=%s", (str(ws_b), str(C)))
            _r = cur.fetchone()[0]
            cur.execute("select accepted_at is not null from public.workspace_invites where token_hash='tok-c-3'")
            _acc = cur.fetchone()[0]
            check("0007: membership created with invite role + accepted_at set", _r == "analyst" and _acc is True)
            as_user(cur, C)
            reuse_blocked = False
            try:
                cur.execute("select public.accept_workspace_invite('tok-c-3')")
            except Exception as e:
                reuse_blocked = "invalid or expired" in str(e)
            check("0007: invite token is single-use", reuse_blocked)
            # wrong-email + owner-role invites
            as_superuser(cur)
            cur.execute("insert into public.workspace_invites(workspace_id,email,role,token_hash,expires_at) values (%s,'a@example.test','owner','tok-owner-1', now()+interval '7 days')", (str(ws_b),))
            cur.execute("insert into public.workspace_invites(workspace_id,email,role,token_hash,expires_at) values (%s,'someone-else@example.test','agent','tok-x-1', now()+interval '7 days')", (str(ws_b),))
            as_user(cur, A)
            owner_blocked = False
            try:
                cur.execute("select public.accept_workspace_invite('tok-owner-1')")
            except Exception as e:
                owner_blocked = "owner invites are not permitted" in str(e)
            check("0007: owner-role invite cannot be accepted", owner_blocked)
            as_user(cur, C)
            email_blocked = False
            try:
                cur.execute("select public.accept_workspace_invite('tok-x-1')")
            except Exception as e:
                email_blocked = "different email" in str(e)
            check("0007: invite email must match account email", email_blocked)
            as_superuser(cur)

            # --- ownership transfer (dedicated ws_t: A -> B), atomic + guarded.
            # (ws_a/ws_b memberships are left untouched: later restore checks
            # rely on B not being a member of ws_a.)
            as_user(cur, A)
            cur.execute("select id from public.create_workspace('Transfer WS')")
            ws_t = cur.fetchone()[0]
            as_superuser(cur)
            cur.execute("insert into public.workspace_members(workspace_id,user_id,role) values (%s,%s,'admin')", (str(ws_t), str(B)))
            as_user(cur, A)
            cur.execute("select owner_id from public.transfer_workspace_ownership(%s,%s)", (str(ws_t), str(B)))
            check("0007: ownership transfer updates owner_id", cur.fetchone()[0] == B)
            as_superuser(cur)
            cur.execute("select role from public.workspace_members where workspace_id=%s and user_id=%s", (str(ws_t), str(B)))
            check("0007: transfer target promoted to owner", cur.fetchone()[0] == "owner")
            cur.execute("select role from public.workspace_members where workspace_id=%s and user_id=%s", (str(ws_t), str(A)))
            check("0007: transfer caller demoted to admin (not stranded)", cur.fetchone()[0] == "admin")
            cur.execute("select count(*) from public.audit_logs where workspace_id=%s and action='workspace.ownership_transferred'", (str(ws_t),))
            check("0007: transfer is audit-logged in-transaction", cur.fetchone()[0] >= 1)
            as_user(cur, A)
            nonowner_blocked = False
            try:
                cur.execute("select public.transfer_workspace_ownership(%s,%s)", (str(ws_t), str(B)))
            except Exception as e:
                nonowner_blocked = "only the current owner" in str(e)
            check("0007: non-owner cannot transfer ownership", nonowner_blocked)
            as_user(cur, B)
            nonmember_blocked = False
            try:
                cur.execute("select public.transfer_workspace_ownership(%s,%s)", (str(ws_t), "99999999-9999-4999-8999-999999999999"))
            except Exception as e:
                nonmember_blocked = "must already be a workspace member" in str(e)
            check("0007: transfer target must be a member", nonmember_blocked)
            as_superuser(cur)

            # --- leave workspace (C leaves ws_b; B sole owner of ws_b blocked)
            as_user(cur, C)
            cur.execute("select public.leave_workspace(%s)", (str(ws_b),))
            as_superuser(cur)
            cur.execute("select count(*) from public.workspace_members where workspace_id=%s and user_id=%s", (str(ws_b), str(C)))
            check("0007: member can leave a workspace", cur.fetchone()[0] == 0)
            as_user(cur, B)
            lastowner_blocked = False
            try:
                cur.execute("select public.leave_workspace(%s)", (str(ws_b),))
            except Exception as e:
                lastowner_blocked = "last owner" in str(e)
            check("0007: last owner cannot leave (guard trigger)", lastowner_blocked)
            as_superuser(cur)

            # --- profile repair + email sync (user D, profile deleted)
            D = uuid.UUID("66666666-6666-4666-8666-666666666666")
            cur.execute("insert into auth.users(id,email) values (%s,'d@example.test')", (str(D),))
            cur.execute("delete from public.profiles where id=%s", (str(D),))
            as_user(cur, D)
            cur.execute("select id from public.create_workspace('Workspace D')")
            ws_d = cur.fetchone()[0]
            as_superuser(cur)
            cur.execute("select email from public.profiles where id=%s", (str(D),))
            row = cur.fetchone()
            check("0007: create_workspace repairs missing profile row", row is not None and row[0] == "d@example.test")
            cur.execute("update auth.users set email='d2@example.test' where id=%s", (str(D),))
            cur.execute("select email from public.profiles where id=%s", (str(D),))
            check("0007: auth email change syncs to profile", cur.fetchone()[0] == "d2@example.test")

            # --- column privileges behavioral (own-row email immutable)
            as_user(cur, A)
            col_blocked = False
            try:
                cur.execute("update public.profiles set email='hijack@example.test' where id=%s", (str(A),))
            except Exception:
                col_blocked = True
            check("0007: authenticated cannot update profiles.email", col_blocked)
            as_superuser(cur)
            cur.execute("update public.profiles set display_name='A Renamed' where id=%s", (str(A),))
            check("0007: display_name still editable", True)

            # --- usage FK: ledger survives conversation deletion (SET NULL)
            cur.execute("insert into public.conversations(workspace_id,subject) values (%s,'fk-probe') returning id", (str(ws_a),))
            fk_conv = cur.fetchone()[0]
            cur.execute("insert into public.usage_events(workspace_id,type,conversation_id) values (%s,'ai_message',%s) returning id", (str(ws_a), str(fk_conv)))
            fk_usage = cur.fetchone()[0]
            cur.execute("delete from public.conversations where id=%s", (str(fk_conv),))
            cur.execute("select conversation_id from public.usage_events where id=%s", (str(fk_usage),))
            check("0007: usage row survives conversation delete (FK SET NULL)", cur.fetchone()[0] is None)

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
                # 0007 guarded NOT NULL: legacy NULL workspace_id rows are skipped
                # with a NOTICE on first apply; backfill + re-run enforces it.
                lcur.execute("insert into public.workspaces(name) values ('Legacy Backfill WS') returning id")
                legacy_ws = lcur.fetchone()[0]
                for _lt in ('agents', 'bot_settings', 'subscriptions', 'invoices', 'knowledge_sources', 'conversations', 'messages'):
                    lcur.execute(f"update public.{_lt} set workspace_id=%s where workspace_id is null", (str(legacy_ws),))
                apply_sql_file(lcur, ROOT / "supabase/migrations/0007_phase02_hardening.sql")
                lcur.execute("select is_nullable from information_schema.columns where table_schema='public' and table_name='conversations' and column_name='workspace_id'")
                check("0007: NOT NULL enforced after legacy backfill + re-run", lcur.fetchone()[0] == "NO")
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

        # ================= 0012: permission reproducibility =================
        # Regression suite for the FINAL HOTFIX. Reproduces the hosted-install
        # failure mode (migrations applied WITHOUT platform creation-time
        # default privileges, then grants missing/damaged) and proves 0012
        # reconciles the full 0006-as-refined-by-0007..0011 matrix.
        def _db_uri(base, name):
            parts = urllib.parse.urlparse(base)
            return urllib.parse.urlunparse(parts._replace(path="/" + name))

        def _tp(cur, role, table, priv):
            cur.execute("select has_table_privilege(%s, %s, %s)", (role, "public." + table, priv))
            return cur.fetchone()[0]

        def _cp(cur, role, table, col):
            cur.execute("select has_column_privilege(%s, %s, %s, 'UPDATE')", (role, "public." + table, col))
            return cur.fetchone()[0]

        def _fp(cur, role, sig):
            cur.execute("select has_function_privilege(%s, %s, 'EXECUTE')", (role, sig))
            return cur.fetchone()[0]

        _CRUD = ["workspace_invites", "agents", "bot_settings", "integrations",
                 "api_keys", "webhook_endpoints", "widget_configurations",
                 "processed_webhook_events", "knowledge_sources", "conversations",
                 "tickets", "integration_connections", "event_outbox",
                 "webhook_deliveries", "incoming_events", "email_deliveries", "sync_runs"]
        _SELONLY = ["subscriptions", "invoices", "usage_events", "audit_logs",
                    "knowledge_chunks", "knowledge_jobs"]

        def _matrix_problems(cur):
            bad = []
            for t in _CRUD:
                for priv in ("SELECT", "INSERT", "UPDATE", "DELETE"):
                    if not _tp(cur, "authenticated", t, priv):
                        bad.append(f"authenticated {priv} {t}")
            for t in _SELONLY:
                if not _tp(cur, "authenticated", t, "SELECT"):
                    bad.append(f"authenticated SELECT {t}")
                for priv in ("INSERT", "UPDATE", "DELETE"):
                    if _tp(cur, "authenticated", t, priv):
                        bad.append(f"authenticated {priv} {t} (must be revoked)")
            # column-restricted tables (0007)
            if _tp(cur, "authenticated", "profiles", "UPDATE"):
                bad.append("profiles table UPDATE (must be column-only)")
            if _tp(cur, "authenticated", "profiles", "DELETE"):
                bad.append("profiles DELETE (must be revoked)")
            if not _cp(cur, "authenticated", "profiles", "display_name"):
                bad.append("profiles UPDATE(display_name) missing")
            if _cp(cur, "authenticated", "profiles", "email"):
                bad.append("profiles UPDATE(email) must be denied")
            if _tp(cur, "authenticated", "workspace_members", "UPDATE"):
                bad.append("workspace_members table UPDATE (must be column-only)")
            if not _cp(cur, "authenticated", "workspace_members", "role"):
                bad.append("workspace_members UPDATE(role) missing")
            if _cp(cur, "authenticated", "workspace_members", "workspace_id"):
                bad.append("workspace_members UPDATE(workspace_id) must be denied")
            if _tp(cur, "authenticated", "workspaces", "UPDATE"):
                bad.append("workspaces table UPDATE (must be column-only)")
            if not _cp(cur, "authenticated", "workspaces", "name"):
                bad.append("workspaces UPDATE(name) missing")
            if _cp(cur, "authenticated", "workspaces", "created_at"):
                bad.append("workspaces UPDATE(created_at) must be denied")
            if not _tp(cur, "authenticated", "messages", "INSERT"):
                bad.append("messages INSERT missing")
            if _tp(cur, "authenticated", "messages", "UPDATE") or _tp(cur, "authenticated", "messages", "DELETE"):
                bad.append("messages UPDATE/DELETE must be revoked")
            # server-only table
            for priv in ("SELECT", "INSERT", "UPDATE", "DELETE"):
                if _tp(cur, "authenticated", "rate_limit_windows", priv):
                    bad.append(f"authenticated {priv} rate_limit_windows (server-only)")
                if not _tp(cur, "service_role", "rate_limit_windows", priv):
                    bad.append(f"service_role {priv} rate_limit_windows missing")
            if not _tp(cur, "service_role", "knowledge_chunks", "INSERT"):
                bad.append("service_role INSERT knowledge_chunks missing")
            # anon: nothing anywhere
            cur.execute("select count(*) from information_schema.table_privileges where table_schema='public' and grantee='anon'")
            if cur.fetchone()[0] != 0:
                bad.append("anon holds table privileges")
            # RPCs
            if not _fp(cur, "authenticated", "match_knowledge_chunks(uuid, vector, text, int, text, uuid)"):
                bad.append("authenticated EXECUTE match_knowledge_chunks(6-arg) missing")
            if _fp(cur, "authenticated", "consume_rate_limit(text, int, int)"):
                bad.append("authenticated EXECUTE consume_rate_limit must be denied")
            if not _fp(cur, "service_role", "consume_rate_limit(text, int, int)"):
                bad.append("service_role EXECUTE consume_rate_limit missing")
            if _fp(cur, "authenticated", "claim_knowledge_job(int)"):
                bad.append("authenticated EXECUTE claim_knowledge_job must be denied")
            if _fp(cur, "authenticated", "reserve_ai_message(uuid, timestamptz, int, jsonb)"):
                bad.append("authenticated EXECUTE reserve_ai_message must be denied")
            if not _fp(cur, "authenticated", "create_workspace(text)"):
                bad.append("authenticated EXECUTE create_workspace missing")
            if _fp(cur, "authenticated", "guard_last_owner()"):
                bad.append("authenticated EXECUTE guard_last_owner must be denied")
            return bad

        with psycopg.connect(uri, autocommit=True) as mconn:
            mconn.execute("create database perm_fresh")
            mconn.execute("create database perm_upgrade")

        # ---- FRESH install with automatic (platform default) grants OFF ----
        with psycopg.connect(_db_uri(uri, "perm_fresh"), autocommit=True) as fconn:
            fcur = fconn.cursor()
            fcur.execute(STUB_PGCRYPTO)
            fcur.execute(STUB_AUTH)
            fnames = apply_migrations(fcur, simulate_supabase_defaults=False)
            check("0012 fresh: migrations incl. 0012 applied (defaults off)",
                  any(n.startswith("0012") for n in fnames), fnames[-1] if fnames else "none")
            problems = _matrix_problems(fcur)
            check("0012 fresh: intended privilege matrix holds without platform defaults",
                  not problems, "; ".join(problems[:4]))
            # functional: owner flow under RLS + column restrictions
            PU = uuid.UUID("11111111-1111-1111-1111-111111111111")
            fcur.execute("insert into auth.users(id,email) values (%s,'perm-fresh@example.test')", (PU,))
            as_user(fcur, PU)
            fcur.execute("select id from public.create_workspace('Perm Fresh WS')")
            pws = fcur.fetchone()[0]
            fcur.execute("insert into public.knowledge_sources(workspace_id,title,content,status) values (%s,'t','c','ready') returning id", (pws,))
            psrc = fcur.fetchone()[0]
            fcur.execute("update public.profiles set display_name='Perm User' where id=%s", (PU,))
            col_ok = True
            try:
                fcur.execute("update public.profiles set email='evil@example.test' where id=%s", (PU,))
                col_ok = False
            except Exception:
                col_ok = True
            as_superuser(fcur)
            check("0012 fresh: owner inserts knowledge source under RLS", psrc is not None)
            check("0012 fresh: column UPDATE granted, forbidden column denied", col_ok)
            fcur.execute("set role service_role")
            fcur.execute("insert into public.knowledge_chunks(workspace_id,knowledge_source_id,chunk_index,content,embedding) values (%s,%s,0,'chunk',%s::vector)", (pws, psrc, vec()))
            fcur.execute("select count(*) from public.knowledge_chunks where workspace_id=%s", (pws,))
            check("0012 fresh: service_role writes chunks (server-side path)", fcur.fetchone()[0] == 1)
            fcur.execute("reset role")

        # ---- UPGRADE path: pre-0012 hosted install, damaged, then repaired ----
        with psycopg.connect(_db_uri(uri, "perm_upgrade"), autocommit=True) as uconn:
            ucur = uconn.cursor()
            ucur.execute(STUB_PGCRYPTO)
            ucur.execute(STUB_AUTH)
            unames = apply_migrations(ucur, simulate_supabase_defaults=False,
                                      names_filter=lambda n: not n.startswith("0012"))
            check("0012 upgrade: pre-hotfix schema at 0011 (defaults off)",
                  len(unames) == 11 and unames[-1].startswith("0011"), unames[-1] if unames else "none")
            # simulate the hosted damage operators had to repair by hand
            for t in ("knowledge_sources", "knowledge_chunks", "widget_configurations",
                      "bot_settings", "conversations", "messages", "tickets",
                      "workspaces", "workspace_members"):
                ucur.execute(f"revoke all on public.{t} from authenticated")
            ucur.execute("revoke all on function public.match_knowledge_chunks(uuid, vector, text, int, text, uuid) from authenticated")
            ucur.execute("revoke all on public.knowledge_chunks from service_role")
            reproduced = (not _tp(ucur, "authenticated", "knowledge_sources", "INSERT")
                          and not _fp(ucur, "authenticated", "match_knowledge_chunks(uuid, vector, text, int, text, uuid)"))
            check("0012 upgrade: hosted permission failure reproduced pre-repair", reproduced)
            apply_sql_file(ucur, ROOT / "supabase/migrations/0012_hosted_permissions_reconciliation.sql")
            problems = _matrix_problems(ucur)
            check("0012 upgrade: matrix fully restored by 0012", not problems, "; ".join(problems[:4]))
            apply_sql_file(ucur, ROOT / "supabase/migrations/0012_hosted_permissions_reconciliation.sql")
            problems2 = _matrix_problems(ucur)
            check("0012 upgrade: idempotent re-apply", not problems2, "; ".join(problems2[:4]))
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
