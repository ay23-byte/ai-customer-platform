# Accessibility Report — Phase 03 (TASK 03.19)

**Scope & honesty:** This is a self-assessment against WCAG 2.2 AA practices
based on code inspection and the automated tests listed below. It is **not**
a formal certification and must not be represented as one. Independent
assessment + screen-reader testing with real assistive technology remain
outstanding (BLOCKED §3).

## 1. Practices implemented (verified in code/tests)

| Area | Implementation |
|---|---|
| Semantic landmarks | `nav[aria-label="Main"]`, `main#main-content`, labelled header/nav regions; breadcrumb `nav[aria-label="Breadcrumb"]` with `aria-current="page"` |
| Skip link | "Skip to main content" is first focusable element (sr-only until focus); main has `tabIndex={-1}` |
| Keyboard navigation | All controls are native buttons/inputs/selects; menus close on Escape; global search: combobox role, ↑/↓+Enter, Escape; Ctrl/Cmd+K focuses search; modal focus trap + Escape + focus restore; mobile drawer is a labelled dialog; sidebar collapse is a real button with `aria-expanded` |
| Visible focus | Global `:focus-visible` outline `2px solid #a78bfa` offset 3px (`index.css`, retained from Phase 01 styling) |
| Dialogs | `role=dialog aria-modal aria-label`, focus trap, labelled close buttons (`Modal`, `ConfirmDialog`, mobile drawer) |
| Forms | Visible labels via `Field`, `aria-invalid` + `role=alert` errors, `aria-describedby` where needed (Playground counter), autocomplete attrs (Auth) |
| Switches | `Toggle` uses `role=switch` + `aria-checked` (widget settings, account preferences) |
| Announcements | Toasts `aria-live=polite` (`role=alert` for errors); pagination `aria-live`; search loading `role=status`; Playground conversation `aria-live=polite` |
| Charts | `role=img` text summaries + `<details>` data tables; bar values also in `title`s; no information conveyed by color alone (labels + badges carry text) |
| Contrast | Body text slate-900/600 on white/canvas; primary violet-600 (#7c3aed) on white ≈ 5.9:1; white on violet-600 ≈ 5.9:1; rose-700/emerald-700 on tinted backgrounds used for text (not white-on-rose-50 etc.). Small muted text (slate-400) is used only for supplementary metadata — flagged for the independent audit to confirm |
| Reduced motion | Global `@media (prefers-reduced-motion: reduce)` disables transitions; spinners remain (content-loading indication) |
| Error recovery | `role=alert` errors with Retry; drafts preserved after failed sends (IB-01/TK-01); no endless loading states (loaders settle to data/empty/error) |
| Touch/targets | Nav/buttons ≥36px height, drawer and modals full-width on mobile |

## 2. Automated evidence available in-sandbox

- `tests/frontend-ui.test.tsx` (jsdom): switch semantics, modal Escape,
  disabled/busy states, typed-confirmation gating — all passing.
- `tests/frontend-pages.test.tsx`: Inbox error announcement (`role=alert`)
  on send failure.
- `e2e/a11y.e2e.ts`: Playwright specs (landmarks, skip-link focus, search
  Escape/keyboard, mobile drawer) — **parse/list verified (3 tests);
  execution BLOCKED** (no browser binaries in sandbox).

## 3. BLOCKED — evidence still required

| Item | Needed |
|---|---|
| Playwright execution of `a11y.e2e.ts` + visual matrix screenshots | Browser binaries + disposable staging (`E2E_*` secrets, `e2e/README.md`) |
| axe-core (or equivalent) automated scan | Same staging run; jsdom+axe is possible future work but was not added blind |
| Screen-reader pass (NVDA/VoiceOver) | Human tester with AT; cannot be automated in-sandbox |
| Formal WCAG 2.2 AA certification | Independent assessor — explicitly **not claimed** |

## 4. Known limitations (honest list)

- Charts are div-based bars; they are summarized and tabled, but a future
  data-viz library might offer richer semantics.
- The widget (`public/widget.js`) renders in Shadow DOM with labelled
  controls and an `aria-label` bubble; a full AT audit of the embed is
  part of the BLOCKED browser work.
- `title`-attribute tooltips supplement (never replace) visible text.
