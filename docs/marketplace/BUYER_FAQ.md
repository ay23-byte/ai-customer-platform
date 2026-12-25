# Buyer FAQ — ResolveAI Source-Code Acquisition

**Is this a business with revenue?**
No. ResolveAI is pre-revenue: no paying customers and no revenue history.
You are buying the codebase, documentation and packaging as an asset to
launch and operate yourself. Any listing implying otherwise would be
inaccurate — the disclosures are deliberate.

**What exactly is included?**
The full repository (or a verified release archive of it): React
dashboard, embeddable widget, serverless API, Supabase/Postgres schema
and migrations, marketing website, tests, CI configuration, Docker
packaging, and the complete documentation set listed in
`docs/OWNERSHIP_TRANSFER.md` §4.

**What do I need to provide to run it?**
Accounts/keys you create yourself: Supabase project, hosting (Vercel or
any Docker host), one AI provider key (OpenAI/Anthropic/Gemini or
compatible), and optionally Stripe for billing. Step-by-step setup is in
`docs/ADMIN_MANUAL.md` and `docs/DEPLOYMENT_GUIDE.md`. Estimated running
costs are modelled in `docs/COST_ANALYSIS.md`.

**Has it been tested?**
Yes — with evidence: 89 unit tests, a 39-check harness that runs the
migrations on real PostgreSQL 16 + pgvector (fresh install, tenant
isolation, roles, invites, backup/restore, legacy upgrade), typecheck/
lint/build gates, a clean dependency audit, and a clean-room install
rehearsal. CI history is in the data room.

**What has *not* been verified live?**
Anything needing the seller's hosted accounts, which don't transfer:
Supabase email-auth flows against a live project, AI provider responses
and eval scores, Stripe sandbox checkout round-trip, and outbound email
delivery. The code paths are complete and unit-tested; `docs/KNOWN_LIMITATIONS.md`
lists each item and `ADMIN_MANUAL.md` §7 gives a smoke-test script to
close them out in your first week.

**Are Shopify / Slack / WhatsApp integrations included?**
The API, hashed API keys and HMAC webhooks are implemented, so generic
integrations work. Platform-specific connectors are framework-level and
require your credentials (and for WhatsApp, Meta API approval) to verify
end-to-end. This is disclosed in the listing, not glossed over.

**Can I change the licence/branding?**
The repo ships without a LICENSE file by design: terms are set in the
sale agreement (see draft `SALE_TERMS.md` — counsel review required).
Branding strings/assets are all in-repo and replaceable; no third-party
proprietary assets are bundled (see licence inventory).

**What does support/transition look like?**
The data room is designed for self-serve handover (manuals, scripts,
checklists). Any seller support window, if offered, is defined in the
sale agreement — [Seller to state: e.g. "14 days of async Q&A included"
or "none"].

**Why is it being sold?**
[Seller to complete honestly — e.g. focus shift, portfolio rotation.
Leave this answered before listing; buyers will ask.]

**How do I make an offer / what are next steps?**
[Channel-specific instructions per marketplace; escrow/payment terms are
in `SALE_TERMS.md` (draft, counsel review).]
