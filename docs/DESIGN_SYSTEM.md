# ResolveAI Design System

Source of truth for visual tokens and components (TASK 03.2). Implementation:
`src/index.css` (`@theme` tokens) and `src/components/ui.tsx` (primitives).
Component props: `docs/UI_COMPONENT_GUIDE.md`. Accessibility: `docs/ACCESSIBILITY_REPORT.md`.

## Brand identity (preserved)

Dark navy shell sidebar (`#050919`), violet primary (`#7c3aed`, violet-600),
emerald success, light neutral canvas (`#F4F5FA`), white surfaces, Sora
display headings + Inter body, Lucide icons. Nothing was rebranded in Phase 03.

## Color tokens (Tailwind v4 `@theme`)

| Token | Value | Usage |
|---|---|---|
| `--color-brand-50…800` | violet scale anchored on `#7c3aed` (600) | Primary actions, active nav, charts, focus rings (`#a78bfa` outline) |
| `--color-shell` | `#050919` | Sidebar background |
| `--color-shell-soft` | `#0b1030` | Raised shell surfaces |
| `--color-canvas` | `#f4f5fa` | Page background |
| emerald/rose/amber/sky/slate | Tailwind defaults | Success / danger / warning / info / neutral semantics |

Status semantics are fixed and never decorative: emerald = resolved/live,
rose = escalated/failed/destructive, amber = pending/attention/keyword-only,
sky = open/info, violet = in-progress/AI, slate = closed/paused.

## Typography

- `--font-display: Sora` — page/section headings (`font-display` class).
- `--font-sans: Inter` — body/UI text.
- Google Fonts `@import` in `index.css`; offline environments degrade to
  system stacks (documented, acceptable).

## Spacing, radii, shadows

- Page padding: `p-4 sm:p-6 lg:p-8`, content max-widths 1100–1500px by page.
- Cards: `rounded-3xl` (`--radius-card: 1.5rem`) white `ring-1 ring-slate-100`.
- Controls: `rounded-xl`, chips `rounded-full`.
- `--shadow-card` for raised surfaces; `--shadow-pop` for menus/modals (used sparingly).
- Gradients only where the brand already used them (logo tile, primary chart bars, CTA card).

## Motion

- Transitions ≤200ms, `--animate-pop` (180ms) for menus.
- `prefers-reduced-motion` disables transitions globally (existing rule in `index.css`, retained).

## Focus

`:focus-visible` outline `2px solid #a78bfa` offset 3px on all interactive
elements in the shell (pre-existing rule, retained and relied upon by every
primitive). Disabled controls use `disabled:opacity-50` + `pointer-events-none`
where appropriate; loading buttons show a spinner and `aria-busy`.

## Breakpoints (TASK 03.18 matrix)

Tailwind defaults: `sm 640 / md 768 / lg 1024 / xl 1280`. Verified targets:
360×800, 390×844, 768×1024, 1024×768, 1366×768, 1440×900, 1920×1080
(execution BLOCKED in-sandbox — see `docs/ACCESSIBILITY_REPORT.md` §3 and
`e2e/visual.e2e.ts`). Layout rules:

- Sidebar: full ≥lg, collapsible rail ≥lg, drawer below lg.
- Inbox: 3 columns ≥lg (`340px 1fr 300px`), sequential views below.
- Tables: `overflow-x-auto` wrappers with `min-w` (Billing invoices).
- Charts: horizontal scroll-safe flex bars + data tables.

## Component inventory (`src/components/ui.tsx`)

Button (6 variants × 3 sizes, loading), Input, Select, Textarea, Field
(label/hint/error), Toggle (switch), Card, Badge (6 tones), Skeleton,
Spinner, EmptyState, ErrorState (+Retry), Modal (focus trap, Escape,
backdrop click), ConfirmDialog (optional typed confirmation), Pagination,
Toasts (global bus in `src/lib/toast.ts`), PageErrorBoundary.
Non-component utilities (`cx`, toast bus, `errorMessage`) live in
`src/lib/toast.ts`; page helpers in `src/lib/hooks.ts`, `src/lib/nav.tsx`.
