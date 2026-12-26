# ResolveAI Interactive Demo (Phase 08.12)

Two complementary, honestly-labelled demonstrations. Neither touches real
customer data; neither requires paid services.

## A. Marketing-site interactive demo (no setup)

`marketing/index.html` contains a self-contained sample assistant
("Nimbus Outfitters" storefront + a SaaS variant) with pre-written sample
answers. Serve the folder statically:

```bash
npx serve marketing        # or any static server: python3 -m http.server -d marketing
```

Open the page → **Try the interactive demo**. The demo banner in-page
states it uses sample data and is not connected to a live AI model;
off-script questions escalate, mirroring product behaviour.

## B. Full product demo seed (disposable database)

Seeds a fictional business workspace — **[DEMO] Nimbus Outfitters** —
containing: demo owner account, AI agent, two knowledge documents with
embedded chunks, widget configuration (`rw_pub_demo_nimbus`), an escalated
widget conversation with a human reply, a linked ticket, and usage
events. Verified end-to-end by `scripts/demo-rehearsal.py` (10/10 checks
incl. RLS isolation and reset) against disposable PostgreSQL.

### Setup (5 minutes, disposable DB only — never production data)

1. Provision a throwaway Supabase project (or local `supabase start`) and
   apply migrations 0001–0012 (`docs/BUYER_INSTALLATION_GUIDE.md` §2).
2. Create the demo user: Authentication → Users → Add user —
   email `demo.owner@resolveai.demo`, a password you choose (store it in
   your password manager; never commit it), auto-confirm on. Then set its
   UUID to the seed's fixed id via the SQL editor *before* running the
   seed, OR edit the two UUID constants in `seed-demo.sql` to match the
   created user (the seed guard tells you if it is missing).
3. Run `supabase/demo/seed-demo.sql` in the SQL editor (or psql).
4. Sign in as the demo user and walk the journey: Dashboard → Knowledge
   (demo docs, `ready`) → Playground (ask about the 30-day returns policy;
   ask about levitating boots to see escalation) → Inbox/Tickets (seeded
   escalated thread + ticket) → Widget Settings (copy the demo snippet
   onto a local test page) → Analytics (seeded usage).
5. Reset any time: run `supabase/demo/reset-demo.sql` (deletes only the
   demo workspace by cascade; verified to leave other tenants untouched).
   Re-run the seed to restore. Delete the auth user in the dashboard when
   fully done.

### Honesty labels

- Every demo record name/title is prefixed `[DEMO]`; the workspace name
  itself is `[DEMO] Nimbus Outfitters`.
- Seeded chunks carry a deterministic placeholder embedding: keyword/
  hybrid retrieval and escalation behave as shipped, but answer *quality*
  needs one re-index with a real embedding key (Knowledge → Reindex)
  after setting a provider key. Simulated behaviour is labelled in-UI by
  the `[DEMO]` markers — never presented as live AI.
- Demo accounts have no special privileges beyond owning the demo
  workspace; actions are confined to it by the same RLS as production.
