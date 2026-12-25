# ResolveAI — Architecture

## Overview

ResolveAI is a multi-tenant SaaS for AI customer support:

```
Browser (React SPA, Vite)
  │  Supabase session JWT (Authorization: Bearer …) + X-Workspace-Id
  ▼
Vercel serverless functions  api/*.js
  ├─ api/_lib/http.js        CORS allowlist, security headers, body limits,
  │                          rate limiting, sanitized errors, pagination
  ├─ api/_lib/auth.js        JWT verification (Supabase Auth), membership check
  ├─ api/_lib/rbac.js        role → permission matrix (mirrored in SQL)
  ├─ api/_lib/db.js          per-user JWT client (RLS) · service client (narrow)
  ├─ api/_lib/validate.js    allowlist request validation (no mass-assignment)
  ├─ api/_lib/audit.js       audit_logs writer (ids/enums only, hashed IP)
  ├─ api/_lib/usage.js       usage_events metering + plan enforcement
  ├─ api/_lib/billing.js     plan catalogue, entitlements, Stripe helpers
  ├─ api/_lib/ingest.js      file parsing + SSRF-guarded URL ingestion
  └─ api/_lib/ai/
      ├─ providers.js        OpenAI · Anthropic · Gemini · OpenAI-compatible
      │                      (chat, streaming, embeddings, retries, fallback chain)
      ├─ rag.js              chunking, dedupe hashing, hybrid retrieval,
      │                      groundedness heuristic, injection screening
      └─ chat-service.js     one conversation turn: retrieve → generate →
                             ground-check → persist / escalate (+ticket)
  │
  ├─► Supabase Postgres (public schema) + pgvector + Auth
  │     RLS on every tenant table; SECURITY DEFINER helpers for membership;
  │     RPCs: create_workspace, accept_workspace_invite, match_knowledge_chunks
  ├─► AI providers (HTTPS, server-side keys only)
  └─► Stripe (hosted Checkout + Billing Portal; webhooks → billing-webhook.js)

Customer websites
  └─► public/widget.js ──► GET /api/widget?key=rw_pub_… (public config)
                        └─► POST /api/widget-chat (key + Origin allowlist +
                            rate limits + visitor continuity) → chat-service
```

Local development mounts the same `api/*.js` handlers inside Vite via
`scripts/vite-api-plugin.js`, so dev and production run identical server code.

## Request lifecycle (authenticated tenant endpoints)

1. CORS/origin check + security headers (`handleCors`).
2. Body read with hard size cap (`readBody`) — identical on Vercel and locally.
3. `requireWorkspace(req, { permission })`:
   - verify Supabase access token server-side (`auth.getUser`),
   - load memberships through the **user's own JWT client** (RLS applies),
   - resolve workspace: client-supplied id is accepted **only** if it matches
     a membership row (`pickWorkspaceId`); single-workspace users may omit it;
     multi-workspace users must specify one,
   - enforce the RBAC permission for the operation.
4. Handler validates input (allowlist), queries with explicit
   `workspace_id = <verified>` filters through the user client (RLS again).
5. Mutations write an `audit_logs` row. Responses are sanitized JSON.

Service-role client usage is deliberately narrow and documented at each call
site: Stripe webhook state changes, `usage_events` inserts, AI/agent message
persistence after authorization, knowledge indexing writes, public widget
lookups by scoped key. It is never exposed to the browser.

## Multi-tenancy model

- `workspaces` own everything: members, agents, knowledge sources/chunks,
  conversations, messages, tickets, widget config, integrations, API keys,
  webhooks, subscriptions, invoices, usage events, audit logs.
- Membership: `workspace_members(user_id, role)` with roles
  `owner|admin|agent|analyst|viewer` (see `api/_lib/rbac.js` and
  `has_workspace_permission()` in SQL — keep in sync).
