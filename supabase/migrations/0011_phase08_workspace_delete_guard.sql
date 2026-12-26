-- Phase 08 (P08-D1): whole-workspace deletion vs the last-owner guard.
--
-- Defect found by the Phase 08 demo-reset rehearsal: api/workspaces.js
-- deletes a workspace with a plain DELETE (after exact-name confirmation),
-- but the ON DELETE CASCADE into workspace_members fires
-- guard_last_owner(), which refuses to remove the final owner — so real
-- PostgreSQL rejected every workspace deletion (the fake-DB suites could
-- not see this). A workspace that is itself being deleted cannot be
-- "stranded", so the guard now stands down when the parent row is gone.
-- The guard still protects demotion/removal of the last owner while the
-- workspace exists. Based on the 0007 definition (advisory-lock
-- serialization preserved verbatim); only the parent-gone exemption is new.
create or replace function public.guard_last_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_owners int;
begin
  if tg_op = 'DELETE' and not exists (
    select 1 from public.workspaces w where w.id = old.workspace_id
  ) then
    return old;  -- parent workspace is being deleted; cascade is safe
  end if;
  -- Serialize owner-count checks per workspace: without this, two concurrent
  -- demotions could both observe count=2 and strand the workspace ownerless.
  perform pg_advisory_xact_lock(hashtextextended(coalesce(old.workspace_id, new.workspace_id)::text, 0));
  select count(*) into v_owners from public.workspace_members
  where workspace_id = coalesce(old.workspace_id, new.workspace_id) and role = 'owner';
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') and v_owners <= 1 then
    raise exception 'cannot remove or demote the last owner of a workspace';
  end if;
  return coalesce(new, old);
end;
$$;
