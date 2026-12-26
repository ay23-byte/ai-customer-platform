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

## Phase 04 AI-engine limits (disclosed)

13. **Live AI quality is unverified.** All Phase 04 AI evidence is
    deterministic-mock + local-PostgreSQL harness evidence. Live provider
    inference/embeddings, live eval scores and real provider latencies
    require an authorized staging deployment with provider keys (BLOCKED
    at handover; run `scripts/eval-runner.mjs` there first).
14. **Groundedness is lexical.** The v2 verifier (token coverage +
    numeric consistency) catches invented numbers and off-topic drafts,
    but cannot prove semantic correctness; paraphrase-heavy answers may
    score low (biased to escalation), and keyword-stuffed text from the
    right chunk scores high. Thresholds are tunable per agent.
15. **Relevance gating is lexical too.** The pre-generation gate needs ≥2
    shared content tokens (or a title term). Semantically-out-of-scope
    questions sharing topical words (the mock eval's 6 residual
    unsupported-answer cases) rely on the live model's instruction
    following to decline; morphology gaps (ordered/dispatched,
    respond/response) cause occasional false escalations (2 measured).
16. **Prompt-injection resistance is layered, not absolute.** Screening
    patterns + prompt structure + output verification reduce risk; no
    claim is made that injection is eliminated against a live model.
17. **Migration 0009 must be applied** on the hosted database for
    embedding-space scoping, jobs and atomic reservations to take effect;
    the code degrades gracefully (keyword fallback, count-based allowance)
    on pre-0009 databases, with warnings logged.

## Phase 05 integration limits (disclosed)

18. **No live third-party verification.** Every Phase 05 connector
    (Shopify, WooCommerce, WordPress content sync, Slack, WhatsApp,
    email transport) is implemented against documented APIs and covered
    by synthetic-fixture contract tests, but **none is live-verified**:
    each needs operator-held credentials/approvals (Shopify custom app
    token, WooCommerce keys, WP Application Password, Slack app, Meta
    app review + sender number, live email provider). Statuses cap at
    `configured_unverified` until an operator-run connection test
    passes. Email ships with the mock transport (recorded, not sent).
19. **`INTEGRATION_ENCRYPTION_KEY` is mandatory for new secrets.**
    Webhook signing secrets and connector credentials fail closed (503)
    until the operator sets the 32-byte key. Legacy pre-Phase-05 webhook
    secrets remain plaintext-readable until rotated — rotate them.
20. **Background delivery needs the worker.** Webhook/email retries
    dispatch inline on API traffic; guaranteed draining without traffic
    requires running `scripts/integrations-worker.mjs` (or cron
    `--once`). Omnichannel threading is conversation-per-channel-thread
    (Slack threads, WhatsApp numbers); edits/deletes and non-text
    message types are recorded unsupported in v1. Slack bot subtypes
    and WhatsApp status receipts are ledgered, not ingested.
21. **Sync scope is catalog/content only.** Shopify/WooCommerce sync
    products, WordPress syncs posts. Orders, customers, inventory
    write-back, and page/webhook-driven incremental sync are not
    implemented; de-listed remote records are not deleted locally.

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
- (Phase 06, SEC-18) Browser sessions persist in `localStorage` (Supabase
  default). Any future XSS would expose the session token; mitigated today
  by CSP + zero HTML-injection sinks. Cookie-based auth is future
  architecture (see `docs/THREAT_MODEL.md` residual risks).
- (Phase 06, SEC-21) Connector-credential encryption uses a single
  `INTEGRATION_ENCRYPTION_KEY` with no dual-key decrypt fallback. Rotation
  follows the runbook in `docs/SECRET_MANAGEMENT.md`; losing the key means
  re-entering connector credentials.
- (Phase 06) URL ingestion still has a theoretical DNS-rebinding TOCTOU
  window between resolution check and fetch; per-hop revalidation limits
  it, IP-pinned fetching is not implemented.
- (Phase 06, SEC-26) Docker base images are tag-pinned (`node:22-alpine`,
  `pgvector/pgvector:pg16`) — digest-pin before commercial image
  distribution. The Vite dev/preview server accepts any Host header
  (preview environments); dev-only, production server unaffected.
- (Phase 06, SEC-24) Audit logging is best-effort: with the service key
  unset it skips silently. Monitor it in production (see
  `docs/INCIDENT_RESPONSE.md`).
- (Phase 06) Retention purges (audit logs, email bodies, delivered
  webhook ledgers, dedupe ledgers) are operator runbooks, not shipped
  jobs — see `docs/DATA_RETENTION_POLICY.md`. Schedule them before
  selling to regulated tenants.
- (Phase 06, SEC-27) Hosted/live verification remains BLOCKED: applying
  migrations 0006–0010 on hosted Supabase, hosted restore drill, real
  SMTP/Stripe/AI-provider/connector credentials and approvals, Docker
  build verification, and Playwright/browser execution.

## Phase 07 additions (2026-12-26)

6. **Browser acceptance outstanding:** Chromium/Firefox/WebKit execution,
   responsive screenshots across the 7-viewport matrix, and browser axe
   runs are configured (`e2e/`, `staging-e2e.yml`) but were BLOCKED by the
   sandbox (no browsers downloadable). Run the staging workflow before
   quoting browser/responsive/a11y conformance.
7. **Docker unverified in seller sandbox:** image packaging fixed after
   static review (P07-D11) but `docker build` itself is operator-blocked;
   follow `docs/DOCKER_DEPLOYMENT.md` and record evidence.
8. **Load/perf numbers are local-overhead only:** loopback DB-less
   benchmarks (health p95 ≈1ms warm, 50-VU p95 39ms) do not establish
   hosted capacity, Core Web Vitals, or DB-backed CRUD latency; measure on
   staging with seeded data before publishing performance claims.
9. **Local full-infra note:** the app expects Supabase (Auth + PostgREST);
   the bundled compose Postgres profile is for migration rehearsal, not an
   app backend. `supabase start` (CLI) or a hosted project is required for
   a working deployment.

## Phase 08 additions (2026-12-26)

10. **Workspace deletion requires migrations ≥0011 on real PostgreSQL**
    (pre-0011 databases reject workspace deletion via the last-owner
    guard cascade — fixed by `0011_phase08_workspace_delete_guard.sql`;
    verified as the authenticated owner role in the demo rehearsal).
11. **No application LICENSE file ships yet** — the owner must select
    licence terms with counsel before commercial distribution; third-party
    notices/SBOM are provided (`THIRD_PARTY_NOTICES.md`). Brand/domain
    ("ResolveAI") ownership status is likewise to be confirmed (F-08-04).
12. **Screenshots and demo video are production-ready but not captured**
    (no browser/recording capability in the seller sandbox): manifests in
    `docs/marketplace/SCREENSHOT_GALLERY.md` / `DEMO_VIDEO_SCRIPT.md`.
    The marketing site's imagery is labelled interface previews, not
    screenshots.
13. **Windows installer** (`scripts/install.ps1`) mirrors the POSIX flow
    and is covered indirectly by the CI Windows leg for npm steps; it was
    not executed under PowerShell in the seller sandbox.
