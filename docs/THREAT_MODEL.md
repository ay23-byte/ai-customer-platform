# Threat Model — ResolveAI (Phase 06.2)

Living document. Scope: the ResolveAI multi-tenant SaaS (Phases 01–05
surface) as shipped in this repository. Review trigger: new external
surface (endpoint, connector, file type), new data category, or any
SEC-xx finding in PHASE_06_LEDGER.md.

## System overview

```mermaid
flowchart LR
    subgraph Visitor["Untrusted actors"]
        WEB[Website visitor / widget]
        EXT[External systems<br/>Stripe, Slack, Shopify, WhatsApp…]
    end
    subgraph App["ResolveAI app tier (api/*.js)"]
        PUB[Public surface<br/>widget config/chat, webhooks/incoming,<br/>billing-webhook, health]
        SES[Session surface<br/>dashboard APIs, Supabase JWT + RBAC]
        KEY[REST surface<br/>/api/v1 scoped API keys]
        WRK[Workers<br/>knowledge + integrations/outbox]
    end
    subgraph Data["Data tier"]
        PG[(Postgres + pgvector<br/>RLS deny-by-default)]
        ENC[Encrypted columns<br/>connector credentials AES-256-GCM]
    end
    subgraph Providers["Configured providers (env secrets)"]
        AI[AI providers]
        SMTP[Email transport<br/>mock in sandbox]
    end
    WEB --> PUB
    EXT --> PUB
    SES --> PG
    KEY --> PG
    PUB --> PG
    WRK --> PG
    WRK --> EXT
    App --> AI
    WRK --> SMTP
    PG --- ENC
```

Trust boundaries: (1) browser/visitor → public surface, (2) internet →
webhook receivers, (3) app tier → Postgres (service-role bypasses RLS —
narrow, audited call sites), (4) app tier → third-party APIs (SSRF-guarded
egress), (5) widget JS → arbitrary customer origin (public key only, no
session).

## Assets

| Asset | Impact if compromised |
|---|---|
| Tenant data (conversations, tickets, knowledge, customer emails) | Cross-tenant disclosure — sale-blocking |
| Session tokens (browser localStorage) | Account/workspace takeover |
| `SUPABASE_SERVICE_ROLE_KEY`, AI/Stripe provider keys | Full data-tier / financial compromise |
| `INTEGRATION_ENCRYPTION_KEY` | All stored connector credentials decryptable |
| API keys / webhook signing secrets | Forged writes / forged events per workspace |
| Billing state (subscriptions, invoices) | Free-tier abuse, revenue loss |
| Audit logs | Undetectable misuse |

## Actors

- **Anonymous visitor** — widget chat, public config reads.
- **Malicious website operator** — embeds widget key on hostile origin.
- **Authenticated low-privilege member** (viewer/agent/analyst) — privilege
  escalation, cross-workspace access attempts.
- **Compromised member account** — session theft via future XSS.
- **External attacker** — credential stuffing (mitigated by Supabase Auth),
  webhook forgery, SSRF-to-metadata, rate-limit evasion.
- **Malicious/compromised third party** — spoofed connector events, hostile
  documents/URLs ingested into knowledge.

## STRIDE summary

| Threat | Surface | Controls (Phase 06 evidence) |
|---|---|---|
| Spoofing | Session APIs | Remote `getUser` verification; membership-verified workspace pick (SEC-17) |
| Spoofing | Webhooks | Stripe HMAC + tolerance + idempotency; connector signature-before-parse; outbound signed deliveries (SEC-14) |
| Spoofing | REST | Bearer keys hashed (SHA-256), scoped, revocable, expiring, 300/min/key |
| Tampering | Billing | State changes only from verified Stripe events; PUT/DELETE → 410; Host-poisoning closed (SEC-03) |
| Tampering | Outbound webhooks | HMAC-signed, SSRF-guarded egress, replay ledger, dead-letter |
| Repudiation | All mutations | `audit_logs` (service-role write, IP hashed); best-effort caveat SEC-24 |
| Info disclosure | Errors | Generic client errors (SEC-02/08/09); health endpoint booleans-only (SEC-19) |
| Info disclosure | Cross-tenant | RLS + explicit filters; verify-postgres 107/107 (SEC-22) |
| Info disclosure | Stored secrets | AES-256-GCM fail-closed (SEC-21); exports exclude secret tables |
| DoS | Ingestion | Size/stream caps, extraction cap (SEC-06), SSRF time-boxes (SEC-07), per-user write/reindex limits (SEC-04) |
| DoS | Public endpoints | Per-IP/key rate limits (SEC-01/14/23); DB-backed limiter with in-memory fallback |
| Elevation | RBAC | Single permission matrix mirrored in SQL; owner-only billing/delete; last-owner guards |
| Elevation | Widget/API confusion | Public widget keys confer no session; visitor-bound conversations; domain allowlist + kill-switch |

## Key assumptions

1. Supabase Auth is the identity provider; password policy, MFA, and breach
   checks are project settings (operator responsibility — see
   AUTHENTICATION_GUIDE.md), not code in this repo.
2. TLS terminates at the platform (Vercel/reverse proxy); the Node server
   (`scripts/server.mjs`) is deployed behind it in production.
3. `X-Forwarded-For` is only meaningful behind a declared trusted proxy
   (SEC-01); otherwise socket addresses are used by default.
4. AI providers receive conversation content only per workspace settings;
   prompt-injection screening exists (Phase 04 `screenInjection`) but a
   determined indirect-injection via ingested documents remains a residual
   risk (groundedness gate + human escalation are the backstops).
5. Email transport is mock until an operator configures and verifies a real
   transport; nothing in the sandbox claims delivered mail.

## Residual risks (accepted, tracked)

- Browser session in `localStorage` (SEC-18) — mitigated by CSP and the
  absence of HTML-injection sinks; cookie auth is future architecture.
- DOCX in-memory decompression spike bounded by input cap (SEC-06).
- Single-key credential encryption; rotation is a runbook procedure (SEC-21).
- DNS-rebinding TOCTOU between resolution check and fetch is mitigated
  (resolve-then-check per hop) but not eliminated without IP-pinned fetches.
- CI actions are SHA-pinned now (SEC-20); base Docker images (`node:22-alpine`,
  `pgvector/pgvector:pg16`) remain tag-pinned — digest pinning recommended
  before distributing images commercially.
- Dev-server `allowedHosts: true` (SEC-26) — dev only.

## Out of scope

Hosted-environment configuration (Supabase Auth settings, SMTP provider,
Stripe dashboard, connector app approvals) — operator-owned; the sandbox
cannot verify these (SEC-27 BLOCKED items in PHASE_06_LEDGER.md).
