# ResolveAI — Security Audit (post-remediation)

Date: 2026-12-25 · Scope: repository code as of this branch (no live production
system was tested; the deployed prototype URL was not attacked — testing was
against the local dev adapter only).

## Methodology

Manual code review of every `api/` handler and shared lib, frontend data
flows, SQL migrations/RLS; OWASP Top-10 mapping (below); automated unit tests
(76 tests, incl. SSRF, RBAC, webhook-signature, injection-screening);
live unauthenticated probes against every endpoint via the local dev server;
SQL grammar verification (pglast) for all migrations; committed-secret scan.

## Results by OWASP category

| Area | Status | Evidence / notes |
|---|---|---|
| Broken access control | **Fixed & tested** | Auth + membership + RBAC on all routes; RLS policies; live probes: 12/12 protected endpoints `401` anonymously, evil-Origin `403`. Cross-tenant unit test on workspace resolution. Live DB isolation test script prepared but **not executed** (no Postgres in sandbox) — BLOCKED item. |
| Injection (SQL) | OK by construction | All queries via supabase-js parameter binding; no string-built SQL with user input except the retrieval RPC (typed params, workspace email/hash lookups bound). `.ilike` search inputs are slice-capped but still passed as PostgREST params. |
| XSS | OK | React escaping; widget escapes all bot/customer text before its tiny markdown subset (`public/widget.js`), links use `rel="noopener noreferrer"`, `target=_blank` only for http(s) URLs matched after escaping. |
| CSRF | OK (bearer-token API) | No cookie auth on APIs (Authorization header + custom `X-Workspace-Id` header → preflight required; origin allowlist). Supabase session cookies are not used by our API. |
| SSRF | **Fixed & tested** | URL ingestion guards (https, DNS private-range blocking, redirect re-validation, caps, robots) — unit tests incl. metadata-IP and DNS-rebinding shapes. Outbound webhook delivery reuses the same guards. |
| Insecure file upload | Mitigated | Extension allowlist + magic bytes + 10 MB cap + NUL check; PDFs/DOCX parsed server-side; content treated as untrusted at prompt time. **Malware scanning not implemented** (no AV service configured) — residual risk, documented. |
| IDOR | Fixed | Every lookup adds verified `workspace_id`; widget continuation binds `visitor_id`; invite acceptance binds email. |
| Session vulnerabilities | Mitigated | Supabase-managed sessions, short-lived access tokens, refresh rotation by SDK; 401 → forced sign-out on expiry. |
| Dependency vulnerabilities | Partial | `npm audit` clean at install in sandbox; CI install is lockfile-pinned. Scheduled `npm audit` job recommended pre-launch. |
| Secret exposure | Fixed | No service-role/Stripe/provider keys in client code or `VITE_` vars; CI secret-scan; `.env.example` placeholders only. `vite.config` env-copy foot-gun removed. |
| AI prompt injection | Mitigated (not eliminated) | Untrusted-data prompt framing, screening flags, groundedness gate, no tool/automation surface for the model to abuse. Residual risk inherent to LLMs — see AI_EVALUATION_REPORT. |
| Resource exhaustion | Mitigated | Body caps, pagination caps, rate limits, AI allowance check before provider calls, URL fetch caps, provider timeouts/retries bounded. |
| Cross-tenant disclosure | Fixed by design | Workspace-scoped queries + RLS + scoped retrieval; **live verification BLOCKED** pending staging DB (script ready). |

## Findings remaining

| Severity | Item | Status |
|---|---|---|
| Medium | URL/file malware scanning not implemented (uploads parsed, not AV-scanned) | Open — add AV service or accept-only-parsed-text risk before public launch. |
| Medium | Rate limiting in-memory per instance (serverless) | Open — move to Redis/Upstash for multi-instance prod. |
| Medium | `webhook_endpoints.signing_secret` stored in Postgres (RLS-restricted) | Open — migrate to Vault/envelope encryption. |
| Medium | Live RLS/tenant-isolation execution not yet demonstrated | BLOCKED — needs Supabase staging; script at `supabase/tests/rls_isolation.sql`. |
| Low | 85 lint warnings: `any`-typed legacy components | Open debt, tracked in ledger; no warnings in new server code paths beyond payloads. |
| Low | No CSP header on the SPA (Vercel headers set basics) | Open — add a tuned Content-Security-Policy after widget/embed compatibility testing (widget must run on customer origins; dashboard CSP can be strict). |
| Info | Invite emails not sent until SMTP configured (explicit in UI/API) | By design; configure to enable. |

## Verification commands (reproduce)

```bash
npm ci --ignore-scripts && npm test && npm run lint && npm run typecheck && npm run build
npm run dev   # then: curl localhost:5173/api/stats  -> 401 ; curl localhost:5173/api/health -> booleans
```

No critical or high-severity code-level findings remain open. The launch
gate items above (live DB proof, AV, durable rate limiting, CSP) are tracked
in IMPLEMENTATION_LEDGER / COMMERCIAL_READINESS and must close (or be
formally risk-accepted) before commercial launch.

## Phase 06 audit (enterprise hardening)

Full-surface defensive audit of Phases 01–05 (06.1): **0 Critical,
0 High**; 4 Medium (SEC-01..04, all fixed), 2 Low-Medium (fixed), 11 Low
(9 fixed, 2 accepted with rationale), 3 Info (verified secure / accepted),
1 BLOCKED external group (SEC-27: hosted/live verification — no sandbox
credentials, not a code finding). Evidence: findings register + exit
criteria in `docs/PHASE_06_LEDGER.md`; regression suite
`tests/security-phase06.test.js` (27 tests, suite total 340/340);
`scripts/verify-postgres.py` 107/107; SBOM in
`docs/DEPENDENCY_SECURITY_REPORT.md`. Local exit criteria are met; the
hosted/live items above remain the launch gate for any commercial claim.
