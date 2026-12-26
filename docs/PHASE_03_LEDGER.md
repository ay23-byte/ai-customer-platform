# Phase 03 Ledger — ResolveAI Professional Frontend & UI/UX Completion

**Status: substantially complete in-sandbox.** All in-sandbox engineering is
done and validated (see §5). Formal completion still requires the BLOCKED
browser/staging evidence in §4 — nothing below claims otherwise.

Delivery note (unchanged from Phases 01–02): this session is pinned to branch
`arena/fe861821-ai-customer-platform` (PR #4). The requested
`release/phase-03-professional-frontend` branch/separate PR could not be
created from here; Phase 03 work lands on PR #4 with an addendum. PR #4 is
**not merged**.

Commits (this branch): `180b72f` backend bands + migration 0008 + widget
runtime + integration catalog · `941edea` frontend rewrite · `f256dd4`
frontend tests · `af4f7e3` harness fidelity fix + e2e specs · docs batch.

## 1. Audit method (TASK 03.1)

Read in full: `src/App.tsx` shell, every component in `src/components/`,
`src/lib/*`, `public/widget.js`, `src/index.css`, and the API endpoints
behind each view (`api/stats.js`, `api/tickets.js`, `api/conversations.js`,
`api/messages.js`, `api/agents.js`, `api/knowledge.js`, `api/chat.js`,
`api/widget-config.js`, `api/integrations.js`, `api/me.js`,
`api/workspaces.js`). Grepped for TODO/FIXME/dead links/placeholder text
(only a CSS `placeholder:` class hit). Reviewed PR #4 (source of current
UI) and PR #5 (no additional UI surface beyond what PR #4 already carried;
nothing legitimate was lost — PR #4's search/deep-link/sanitize work is
preserved and extended).

## 2. Issue ledger

Severity: **H** = data-loss / false-success / broken-workflow risk,
**M** = missing required functionality, **L** = polish/consistency.

### Shell & navigation (03.3)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| SH-01 | H | `view` state read `?view=` once at mount; `setView` never updated the URL — reload/back/forward/direct links broken | `navigate()` pushState router (`?view=` + `conv/kb/inv/ticket` focus), `popstate` sync, GoContext. Commit `941edea` |
| SH-02 | M | No collapsible sidebar, no breadcrumbs, nav identical for every role | Persisted collapse rail, breadcrumb (`Workspace › Page`), role-aware nav (billing/integrations owner+admin; bot settings/widget hidden for viewer). API still authorizes |
| SH-03 | M | Global search: no tickets group, no match highlighting, no Ctrl+K | Tickets group via new `?q=`, `<mark>` highlighting, Ctrl/Cmd+K focus, stale-response sequence guard retained |
| SH-04 | M | Notification ticket clicks landed on list, not the ticket | Deep-link `?ticket=`; Tickets render-adjust focus + unfiltered fallback lookup + honest not-available notice |
| SH-05 | M | No skip link, no toasts, page crash white-screens shell | Skip link, global Toasts bus, `PageErrorBoundary` per view, lazy-route Suspense skeletons |
| SH-06 | L | Mobile drawer had no dialog semantics/Escape close | `role=dialog aria-modal`, global Escape closes drawer/menus/search |

### Dashboard (03.4)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| DB-01 | L | Greeting hardcoded "Good morning" | Time-based greeting |
| DB-02 | M | No date-range selection (fixed window) | 7/30/90-day selector wired to `?days=` |
| DB-03 | M | Chart tooltips were `title`-only; no accessible alternative | `role=img` aria-label + `<details>` data table (also Analytics) |
| DB-04 | M | Recent-conversation clicks opened Inbox without focusing the record | `go('inbox', {conv})` deep-link |
| DB-05 | M | Load failure showed text with no retry | `ErrorState` with Retry; skeleton loading |
| DB-06 | M | All-time totals and period figures presented without distinction | Every KPI labeled (all-time vs period); `title` explains source. CSAT shows "— / no ratings collected" when `csat_n = 0`, never invented |

