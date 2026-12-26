# Phase 06 Ledger — Enterprise Security, Privacy and Production Hardening

Defensive audit + remediation across Phases 01–05 functionality. No feature
work; Phases 01–05 behaviour is preserved except where a fix below changes an
unsafe edge. Branch: `arena/fe861821-ai-customer-platform` (session-pinned;
the requested `release/phase-06-*` name cannot be created in this session —
see PR body). Base: `24ff790` (Phase 05, PR #8).

## Method (06.1)

Full-surface read audit: `api/` handlers + `api/_lib/` (auth, http, rbac,
ratelimit, env, db, validate, audit, ingest, billing, ai/, integrations/),
frontend `src/`, `public/widget.js`, migrations 0001–0010 (RLS, SECURITY
DEFINER functions, grants), workers, `scripts/server.mjs`, release/install
scripts, Dockerfile/docker-compose, `vercel.json`, CI workflow, `.env.example`,
and a git-history secret scan (filenames only). Every finding below is
reproduced from code evidence; fixes are covered by
`tests/security-phase06.test.js` (27 tests) unless marked docs/process.

## Exit criteria (06.24)

| Criterion | Status |
|---|---|
| Zero unresolved Critical/High findings | ✅ 0 Critical, 0 High found; all Mediums fixed |
| Zero cross-tenant disclosures in suite | ✅ verify-postgres 107/107 incl. tenant isolation on live + restored DB |
| No unresolved exposed credentials | ✅ history scan clean (see SECRET_MANAGEMENT.md) |
| Authz/authn/isolation/API-key/webhook/upload/rate-limit tests pass | ✅ 340/340 (313 prior + 27 new) |
| SBOM generated | ✅ docs/SOFTWARE_BILL_OF_MATERIALS.json (394 components) |
| Backup restore verified | ✅ locally (`pg_dump/restore` checks in verify-postgres); hosted restore BLOCKED (no hosted project creds in sandbox) |
| Build + CI pass | ✅ local battery green; GitHub CI on PR (results in PR) |

## Commits

1. `7fab17d` — security fixes + defensive tests + SBOM generator/output.
2. CI action SHA pinning + Phase 06 documentation set (this ledger, threat
   model, matrices, policies, changelog).

## Findings register

Severity: C=Critical, H=High, M=Medium, L=Low, I=Info. Status: FIXED /
ACCEPTED (documented rationale, no code change) / BLOCKED (external).

| ID | Sev | Task | Finding | Status | Evidence / fix |
|---|---|---|---|---|---|
| SEC-01 | M | 06.12 | `clientIp()` trusted the first `X-Forwarded-For` hop unconditionally → rate-limit bucket evasion + audit IP-hash poisoning on any directly exposed deployment | FIXED | `api/_lib/http.js`: honour XFF only with `TRUST_PROXY_HEADERS=1`, or on Vercel (last, edge-appended hop). Tests: 4 clientIp cases |
| SEC-02 | M | 06.3/06.21 | Raw PostgREST/RPC error text returned to clients (`listMemberships`, invite accept, ownership transfer, leave) | FIXED | Generic client messages + categorized safe texts; details logged server-side. Test: listMemberships non-leakage |
| SEC-03 | M | 06.8 | Stripe success/cancel/return URLs built from `Host`/`x-forwarded-proto` headers → Host-header poisoning of payment redirects | FIXED | `billingBaseUrl()` in `api/billing.js`: `APP_URL` wins; host-derived origin only if allowlisted; else 503 config error. Tests: 4 gating cases |
| SEC-04 | M | 06.9/06.12 | Knowledge create/update/reindex had no rate limits (upload + URL fetch + embedding cost abuse by any `knowledge:manage` member) | FIXED | 30 writes/hour, 20 reindexes/hour per user (`knowledge-write:`/`knowledge-reindex:`) |
| SEC-05 | L-M | 06.10 | IPv6 literal hosts bypassed `validateUrl` IP check: `URL.hostname` keeps brackets (`[::1]`), so `net.isIP()` missed. DNS re-check backstopped it | FIXED | Strip brackets before IP checks in `validateUrl` + `assertHostResolvesPublicly`. Test: `https://[::1]/` rejected, mapped-v4 detected |
| SEC-06 | L-M | 06.9 | Extracted document text unbounded (crafted DOCX expansion → storage/prompt blow-up) | FIXED | `MAX_EXTRACTED_CHARS` = 10M cap in `extractFileText` for pdf/docx/text/csv. Residual: in-memory decompression during parse is bounded by the 10MB input cap + worker timeouts — accepted |
| SEC-07 | L | 06.10 | `robots.txt` fetch had no timeout and followed redirects (could bounce to internal host) | FIXED | 5s `AbortController` + `redirect: 'error'`; injectable `robotsTimeoutMs`. Test: hanging robots stub, elapsed + options asserted |
| SEC-08 | L | 06.21 | `fetchUrlText` leaked upstream/network error message to the dashboard client | FIXED | Generic `Could not fetch URL (network error)`; timeout wording kept |
| SEC-09 | L | 06.13 | Widget SSE error frames included raw `e.message` when uncategorized | FIXED | Generic `Chat failed` unless a known provider category exists (then `safeProviderMessage`) |
| SEC-10 | L-M | 06.18 | `scripts/server.mjs`: `file.startsWith(distDir)` also matches sibling dirs (`dist-evil`) after `%2e%2e%2f` decoding | FIXED | Separator-aware check `file === distDir \|\| file.startsWith(distDir + path.sep)`. Verified live: mixed-encoding traversal → 403, sibling secret never served; source-pin test |
| SEC-11 | L | 06.11 | CORS preflight did not allow `Idempotency-Key` → browser REST clients could not use idempotent writes cross-origin | FIXED | Added to `Access-Control-Allow-Headers`. Test: preflight contains header |
| SEC-12 | L | 06.11 | Malformed `APP_URL` made `allowedOrigins()` throw → 500 on every CORS check (availability) | FIXED | Safe `new URL` parse in `allowedOrigins()`; misconfiguration surfaces at checkout/snippet use instead |
| SEC-13 | L | 06.8 | Widget `logo_url` accepted any scheme/string (`http:`, `data:`, `javascript:`) later rendered in customer pages | FIXED | Shared `httpsUrlOrEmpty()` validator (`api/_lib/validate.js`); avatar_url unified on it. Tests: 2 cases |
| SEC-14 | L | 06.12/06.14 | Stripe webhook receiver had no rate limit (HMAC-only cost, but unbounded) | FIXED | 300/min per source IP before signature verification |
| SEC-15 | L | 06.6 | `.env.example` omitted Phase-05 security variables (`INTEGRATION_ENCRYPTION_KEY`, `EMAIL_TRANSPORT`/SMTP, proxy trust) → misconfiguration risk | FIXED | Documented with key-generation command and fail-closed notes |
| SEC-16 | L | 06.18 | `scripts/install.sh` told buyers to apply migrations `0001..0005` (stale; current 0010) | FIXED | Now `0001..0010 (in order)` |
| SEC-17 | I | 06.3 | Session verification uses Supabase `auth.getUser(token)` (remote verification) — deliberately retained over local claim parsing; SDK 2.99.1 `getClaims()` exists but remote verify is the conservative choice at this scale | VERIFIED SECURE | `api/_lib/auth.js`; no change |
| SEC-18 | L | 06.15 | Browser session persists in `localStorage` (Supabase default): any future XSS would expose the session token. No `dangerouslySetInnerHTML` exists in `src/` today; CSP + React escaping mitigate | ACCEPTED | Cookie-based auth is an architectural change; recorded as residual risk in THREAT_MODEL.md |
| SEC-19 | L | 06.21 | `/api/health` discloses configured provider names + environment string (recon value, no secrets) | ACCEPTED | Operational utility; booleans/names only, never values |
| SEC-20 | L | 06.17 | CI actions pinned by major tag (`@v4`), mutable upstream | FIXED | Full-commit-SHA pinning for checkout/setup-node/setup-python with `# v4/v5` comments |
| SEC-21 | M-L | 06.7 | `INTEGRATION_ENCRYPTION_KEY` is a single AES-256-GCM key with no versioned decrypt fallback → rotation requires decrypt+re-encrypt of stored credentials | ACCEPTED + RUNBOOK | Fail-closed behaviour verified (Phase 05). Rotation procedure documented in SECRET_MANAGEMENT.md; dual-key support is future work |
| SEC-22 | I | 06.5 | 5 `SECURITY DEFINER` functions; all pin `search_path` (0003: `''`, 0004: `public, extensions, pg_catalog`); RLS deny-by-default with explicit grants, verified by verify-postgres | VERIFIED SECURE | No change; evidence in TENANT_ISOLATION_REPORT.md |
| SEC-23 | L | 06.12 | Inbound webhook limiter keys on query-supplied `workspace_id` → rotating ids mint fresh buckets. Each attempt still costs one DB read + HMAC; signature gate holds | ACCEPTED | Documented in API_SECURITY_MATRIX.md |
| SEC-24 | L | 06.20 | Audit logging is best-effort: skipped silently when the service key is absent (misconfigured envs lose the audit trail) | ACCEPTED | Behaviour documented; ops guidance added to INCIDENT_RESPONSE.md (alert on `logAudit` false / missing config) |
| SEC-25 | L | 06.15 | API JSON responses carry no CSP (static hosts do); `nosniff` is set | ACCEPTED | JSON content type + nosniff is the correct control for API responses |
| SEC-26 | L | 06.17 | Vite dev/preview servers use `host: true, allowedHosts: true` (any Host header) — needed for preview environments, dev-only | ACCEPTED | Production `scripts/server.mjs` unaffected; dev-only residual documented |
| SEC-27 | — | 06.22+ | Live verification items: hosted Supabase migrations 0006–0010, hosted pg_dump restore drill, real SMTP/Stripe/AI-provider/connector credentials + approvals, Docker build, browser/Playwright execution | BLOCKED | No credentials in sandbox; not fabricated. Checklist in KNOWN_LIMITATIONS.md |

## Verified-secure controls (audit confirmed, no change)

- AuthN: remote token verification; membership-verified workspace selection
  (`pickWorkspaceId` never trusts client ids); RBAC single source of truth
  mirrored in SQL (`has_workspace_permission`).
- Tenant isolation: RLS deny-by-default + explicit `workspace_id` filters on
  every service-role query in handlers (verify-postgres 107/107).
- Invites: SHA-256 token hashes, 7-day expiry, pending-replace, last-owner
  guards, rate-limited (20/hr).
- Webhooks: Stripe HMAC + 300s tolerance + idempotency ledger; connector
  signatures verified before body parse; outbound signed with replay-safe
  ledger + dead-letter.
- Credentials: AES-256-GCM, fail-closed without key; API keys SHA-256 hashed,
  scoped, revocable, expiring; REST per-key rate limits.
- Ingestion SSRF: https-only, credentialed-URL rejection, full private/
  reserved-range table (incl. CGNAT, benchmarking, ULA, v4-mapped), DNS
  resolution re-check, per-hop redirect revalidation, streaming byte caps.
- Uploads: extension allowlist + magic-byte checks + 10MB cap + NUL-byte
  binary rejection for text types.
- Browser: CSP `default-src 'self'` + `frame-ancestors 'none'` on both
  static servers; no `dangerouslySetInnerHTML`; widget is a public-key
  surface with origin policy, kill-switch, and visitor binding.
- Supply chain: `npm audit` 0 at all levels; lockfile-driven installs
  (`npm ci --ignore-scripts`); release tarball excludes env files with a
  post-build abort check; CI runs a secret-pattern scan; least-privilege
  `permissions: contents: read`.
- Secrets in history: pattern scan over git history + worktree found no
  private keys, live Stripe keys, service-role JWTs, or cloud access keys
  (filenames-only method; see SECRET_MANAGEMENT.md).

## Validation (local, 2026 Phase-06 run)

- `npm ci --ignore-scripts` ✅ · typecheck ✅ · lint 0 errors / 185 warnings
  (unchanged baseline) ✅ · tests **340/340** (31 files; +27 security) ✅ ·
  build ✅ · `npm audit --audit-level=high` 0 ✅ · `check-sql.py` OK
  0001–0010 ✅ · `verify-postgres.py` **107/107** ✅ ·
  `verify-integrations.mjs` **20/20** ✅ · live server traversal probes:
  sibling secret never served, mixed-encoding traversal → 403 ✅ ·
  SBOM regenerated (394 components, 0 unresolved licenses) ✅

Task mapping: 06.1 this ledger · 06.2 THREAT_MODEL.md · 06.3 SEC-02/17 ·
06.4 RBAC_PERMISSION_MATRIX.md + API_SECURITY_MATRIX.md · 06.5
TENANT_ISOLATION_REPORT.md · 06.6/06.7 SECRET_MANAGEMENT.md · 06.8 SEC-03/13 ·
06.9 SEC-04/06 · 06.10 SEC-05/07/08 · 06.11 API_SECURITY_MATRIX.md · 06.12
SEC-01/04/14/23 · 06.13 SEC-09 + AI_SAFETY_MODEL.md · 06.14 SEC-14 +
WEBHOOKS_GUIDE.md · 06.15 SEC-18/25 + SECURITY_MODEL.md §headers · 06.16
DEPENDENCY_SECURITY_REPORT.md + SBOM · 06.17 SEC-20/26 · 06.18 SEC-10/16 ·
06.19 DATA_PRIVACY_ARCHITECTURE.md + DATA_RETENTION_POLICY.md · 06.20 SEC-24 ·
06.21 SEC-02/08/19 · 06.22 INCIDENT_RESPONSE.md + BACKUP_AND_RECOVERY.md ·
06.23 tests/security-phase06.test.js · 06.24 this file + PR gates.
