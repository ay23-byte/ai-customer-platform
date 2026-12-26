# UI Component Guide

All primitives live in `src/components/ui.tsx` (components only, for the
react-refresh lint rule). Non-component helpers: `src/lib/toast.ts`
(`cx`, `toast`, `toastError`, `errorMessage`), `src/lib/hooks.ts`
(`useDebouncedValue`), `src/lib/nav.tsx` (`GoContext`, `useRouterGo`).

## Button
```tsx
<Button variant="primary|dark|secondary|ghost|danger|dangerOutline"
        size="sm|md|lg" loading={busy} disabled={...} onClick={...}>Label</Button>
```
`loading` shows a spinner, sets `aria-busy`, and disables. Variants map to
brand semantics: primary=violet, dark=slate-950 (main page actions),
secondary=white ring (cancel/retry), danger/dangerOutline=destructive.

## Form fields
```tsx
<Field label="Title" required hint="…" error={msg}>
  <Input value={..} onChange={..} invalid={!!msg} />
</Field>
<Select>…</Select> <Textarea rows={4} />
```
`Field` renders the label, hint, and a `role=alert` error. Inputs carry
`aria-invalid` when `invalid`. Always pair selects/inputs with a label
(visible or `aria-label`/`sr-only`).

## Toggle
Accessible switch: `role="switch"`, `aria-checked`. Use for boolean
settings (widget enabled, notification preferences).

## Card / Badge / Skeleton / Spinner
`Card` = white rounded-3xl surface. `Badge tone="emerald|rose|amber|sky|violet|slate"`
with optional `title` tooltip. `Skeleton` for loading placeholders
(`aria-busy` on the container), `Spinner` inline in buttons.

## EmptyState / ErrorState
```tsx
<EmptyState icon={…} title="…" description="…" action={<Button/>} />
<ErrorState message={err} onRetry={load} />
```
ErrorState is `role=alert` with a Retry button — every API-driven page
must have an error path with retry (03.22). Never render endless spinners:
loaders settle to data, empty, or error.

## Modal / ConfirmDialog
`Modal`: focus trap, Escape closes, backdrop click closes, focus restored
to the opener, `role=dialog aria-modal aria-label`. Bottom-sheet on mobile.
`ConfirmDialog`: standard confirmations; `requireText` demands typed
confirmation (workspace deletion); `danger` styles the confirm button;
`busy` disables and spins. Use for every destructive action.

## Pagination
`page/pageSize/total/onPage` — renders "Showing X–Y of Z", Prev/Next with
disabled bounds, `aria-live` announcement. Renders nothing when total=0.

## Toasts
Fire-and-forget: `toast('Saved')`, `toast(msg, 'error')`, `toastError(err, 'Save failed')`.
`<Toasts/>` is mounted once in the shell; messages are `role=status`
(`role=alert` for errors), auto-dismiss 6s, manually dismissible.

## PageErrorBoundary
Wrap every lazy page (shell does). Props: `label` for the message.
"Try again" resets the boundary.

## Charts (pattern, not a component)
Bar visualizations are divs with: `title` per bar, container `role=img`
with a text summary, and a `<details>` data table. See Dashboard/Analytics.

## Navigation hook
Nested components (TeamSettings, Analytics) use
`const go = useRouterGo(); go('inbox', { conv: id })` — same URL contract
as the shell. Pages receive explicit props from App when the shell can
pass them (`focusId`, `go`).