### Inbox (03.5)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| IB-01 | **H** | Reply handler cleared the draft and reloaded **without checking the POST response** — failed sends looked successful and lost the text | Draft cleared only after server confirms; failure keeps text, shows `role=alert` + Retry. Regression-tested (`tests/frontend-pages.test.tsx`) |
| IB-02 | M | Members fetch failure silently swallowed (empty assignee list, no signal) | Separated loading/error states for the list; members failure degrades assignee filter only |
| IB-03 | M | Only status chips: no search/agent/priority/channel filters, no sort, no pagination | All added (server `q/priority/channel/assigned_to/sort` + 25/page pagination) |
| IB-04 | M | No customer details panel | Details panel: customer, email, channel, timestamps, satisfaction, assignment, priority, linked tickets |
| IB-05 | M | Desktop two-panel only; mobile cramped | Three-panel ≥lg; sequential list→conversation→details below lg with Back |
| IB-06 | M | Message citations/groundedness not rendered | AI bubbles show groundedness chip (heuristic, tooltip says not-a-probability) + clickable citation chips to Knowledge |
| IB-07 | M | Status/assign PUTs unchecked (`apiFetch` fire-and-forget) | `apiJson` + toast on failure, state from server response |
| IB-08 | — | Internal notes in Inbox | **Not offered**: `api/messages.js` accepts `sender=agent` only, no internal flag. Shown nowhere rather than faked (Phase 04 candidate) |

### Tickets (03.6) — backend canonical

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| TK-01 | **H** | Note draft cleared immediately after firing async PUT — failure lost the note | Cleared only on confirmed success; error alert keeps text (same pattern as IB-01) |
| TK-02 | M | No create/search/filter/sort/pagination/detail view | Create modal (title/description/status/priority/assignee/linked conversation), debounced search, status chips incl. pending, priority+assignee filters, sort, pagination, detail panel |
| TK-03 | **H** | `pending` status absent from API enum + DB CHECK, so UI inconsistently omitted it | Added everywhere coherently: `api/tickets.js` STATUSES, migration `0008` CHECK (`open→pending→in_progress→resolved→closed`), UI badges/chips. Backend remains authoritative |
| TK-04 | M | No linked-conversation navigation | Detail panel "Open linked conversation"; Inbox details list linked tickets (new `?conversation_id=` tickets filter) |
| TK-05 | M | Destructive delete without confirmation semantics | `ConfirmDialog`; server `workspace:delete` enforced, 403 surfaced honestly |
| TK-06 | — | Ticket description edit | API PUT has no `description` field — rename supported, description shown read-only. Not faked (Phase 04 candidate) |

### Knowledge Base (03.8)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| KB-01 | **H** | Toggle/delete fired `apiFetch` unchecked — UI said "removed" regardless | `apiJson` + toasts; delete via `ConfirmDialog`; per-item busy states |
| KB-02 | M | No drag-and-drop; file select only inside modal | Dropzone (drag-over state) + file picker in modal |
| KB-03 | M | No client file type/size validation | `validateKnowledgeFile` (ext pdf/docx/txt/md/csv, ≤10MB mirrors `MAX_FILE_BYTES`, empty rejected); backend re-validates |
| KB-04 | M | Duplicate-content 409 unhandled in UI terms | Server `duplicate_content` message shown in modal with "View existing source" jump (`details.existing_id`); modal/input preserved |
| KB-05 | M | Indexing state ambiguous ("Live" badge even when failed/keyword-only) | Honest badges: Live/Paused × Embedded·ready / Keyword-only retrieval / Processing… / Indexing failed (+ `metadata.error` text). Success toast only after 201 with chunk count |
| KB-06 | M | No content preview; search title-only server-side (documented in UI copy) | Expandable preview; category filter (current page, labeled) |

### Playground (03.9)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| PG-01 | M | JSON-only request/response; no streaming display | SSE (`stream:true`) with incremental bubble, "AI · STREAMING" state, JSON fallback |
| PG-02 | M | No agent selection (always workspace default) | Agent selector → `agent_id` (supported by `api/chat.js`); header shows selected agent |
| PG-03 | M | No copy-response, no retry after failure, no stop | Copy per answer (clipboard + fallback), Retry on error bubbles, Stop aborts via AbortController |
| PG-04 | M | Only first citation shown as chip; side panel listed titles unclickably | All citations clickable to Knowledge; distinct states: provider-not-configured / usage-limit / no-knowledge-retrieved / insufficient-groundedness escalations |
| PG-05 | M | No input-length validation | 4000-char counter mirrors server `reqString` max; over-limit blocked with message |
| PG-06 | L | Groundedness could read as confidence | Tooltip + copy everywhere: documented heuristic, not a probability |

