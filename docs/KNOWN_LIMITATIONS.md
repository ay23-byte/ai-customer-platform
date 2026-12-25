# Known Limitations — ResolveAI

Disclosed for buyer due diligence (see also `docs/SALE_READINESS_LEDGER.md`
for verification status). Items are ordered by buyer impact, not severity.

## Verification limits at handover

1. **Hosted-service paths are code-complete but were not exercised against
   live accounts by the seller** (no credentials were available):
   Supabase email confirmation / password recovery / OAuth, live AI
   provider inference and embeddings, Stripe sandbox checkout round-trip,
   and transactional email delivery. All have unit/integration coverage
   short of the live hop; the buyer should run the staging smoke tests in
   `docs/ADMIN_MANUAL.md` immediately after provisioning.
2. **No genuine marketing screenshots** are included yet — the seller's
   environment had no browser. `marketing/capture-screenshots.mjs`
   captures them from a seeded staging workspace in minutes.
3. **Pre-revenue:** the product has no paying customers, revenue history,
   or testimonials at time of sale. Marketing materials claim none.

## Functional limits

4. **Answer quality depends on configuration.** Retrieval is hybrid
   (vector + keyword) and answers are gated by a documented groundedness
   heuristic — a weak signal, deliberately biased toward escalation.
   Tune `escalation_threshold` per agent; multilingual quality depends on
   the configured model.
5. **Conversation summarization** (older turns summarised into context)
   is unit-tested but not yet live-verified with a real provider.
   Provider failure degrades gracefully to recent-turns-only.
6. **Upload malware scanning is not integrated.** Uploads are restricted
   by extension allowlist, magic-byte verification and a 10 MB cap, and
   files are parsed — never served back or executed. Deployments facing
   untrusted uploaders should add an AV sidecar (e.g. ClamAV) in front of
   `POST /api/knowledge`.
7. **Integrations are framework-level.** The REST API, hashed API keys and
   HMAC webhooks are implemented; platform-specific connectors (Shopify,
   WordPress, WooCommerce, Slack, WhatsApp Business) work through the
   generic layer and need buyer credentials to verify end-to-end.
   WhatsApp additionally requires official Meta API approval and opt-in
   compliance on the buyer's side.
8. **Outbound email** (invites/notifications) depends on buyer-configured
   SMTP/Resend; Supabase Auth emails use Supabase's built-in sender until
   custom SMTP is configured.
9. **Marketing contact form** opens the visitor's mail client (static
   site, no backend). Wire it to a CRM/form service for production.
10. **No native mobile apps.** The dashboard and widget are responsive web.
11. **Rate limiting fallback:** if the database is unreachable, limits
    degrade to per-instance in-memory counters (still enforced, weaker
    under multi-instance scale-out).
12. **Legacy lint debt:** `npm run lint` reports pre-existing `any`-type
    warnings (0 errors). TypeScript strictness is enforced where it
    matters most (app build), not yet everywhere in API helpers.

## Operational recommendations for the buyer

- Run `scripts/verify-postgres.py` in CI from day one (a job is already
  configured in `.github/workflows/ci.yml`).
- Enable the Playwright workflow (`.github/workflows/e2e.yml`) with
  disposable staging secrets; extend specs per the roadmap in
  `e2e/README.md`.
- Add uptime monitoring on `/api/health` and alerts on 5xx rates;
  set a nightly prune for `rate_limit_windows` (see migration 0005 notes).
- Confirm final plan pricing against real provider costs
  (`docs/COST_ANALYSIS.md`) before enabling paid tiers.
