-- ResolveAI interactive demo seed (Phase 08.12).
--
-- Creates a clearly-labelled FICTIONAL business workspace ("[DEMO] Nimbus
-- Outfitters") with a demo agent, knowledge documents, an escalated
-- conversation, a ticket, widget configuration and usage events, so a
-- buyer can explore the full product journey without any real data.
--
-- SAFETY / PREREQUISITES (read before running):
--   1. Run against a DISPOSABLE database (your own Supabase project or a
--      local stack) — never production customer data.
--   2. First create the demo auth user in the Supabase dashboard:
--        Authentication → Users → Add user
--        email:    demo.owner@resolveai.demo
--        password: <choose one, store it only in your password manager>
--        ☑ Auto-confirm user
--      The fixed user UUID below must match. (SQL-editor shortcut after
--      creating the user: update the id in auth.users is NOT supported —
--      instead delete + recreate with the SQL in docs/DEMO.md, or simply
--      run this seed and let the guard message tell you the created UUID.)
--   3. Apply migrations 0001–0010 first (supabase/migrations/).
--   4. This file is IDEMPOTENT: fixed UUIDs + ON CONFLICT DO NOTHING.
--   5. Reset with supabase/demo/reset-demo.sql (deletes the whole demo
--      workspace by cascade; the auth user remains for dashboard removal).
--
-- Demo AI behaviour: knowledge chunks carry a deterministic placeholder
-- embedding. Keyword/hybrid retrieval and escalation work as shipped;
-- answer *quality* with a real provider requires re-indexing the demo
-- documents once (Knowledge → Reindex) with a real embedding key set.
-- Anything the demo assistant cannot answer from these documents
-- escalates, exactly like production.

begin;

do $$
begin
  if not exists (select 1 from auth.users where id = 'de000001-0000-4000-8000-000000000001') then
    raise exception 'Demo owner auth user de000001-0000-4000-8000-000000000001 not found. Create it first (Authentication → Users → Add user, email demo.owner@resolveai.demo) — see header of this file.';
  end if;
end $$;

-- Workspace (fictional business; name is explicitly labelled [DEMO])
insert into public.workspaces (id, name)
values ('de000010-0000-4000-8000-000000000010', '[DEMO] Nimbus Outfitters')
on conflict (id) do nothing;

insert into public.workspace_members (workspace_id, user_id, role)
values ('de000010-0000-4000-8000-000000000010', 'de000001-0000-4000-8000-000000000001', 'owner')
on conflict (workspace_id, user_id) do nothing;

insert into public.subscriptions (id, workspace_id, provider, plan_name, status, monthly_fee, included_messages)
values ('de000015-0000-4000-8000-000000000015', 'de000010-0000-4000-8000-000000000010', 'stripe', 'trial', 'trialing', 0, 100)
on conflict (id) do nothing;

-- Demo agent
insert into public.agents (id, workspace_id, name, job_title, status, tone, welcome_message, system_instructions, escalation_threshold, language)
values (
  'de000020-0000-4000-8000-000000000020',
  'de000010-0000-4000-8000-000000000010',
  'Nimbus Assistant [DEMO]',
  'Support Assistant (fictional demo)',
  'online',
  'Friendly',
  'Hi! I am the [DEMO] Nimbus assistant. Ask me about returns or shipping.',
  'You are a demo support assistant for the fictional Nimbus Outfitters store. Answer only from the provided knowledge; escalate anything else.',
  35,
  'en'
)
on conflict (id) do nothing;

-- Knowledge: returns policy (chunk 0 includes the canonical fact)
insert into public.knowledge_sources (id, workspace_id, agent_id, title, type, category, content, status, is_active)
values (
  'de000030-0000-4000-8000-000000000030',
  'de000010-0000-4000-8000-000000000010',
  'de000020-0000-4000-8000-000000000020',
  '[DEMO] Returns & exchanges policy',
  'document',
  'Policies',
  'Unused items can be returned within 30 days of purchase with a receipt for a full refund to the original payment method. Sale items can be exchanged within 30 days.',
  'ready',
  true
)
on conflict (id) do nothing;

insert into public.knowledge_sources (id, workspace_id, agent_id, title, type, category, content, status, is_active)
values (
  'de000031-0000-4000-8000-000000000031',
  'de000010-0000-4000-8000-000000000010',
  'de000020-0000-4000-8000-000000000020',
  '[DEMO] Shipping information',
  'document',
  'Policies',
  'Orders ship within 2 business days. Standard delivery is free over $50 and takes 3-5 business days. Support hours are 9am-5pm Monday to Friday.',
  'ready',
  true
)
on conflict (id) do nothing;

-- Chunks with a deterministic placeholder embedding (see header note).
insert into public.knowledge_chunks (id, workspace_id, knowledge_source_id, chunk_index, content, embedding)
values
  ('de000040-0000-4000-8000-000000000040', 'de000010-0000-4000-8000-000000000010', 'de000030-0000-4000-8000-000000000030', 0,
   'Unused items can be returned within 30 days of purchase with a receipt for a full refund to the original payment method.',
   (select ('[' || string_agg('0.002', ',' order by g) || ']')::vector from generate_series(1, 1536) g)),
  ('de000041-0000-4000-8000-000000000041', 'de000010-0000-4000-8000-000000000010', 'de000030-0000-4000-8000-000000000030', 1,
   'Sale items can be exchanged within 30 days; contact support to start an exchange.',
   (select ('[' || string_agg('0.002', ',' order by g) || ']')::vector from generate_series(1, 1536) g)),
  ('de000042-0000-4000-8000-000000000042', 'de000010-0000-4000-8000-000000000010', 'de000031-0000-4000-8000-000000000031', 0,
   'Orders ship within 2 business days. Standard delivery is free over $50 and takes 3-5 business days. Support hours are 9am-5pm Monday to Friday.',
   (select ('[' || string_agg('0.002', ',' order by g) || ']')::vector from generate_series(1, 1536) g))
on conflict (id) do nothing;

-- Widget configuration (public demo key; embed only on pages you control)
insert into public.widget_configurations (id, workspace_id, agent_id, public_key, bot_name, welcome_message, primary_color, theme, suggested_questions, allowed_domains, show_sources, enabled)
values (
  'de000050-0000-4000-8000-000000000050',
  'de000010-0000-4000-8000-000000000010',
  'de000020-0000-4000-8000-000000000020',
  'rw_pub_demo_nimbus',
  'Nimbus Assistant [DEMO]',
  'Hi! Ask me about returns or shipping. [DEMO]',
  '#7c3aed',
  'auto',
  '["What is your refund policy?", "How long does shipping take?"]'::jsonb,
  '{}',
  true,
  true
)
on conflict (id) do nothing;

-- Sample conversation: unsupported question -> escalation -> human reply
insert into public.conversations (id, workspace_id, agent_id, customer_name, customer_email, channel, subject, status, priority)
values (
  'de000060-0000-4000-8000-000000000060',
  'de000010-0000-4000-8000-000000000010',
  'de000020-0000-4000-8000-000000000020',
  'Demo Visitor',
  'demo.visitor@resolveai.demo',
  'Chat widget',
  '[DEMO] Can my shoes levitate?',
  'open',
  'normal'
)
on conflict (id) do nothing;

insert into public.messages (id, workspace_id, conversation_id, sender, content)
values
  ('de000070-0000-4000-8000-000000000070', 'de000010-0000-4000-8000-000000000010', 'de000060-0000-4000-8000-000000000060', 'customer',
   '[DEMO] Do your hiking boots levitate? I need them for a very steep trail.'),
  ('de000071-0000-4000-8000-000000000071', 'de000010-0000-4000-8000-000000000010', 'de000060-0000-4000-8000-000000000060', 'ai',
   '[DEMO] I could not find that in our policies, so I have passed this to a human specialist who will reply here shortly.'),
  ('de000072-0000-4000-8000-000000000072', 'de000010-0000-4000-8000-000000000010', 'de000060-0000-4000-8000-000000000060', 'agent',
   '[DEMO] Thanks for asking — our boots are excellent for steep trails but they do not levitate. A specialist will follow up by email.')
on conflict (id) do nothing;

insert into public.tickets (id, workspace_id, conversation_id, agent_id, title, description, status, priority, assigned_to)
values (
  'de000080-0000-4000-8000-000000000080',
  'de000010-0000-4000-8000-000000000010',
  'de000060-0000-4000-8000-000000000060',
  'de000020-0000-4000-8000-000000000020',
  '[DEMO] Unsupported question escalated from widget',
  'Demo Visitor asked whether hiking boots levitate. AI escalated (no grounded source); human replied in-thread.',
  'in_progress',
  'normal',
  'de000001-0000-4000-8000-000000000001'
)
on conflict (id) do nothing;

insert into public.usage_events (id, workspace_id, type, quantity, agent_id, conversation_id, estimated_cost_usd)
values
  ('de000090-0000-4000-8000-000000000090', 'de000010-0000-4000-8000-000000000010', 'ai_message', 1, 'de000020-0000-4000-8000-000000000020', 'de000060-0000-4000-8000-000000000060', 0),
  ('de000091-0000-4000-8000-000000000091', 'de000010-0000-4000-8000-000000000010', 'escalation', 1, 'de000020-0000-4000-8000-000000000020', 'de000060-0000-4000-8000-000000000060', 0)
on conflict (id) do nothing;

commit;

select 'demo seed applied: workspace de000010-0000-4000-8000-000000000010' as result;