### Widget customization (03.10)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| WG-01 | M | "Live preview" card was explanatory text only ("not available in dashboard") | Real preview mirroring `public/widget.js`: bubble position, primary color, theme (incl. auto via `prefers-color-scheme`), logo, welcome, suggested questions, disabled state; desktop/mobile frame toggle; preview sends nothing (Playground does live answers) |
| WG-02 | M | No launcher position or visibility control anywhere | Migration 0008 columns `launcher_position`, `enabled`; PUT accepts both; `widget.js` honors them (host/panel flip, renders nothing when disabled). Preview matches runtime |
| WG-03 | M | Copy-snippet had no failure path | Clipboard API + textarea fallback + error toast |
| WG-04 | M | No validation, no reset-to-defaults | Hex/https/hostname/max-6 validation (`lib/widget.ts`, unit-tested); Reset button PUTs widget.js defaults |
| WG-05 | L | Key rotation used `confirm()` | `ConfirmDialog` explaining embed breakage |
| WG-06 | — | Escalation message field | No such column exists; not offered (would be fake). Bot fallback/escalation text lives in Bot Settings / agent config |

### Analytics (03.11)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| AN-01 | M | Fixed `days=30`, no filters | 7/30/90 selector; channel breakdown from period data |
| AN-02 | M | Escalation rows non-clickable | Click → Inbox deep-link with conversation focused |
| AN-03 | M | Non-accessible charts (title tooltips only) | `role=img` summaries + data tables; CSV export kept (client-side from same series the server CSV would emit) |
| AN-04 | M | All-time vs period numbers conflated | Explicit labels per card/section |
| AN-05 | — | Agent filter/performance | Stats API has no agent dimension — no control shown rather than a fake filter (Phase 04 candidate: extend `/api/stats`) |
| AN-06 | L | CSAT empty state absent | EmptyState explains no ratings collected; no score invented |

### Integrations (03.15)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| IN-01 | **H** | Binary ready/not-configured badge labeled Shopify/WordPress/WooCommerce/Slack/WhatsApp "Not configured" — implying configured-credentials would enable them | API catalog now 4-state honest: `verified` (widget/REST/webhooks), `not_configured` (email), `not_implemented` (the five connectors, "planned Phase 05"). UI groups by state with explanations |
| IN-02 | M | One-time secrets shown in a transient notice line | Dedicated secret panel: select-all code block, Copy button, explicit dismiss; text states it cannot be retrieved again |
| IN-03 | M | Revoke/delete without confirmation | `ConfirmDialog`s; webhook ping reports real HTTP status incl. non-2xx wording |

### Team / Agents / Settings (03.7, 03.14)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| TM-01 | **H** | Agent management was create-by-name + status cycle only; no edit of instructions/tone/model, no delete | Full `AgentsManager`: create/edit modal (name, job title, system instructions, welcome/fallback, tone, language, escalation threshold, provider select with server-default option, model, status), status select, delete with confirm, Playground test shortcut. No credential fields ever shown/stored client-side |
| TM-02 | **H** | Bot Settings `save()` never checked the response — "Saved ✓" shown even when PUT failed | `apiJson` + error alert "changes were NOT applied"; load failure gets Retry (previously infinite "Loading settings…") |
| TM-03 | M | Workspace delete used `window.prompt()` | Modal with typed-name confirmation (`ConfirmDialog requireText`) |
| TM-04 | M | `confirm()` dialogs for remove/transfer/leave | Unified `ConfirmDialog` state machine |
| TM-05 | L | Own role editable in UI (server guards, but confusing) | Self role select disabled with explanation; "You" badge |

### Auth / onboarding / account (03.17, 03.14)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| AU-01 | L | No password visibility toggle | Show/hide button (`aria-pressed`, autocomplete attrs). Flows otherwise unchanged from Phase 02 (reset gate, resend confirmation) |
| OB-01 | M | Onboarding progress lost on reload; no Back | localStorage-saved progress (restored via lazy initializer, cleared on finish), Back buttons, `aria-current="step"`, Enter-to-continue forms, join-workspace guidance. Optional steps remain skippable |
| AC-01 | **H** | Profile load failure silent → saving would overwrite stored preferences with defaults | Load guard: save disabled until `/api/me` loads; failure banner explains why |
| AC-02 | M | Account deletion used `confirm()` | `ConfirmDialog` (email-typed confirm retained) |
| AC-03 | L | Preference checkboxes | Accessible `Toggle` switches (persisted via Phase 02 `preferences`) |

### Billing (03.16)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| BL-01 | M | Error branch had no retry | Retry button (page was otherwise already honest: no configured Stripe → explained, never simulated) |
| BL-02 | L | `usage.remaining` could render blank | `—` fallback. No fake invoices/subscriptions anywhere (verified: invoices only from provider webhooks) |

