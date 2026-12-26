-- 0008_tickets_pending_widget_options.sql
-- TASK 03.6/03.10: two additive, non-destructive schema extensions.
--
-- 1. tickets gain the 'pending' status (waiting on customer/third party),
--    inserted in lifecycle order: open -> pending -> in_progress ->
--    resolved -> closed. Existing rows/values are untouched; the CHECK
--    constraint is replaced with the expanded set (the canonical ticket
--    lifecycle used by UI badges/filters from Phase 03 onward).
--
-- 2. widget_configurations gain operator-controlled presentation options
--    the embeddable widget (public/widget.js) now honors:
--      launcher_position: 'bottom-right' (default) | 'bottom-left'
--      enabled:           visibility kill-switch (default true). When
--                         false, /api/widget reports it and the embed
--                         script renders nothing.

alter table public.tickets drop constraint if exists tickets_status_check;
alter table public.tickets add constraint tickets_status_check
  check (status in ('open','pending','in_progress','resolved','closed'));

alter table public.widget_configurations
  add column if not exists launcher_position text not null default 'bottom-right'
    check (launcher_position in ('bottom-right','bottom-left'));
alter table public.widget_configurations
  add column if not exists enabled boolean not null default true;

-- Restate (idempotent) the messages grants 0006 already made: staff clients
-- INSERT agent replies and SELECT history (UPDATE/DELETE stay revoked per
-- 0005/0007 — messages are immutable). On a real project this grant already
-- exists and is a no-op; it is restated because later migrations in the
-- chain must not silently depend on grant state from files they supersede.
grant select, insert on public.messages to authenticated;
