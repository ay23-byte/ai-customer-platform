# Frontend Architecture (Phase 03)

## Shape

React 19 + Vite + Tailwind v4 SPA. No router library: the shell (`src/App.tsx`)
owns a tiny pushState router.

```
src/
  App.tsx            Shell (nav/search/notifications/account), Gate, lazy routes
  index.css          Design tokens (@theme) + shell overrides + focus/reduced-motion
  components/ui.tsx  Design-system primitives (components only)
  components/*.tsx   One file per page (Dashboard, Inbox, Tickets, Knowledge,
                     Playground, WidgetSettings, Analytics, Integrations,
                     Billing, TeamSettings, AccountSecurity, Onboarding,
                     Auth, DemoWorkspace)
  lib/api.ts         apiFetch/apiJson (auth+workspace headers, ApiError), asArray
  lib/auth.tsx       AuthProvider (Supabase session; 'resolveai:session-expired' listener)
  lib/auth-state.ts  AuthCtx + useAuth
  lib/auth-errors.ts FriendlyAuthException mapping (Phase 02)
  lib/toast.ts       cx + toast bus + errorMessage/toastError
  lib/hooks.ts       useDebouncedValue
  lib/nav.tsx        GoContext + useRouterGo (deep navigation from nested pages)
  lib/knowledge.ts   validateKnowledgeFile/fileToBase64 (pure, tested)
  lib/widget.ts      validateWidgetConfig (pure, tested)
  lib/helpers.ts     fmtDate/money/statusStyle/initials
  lib/supabase.ts    Browser client (public env only)
public/widget.js     Embeddable visitor widget (Shadow DOM; honors launcher_position/enabled)
```

## Routing contract

URL is the source of truth: `?view=<view>` plus focus params
`conv`, `kb`, `inv`, `ticket`. `navigate(view, params)` pushStates and
`popstate` re-reads (`readUrl`). Reloads, direct links, back/forward all
restore the exact page + focused record. Legacy `?view=` links from Phase
01/02 keep working. `?reset=1` is consumed by the auth Gate before the
shell mounts (Phase 02 behavior, unchanged).

Focused-record resolution is layered and honest:
1. If the record is in the loaded page → select immediately (render-adjust
   pattern, no setState-in-effect).
2. Else fetch an unfiltered page and select if found.
3. Else show "not available — deleted or no access" notice. Never a blank hang.

## Code splitting (03.20)

Route components are `React.lazy` (13 page chunks); shell/auth/onboarding
stay eager. Measured: main chunk 671KB → 519KB minified; page chunks load
on first navigation with a skeleton fallback. Suspense is wrapped per-view
inside `PageErrorBoundary`, so a chunk failure degrades one page, not the app.

## Data-layer patterns (hard-won, lint-enforced)

This repo's ESLint config forbids synchronous `setState` in effects
(`react-hooks/set-state-in-effect`). Established patterns:

- **Loaders are `.then()` chains** (not async/await helpers called from
  effects); request-sequence refs drop stale responses.
- **Loading/error state is set in event handlers** (filter changes,
  pagination, retry), not at loader start. Initial mount uses
  `useState(true)` for loading.
- **Render-adjust** for focus selection (`if (focus !== applied) { setApplied(...); ... }`).
- **Debounce** search inputs (350ms) via `useDebouncedValue`; the shell
  search additionally sequence-guards responses.
- **Never optimistic-clear user input**: drafts (Inbox reply, ticket note,
  knowledge form) clear only after the server confirms; failures show
  `role=alert` + preserve text (IB-01/TK-01 regression tests).
- All mutations go through `apiJson` (throws `ApiError` with server
  `{error:{code,message}}`); fire-and-forget `apiFetch` mutation calls were
  removed in Phase 03 (KB-01, IB-07).

## Auth & tenancy

`AuthProvider` → Supabase session. `apiFetch` attaches bearer token +
`X-Workspace-Id` (from localStorage `resolveai.workspace_id`). A 401
dispatches `resolveai:session-expired` → provider signs out → Gate shows
login. Workspace switching reloads the app (simple, correct cache flush;
no cross-workspace stale data possible).

Role-aware nav is a courtesy layer (`owner/admin` only for billing &
integrations); every API endpoint remains the authorizer
(`docs/RBAC_PERMISSION_MATRIX.md`).

## Notifications & search

- Notifications are computed live from real endpoints (escalated
  conversations + open/pending/in-progress tickets); click deep-links to
  the exact record. Nothing is simulated.
- Global search queries conversations, knowledge, tickets server-side
  (sanitized `q`) and invoices from the billing payload; grouped results,
  `<mark>` highlighting, ArrowUp/Down+Enter keyboard nav, Escape closes,
  stale responses discarded by sequence number.

## Demo isolation

`DemoWorkspace` performs zero API calls (in-file constants only, banner
labelled synthetic). It is the only non-live page and is badged `SAMPLE`
in the nav.