### Design system / global (03.2, 03.20, 03.22)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| GL-01 | M | No shared components: ad-hoc classes duplicated per page, inconsistent focus/disabled/error treatment | `src/components/ui.tsx` primitives + `docs/DESIGN_SYSTEM.md` tokens (Tailwind v4 `@theme`: brand scale, shell navy, canvas, shadows, radii) |
| GL-02 | M | Inconsistent loading (pulse divs), no error boundaries, ad-hoc toasts | `Skeleton`, `ErrorState`+Retry, `PageErrorBoundary`, global `Toasts` |
| GL-03 | **H** | Same-tick `setState` in effects patterns are lint errors in this repo's config; loader rewrites were required | Loaders restructured to `.then()` chains with loading state set in event handlers (documented in FRONTEND_ARCHITECTURE); render-adjust pattern for focus selection |
| GL-04 | M | Single 671KB JS chunk; every page eager | Route-level `React.lazy` + Suspense: main chunk 519KB, 13 page chunks on demand (measured) |
| GL-05 | M | No frontend component tests; e2e viewports partial | 21 new jsdom tests (157 total suite); e2e matrix = full 03.18 viewports × 14 views + new `a11y.e2e.ts` (execution BLOCKED, see §4) |

### Backend bands (supporting 03.5/03.6/03.10/03.15)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| BE-01 | M | Tickets GET lacked `q`, `priority`, sort | Added (`sanitizeSearch`, priority eq, `sort=oldest`) |
| BE-02 | M | Conversations GET lacked `channel`, sort | Added (whitelisted recent/newest/oldest) |
| BE-03 | M | No storage for widget position/visibility | Migration 0008 + PUT acceptance + `widget.js` runtime support |
| BE-04 | M | Tickets lacked `pending` in enum/CHECK | `api/tickets.js` + 0008 (see TK-03) |
| BE-05 | L | No way to list tickets by conversation | `?conversation_id=` filter |
| BE-06 | M | Harness grant simulation breaks when a non-granting migration follows granting ones | Per-privilege exclusion + ACL-faithful snapshots + column-ACL preservation in `scripts/verify-postgres.py` (79/79 through 0008). Real migrations unchanged in effect |

### Demo experience (03.21)

| ID | Sev | Finding | Resolution |
|---|---|---|---|
| DM-01 | — | Audited: `DemoWorkspace.tsx` makes **zero API calls** (verified by grep), all data from in-file `SAMPLE_*` constants, banner labels it synthetic, buttons only navigate to real pages | Kept as-is; isolation requirement satisfied. No change needed |

## 3. Explicitly not faked (deferred, honest absences)

- Inbox internal notes — no API support (IB-08).
- Per-agent analytics — stats API has no agent dimension (AN-05).
- Widget escalation-message field — no column (WG-06).
- Ticket description editing — PUT lacks the field (TK-06).
- Full integration connectors — Phase 05 by plan (IN-01).
- Live preview chat — preview is visual only; Playground is the live path (WG-01).

## 4. BLOCKED (external evidence required — never fabricated)

| Item | Evidence needed |
|---|---|
| Playwright execution (visual + a11y specs, screenshots) | Browser binaries + disposable staging deployment with `E2E_*` secrets (see `e2e/README.md`). Specs parse/list: 15 tests. Sandbox has no browsers |
| Hosted Supabase apply of 0008 (+ prior 0006/0007) | Authorized staging project; apply migrations, run `supabase/tests/rls_isolation.sql`, real-JWT/Auth/SMTP checks (carried from Phase 02) |
| Genuine UI screenshots | Same staging/browser access; demo-labelled captures possible then |
| Live AI provider / Stripe / email verification | Operator credentials per deployment guides |

## 5. Validation evidence (in-sandbox, this branch)

- `npm ci --ignore-scripts` — clean (post–test-deps install)
- `npm run typecheck` — clean
- `npm run lint` — **0 errors** (171 warnings, all pre-existing style `any` class)
- `npm test` — **157/157** (136 prior + 21 new frontend)
- `npm run build` — OK; main chunk 519KB (was 671KB) + 13 lazy page chunks
- `npm audit --audit-level=high` — 0 vulnerabilities
- `python3 scripts/check-sql.py` — 8/8 migrations OK
- `python3 scripts/verify-postgres.py` — **79/79** on fresh 0001–0008 (incl. legacy upgrade path)
- `npx playwright test --list` — 15 tests parse/list (execution BLOCKED, §4)

## 6. Docs delivered with Phase 03

`docs/DESIGN_SYSTEM.md` · `docs/FRONTEND_ARCHITECTURE.md` ·
`docs/UI_COMPONENT_GUIDE.md` · `docs/ACCESSIBILITY_REPORT.md` ·
`docs/FRONTEND_TEST_REPORT.md` · `docs/USER_GUIDE.md` · updates to
`docs/SALE_READINESS_LEDGER.md` and `CHANGELOG.md`.
