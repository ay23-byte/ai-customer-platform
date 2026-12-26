# ResolveAI — Incident Response & Operations

## Observability in place

- Structured server logs via platform stdout (Vercel function logs):
  sanitized errors, provider failures, audit-write failures. Logs must never
  contain message bodies, tokens, keys, or payment data — handlers log
  codes/ids only.
- `GET /api/health` — liveness + configuration booleans (no secrets).
- `audit_logs` table — workspace-scoped record of sensitive mutations
  (workspace/member/agent/knowledge/conversation/ticket/widget/billing/
  export events), readable by owner/admin.
- `usage_events` — metering + cost trail per AI turn.
- Provider errors surface as `ai_provider_error` with provider name; the
  fallback chain attempts the next configured provider automatically.

## Not yet in place (required before commercial launch)

- External error tracking (e.g. Sentry) and uptime monitors — wire
  `/api/health` into one; page on 5xx spikes / webhook failures.
- Alerting on: Stripe webhook non-2xx, AI provider error rate, usage-limit
  spikes (abuse signal), DB connections/CPU (Supabase dashboard).
- Status page communication process.

## Incident playbook

1. **Detect/triage:** check `/api/health`, Vercel logs for the affected
   function, Supabase status. Classify: config (missing env), provider
   outage, DB outage/paused project, code regression (recent deploy).
2. **Contain:** config errors → fix env vars (no code deploy needed);
   provider outage → fallback chain covers single-provider failures; if all
   providers are down, product returns clean `503/502` — customers see an
   honest message, tickets still capture "talk to a human" requests *only if
   the DB is up* (widget chat fails closed otherwise).
3. **Rotate compromised secrets:** Supabase service-role / anon keys, AI
   provider keys, Stripe keys + webhook secret, widget public keys (dashboard
   rotate), workspace API keys (revoke in Integrations).
4. **Rollback:** Vercel → previous deployment; DB → pre-migration backup
   (see DEPLOYMENT_GUIDE).
5. **Comms:** notify affected workspace owners by email (once SMTP is
   configured) with facts only — no invented ETAs.
6. **Post-incident:** write the timeline into this file's log below; add a
   regression test for code causes.

## Data breach basics

- Preserve `audit_logs`; export affected workspace data via `/api/me` export
  (owner/admin) for forensics. Do not edit rows in place to "clean up".
- Assume service-role compromise = full DB exposure until rotated and
  reviewed (check `audit_logs`, recent workspace changes).
- Legal notification duties depend on jurisdiction — involve counsel
  (see docs/legal/). Do not make certification claims.

## Backup & recovery

- Supabase automated backups (paid tiers) / manual `pg_dump` before every
  migration on valuable data. **A restoration test is BLOCKED until a staging
  project exists** — procedure: restore dump to a scratch project, run
  `supabase/tests/rls_isolation.sql`, boot the app against it, smoke-test
  `/api/health` + login. Record the date/result here when done:

| Date | Restored from | Target | Verified | By |
|---|---|---|---|---|
| — | — | — | Not yet performed (BLOCKED: no staging DB in authoring sandbox) | — |

## Retention (defaults to configure per tenant contracts)

- Conversations/messages: retain until workspace deletion or tenant request.
- `usage_events`/`audit_logs`: retain ≥ 13 months for billing disputes.
- Account deletion removes auth user + profile + memberships; workspace
  deletion cascades tenant data. Backups expire per provider policy —
  document actuals here before selling DPA terms.

## Incident log

| Date | Summary | Resolution | Follow-up |
|---|---|---|---|
| 2026-12-25 | Pre-launch hardening branch: broken `audit.js` import in dev adapter caught by new import-graph test | Fixed import; added `tests/api-imports.test.js` | — |

## Phase 06 additions

- **Secret-compromise rotation order:** service-role key → integration
  encryption key (runbook in `docs/SECRET_MANAGEMENT.md`) → AI/Stripe/SMTP
  provider keys → revoke all workspace API keys → rotate webhook secrets →
  force session sign-out for affected users. Preserve `audit_logs` before
  rotating anything that could truncate evidence.
- **Audit-gap alerting (SEC-24):** audit logging is best-effort and skips
  silently when `SUPABASE_SERVICE_ROLE_KEY` is unset — alert on repeated
  `logAudit` failures or missing production config.
- **IP-keyed controls (SEC-01):** during an incident, confirm the
  `TRUST_PROXY_HEADERS`/Vercel posture before trusting IP-based rate-limit
  or audit-IP evidence.

| 2026-12-25 | Phase 06 security audit: 4 Medium findings fixed (proxy-IP trust, error leakage, Host-header billing URLs, knowledge abuse limits) + SSRF/traversal hardening | Remediated with regression tests (`tests/security-phase06.test.js`); register in `docs/PHASE_06_LEDGER.md` | Hosted verification items remain BLOCKED (SEC-27) |
