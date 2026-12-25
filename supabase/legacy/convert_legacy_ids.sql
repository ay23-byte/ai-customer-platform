-- Legacy upgrade step 0 (run BEFORE 0001–0004 on a prototype database).
--
-- The prototype schema used bigint/serial primary keys; the current schema
-- uses uuid PKs. This script converts the legacy tables in place:
--   agents, knowledge_sources, conversations, messages,
--   bot_settings, subscriptions, invoices
-- preserving every row and remapping legacy FK columns
-- (messages.conversation_id -> conversations.id,
--  conversations.assigned_to  -> agents.id, then cleared — see below).
--
-- Safety: take a verified backup first (docs/DEPLOYMENT_GUIDE.md).
-- Fresh databases (no legacy tables) are unaffected: every block no-ops.
-- Idempotent: tables already on uuid are skipped.
--
-- NOTE on conversations.assigned_to: in the prototype it pointed at rows of
-- the legacy `agents` table (which conflated human staff with AI agents).
-- In the current schema assigned_to points at workspace members (profiles).
-- Converted values would be meaningless, so after remapping we NULL the
-- column; reassign conversations to members after upgrade.

do $$
declare
  ch record;
  crow record;
  parents text[] := array['agents','knowledge_sources','conversations','messages','bot_settings','subscriptions','invoices'];
  t text;
  idtype text;
  any_converted boolean := false;
begin
  -- 1. add __new_id to every legacy table still on a non-uuid PK
  foreach t in array parents loop
    if to_regclass(format('public.%s', t)) is null then
      continue;
    end if;
    select data_type into idtype from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'id';
    if idtype is distinct from 'uuid' then
      any_converted := true;
      execute format('alter table public.%I add column if not exists __new_id uuid default gen_random_uuid() not null', t);
    end if;
  end loop;

  -- 2. remap legacy FK columns into __new_<col> uuid columns
  for ch in
    select * from (values
      ('messages', 'conversation_id', 'conversations'),
      ('conversations', 'assigned_to', 'agents')
    ) as v(child_table, fk_column, parent_table)
  loop
    if to_regclass(format('public.%s', ch.child_table)) is null then
      continue;
    end if;
    if not exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = ch.child_table
                     and column_name = ch.fk_column) then
      continue;
    end if;
    select data_type into idtype from information_schema.columns
      where table_schema = 'public' and table_name = ch.child_table and column_name = ch.fk_column;
    if idtype is distinct from 'uuid' then
      execute format('alter table public.%I add column if not exists __new_%s uuid', ch.child_table, ch.fk_column);
      execute format(
        'update public.%1$I c set __new_%2$s = p.__new_id from public.%3$I p where p.id = c.%2$s',
        ch.child_table, ch.fk_column, ch.parent_table);
    end if;
  end loop;

  -- 3. drop FK constraints that reference any converting parent table,
  --    then drop the parents' PK constraints
  foreach t in array parents loop
    if to_regclass(format('public.%s', t)) is null then
      continue;
    end if;
    select data_type into idtype from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'id';
    if idtype is distinct from 'uuid' then
      for crow in
        select pc.conname, rel.relname as child_table
        from pg_constraint pc
        join pg_class rel on rel.oid = pc.conrelid
        where pc.contype = 'f' and pc.confrelid = to_regclass(format('public.%s', t))
      loop
        execute format('alter table public.%I drop constraint if exists %I', crow.child_table, crow.conname);
      end loop;
      for crow in
        select pc.conname
        from pg_constraint pc
        where pc.contype = 'p' and pc.conrelid = to_regclass(format('public.%s', t))
      loop
        execute format('alter table public.%I drop constraint if exists %I', t, crow.conname);
      end loop;
    end if;
  end loop;

  -- 4. swap PK columns (drop serial default + old id, promote __new_id)
  foreach t in array parents loop
    if to_regclass(format('public.%s', t)) is null then
      continue;
    end if;
    select data_type into idtype from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'id';
    if idtype is distinct from 'uuid' then
      execute format('alter table public.%I alter column id drop default', t);
      execute format('alter table public.%I drop column id', t);
      execute format('alter table public.%I rename column __new_id to id', t);
      execute format('alter table public.%I alter column id set default gen_random_uuid()', t);
      execute format('alter table public.%I add primary key (id)', t);
    end if;
  end loop;

  -- 5. swap remapped FK columns
  for ch in
    select * from (values
      ('messages', 'conversation_id', 'conversations'),
      ('conversations', 'assigned_to', 'agents')
    ) as v(child_table, fk_column, parent_table)
  loop
    if to_regclass(format('public.%s', ch.child_table)) is null then
      continue;
    end if;
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = ch.child_table
                 and column_name = '__new_' || ch.fk_column) then
      execute format('alter table public.%I drop column %s', ch.child_table, ch.fk_column);
      execute format('alter table public.%I rename column __new_%s to %s', ch.child_table, ch.fk_column, ch.fk_column);
    end if;
  end loop;

  -- 6. restore the one structural FK the new schema relies on
  if to_regclass('public.messages') is not null
     and to_regclass('public.conversations') is not null
     and not exists (
       select 1 from pg_constraint
       where conrelid = to_regclass('public.messages')
         and confrelid = to_regclass('public.conversations')) then
    alter table public.messages
      add constraint messages_conversation_id_fkey
      foreign key (conversation_id) references public.conversations(id) on delete cascade;
  end if;

  -- 7. legacy assigned_to pointed at agent rows, not members: clear it
  --    (only when an actual conversion happened — never on a fresh schema)
  if any_converted and to_regclass('public.conversations') is not null
     and exists (select 1 from information_schema.columns
                 where table_schema='public' and table_name='conversations' and column_name='assigned_to') then
    update public.conversations set assigned_to = null where assigned_to is not null;
  end if;
end $$;
