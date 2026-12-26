-- ResolveAI demo reset (Phase 08.12).
--
-- Deletes the entire fictional demo workspace and everything under it
-- (agents, knowledge, conversations, messages, tickets, widget config,
-- usage) via ON DELETE CASCADE. No other workspace is touched: the WHERE
-- clause pins the fixed demo workspace UUID.
--
-- The demo AUTH USER (demo.owner@resolveai.demo) is intentionally NOT
-- deleted here — remove it in Supabase dashboard → Authentication → Users
-- if you want it gone. Re-running seed-demo.sql afterwards recreates the
-- demo cleanly (idempotent).
--
-- Run only against the disposable database where you seeded the demo.

begin;

select count(*) as demo_workspaces_before from public.workspaces
 where id = 'de000010-0000-4000-8000-000000000010';

-- The last-owner guard (trg_members_guard_delete) correctly refuses to
-- demote/remove a workspace's final owner through normal paths — which
-- includes the cascade from deleting the workspace itself. This reset is
-- an explicit operator action on a disposable demo database, so the
-- guard is suspended for this transaction only and restored immediately.
alter table public.workspace_members disable trigger trg_members_guard_delete;

delete from public.workspaces
 where id = 'de000010-0000-4000-8000-000000000010';

alter table public.workspace_members enable trigger trg_members_guard_delete;

select count(*) as demo_workspaces_after from public.workspaces
 where id = 'de000010-0000-4000-8000-000000000010';

commit;