- Last-owner protection enforced in the API *and* by a Postgres trigger.
- Identity: Supabase Auth users; `profiles` mirror created by trigger.
  Workspace creation is atomic via the `create_workspace()` RPC
  (workspace + owner membership + trial subscription + bot settings + widget
  config with a fresh `rw_pub_…` key).

## AI subsystem

- **Providers** (`providers.js`): OpenAI, Anthropic, Gemini and any
  OpenAI-compatible endpoint behind one interface: `chat`, `streamChat`
  (SSE), `embed`, with per-request timeouts, bounded retries on 429/5xx,
  and a configured fallback chain (`AI_PROVIDER`, `AI_FALLBACK_PROVIDERS`,
  per-agent `ai_provider`/`ai_model` stored server-side). Keys are read only
  in `api/_lib/env.js`. Anthropic has no embeddings API — retrieval falls
  back to keyword (tsvector) or another configured embedding provider.
- **RAG** (`rag.js` + `match_knowledge_chunks` RPC): ingestion →
  parse → normalize → chunk (sentence-aware, overlapped) → SHA-256 dedupe →
  embed → store `vector(1536)` + generated `tsvector`. Retrieval is hybrid
  (0.7·cosine + 0.3·ts_rank; tsvector-only when no embedding), always
  filtered by the verified `workspace_id` in SQL, active+ready sources only.
- **Answering** (`chat-service.js`): system prompt wraps retrieved chunks as
  untrusted `<knowledge>` data with non-overridable security rules; customer
  input is screened for injection patterns (flagged in metadata). The answer
  is checked with a groundedness heuristic (content-word overlap with
  retrieved chunks). Below the workspace threshold (or no chunks, or the
  customer asks for a human) the turn escalates: fallback message +
  conversation `escalated` + a `tickets` row. Every AI turn records
  `usage_events` (tokens + estimated USD cost) and enforces the plan's
  monthly message allowance **before** calling the provider.
- **No provider configured ⇒ 503.** The product never substitutes keyword
  concatenation for inference.

## Knowledge ingestion

Modes: pasted text / FAQ, file upload (PDF via pdf-parse, DOCX via mammoth,
TXT/MD/CSV; 10 MB cap; magic-byte checks), website URL (SSRF-guarded:
https-only, DNS resolution checked for private/reserved addresses, redirects
re-validated, 2 MB / 10 s caps, robots.txt honoured). Indexing currently runs
synchronously inside the request (chunking + embedding). For large files move
this to a queue (e.g. Supabase Edge Functions / pgmq / QStash) — the pipeline
boundary is `indexSource()` in `api/knowledge.js`. Reindexing and deletion
propagate by rebuilding/cascading chunks. Duplicate content per workspace is
rejected with `409 duplicate_content`.

## Billing

Stripe is the provider (hosted Checkout + Customer Portal). Price IDs come
from env; plan catalogue lives in `api/_lib/billing.js` (`PLANS`) and is
mirrored in seed values. The browser can only *start* checkout/portal.
`api/billing-webhook.js` verifies the Stripe signature (HMAC + 5-minute
tolerance), dedupes via `processed_webhook_events`, then upserts
`subscriptions`/`invoices`. Entitlements (messages, agents, seats) are
enforced server-side from `usage_events` + plan config.

## Widget

`public/widget.js` is a dependency-free IIFE using Shadow DOM. It fetches
public config by scoped key, renders suggested questions, streams answers
over SSE (JSON fallback), persists `visitor_id`/`conversation_id`, and offers
"talk to a human". Server side: `GET /api/widget` + `POST /api/widget-chat`
origin-allowlist and rate-limit the key; continuation requires the same
`visitor_id` that started the conversation.

## Environments

One codebase; environments differ only by env vars (see `.env.example`):
Supabase project (dev/staging/prod), `APP_URL`, provider keys, Stripe
test/live keys. There is **no demo-data mode**: an unconfigured deployment
shows a configuration notice instead of fabricated content.
