# End-to-End Acceptance Report — Phase 07 (07.6)

**Commit:** `b34a58931526` · **RC:** `1.0.0-rc.1` · **Mode:** handler-level
end-to-end over real API handlers with in-memory DB + stubbed embedding/chat
transport (deterministic, synthetic data only). Browser-level E2E is
separately BLOCKED (no browsers in sandbox) — see
`docs/BROWSER_COMPATIBILITY_REPORT.md`. Nothing below was skipped.

Test file: `tests/lifecycle-phase07.test.js` (passes as part of the
388-test suite and inside all three acceptance-battery runs).

## Lifecycle legs (all asserted)

| # | Step | Assertion |
|---|---|---|
| 1 | Workspace owner context established (synthetic member) | workspace resolved |
| 2 | Agent created | 201, agent row persisted |
| 3 | Knowledge source created (refund policy) | 201 |
| 4 | Indexing job processed (stub embeddings, same space as chat) | chunks persisted, source `ready` |
| 5 | Duplicate knowledge content submitted | **409**, single source row |
| 6 | Supported question via chat ("refund window?") | answer contains "30 days" (grounded in retrieved chunk) |
| 7 | Follow-up question (contextual) | answered using conversation memory |
| 8 | Unsupported/off-topic question | **escalation** (specialist handoff), no fabricated facts |
| 9 | Real ticket created by escalation | ticket row exists, workspace-scoped |
| 10 | Ticket assigned to member + status `in_progress` | 200 |
| 11 | Human agent reply posted to conversation | 201, message persisted |
| 12 | Ticket resolved | 200, status `resolved` |
| 13 | Usage metering | AI-message usage recorded for workspace |
| 14 | Widget config + public chat | widget answer contains "9am", channel `Chat widget` |
| 15 | Tenant isolation | other user's token → 403; second workspace sees zero knowledge rows |
| 16 | Source deactivated | knowledge withdrawn from retrieval |

Determinism notes: the embedding stub is installed **before** indexing so
chunks and queries share one vector space (a cross-space mismatch is
correctly refused by the pipeline — verified during root-causing);
the chat stub answers only from the retrieved `<knowledge>` block, so a
pass proves retrieval membership, not stub cleverness. During development
the groundedness gate twice rejected stub answers built from the system
prompt's instruction sentence — evidence the production gates were active
throughout, not bypassed.

## Adjacent E2E evidence

- **Auth flows (07.5):** token/workspace/member guards exercised at handler
  level (403 cross-tenant above; invalid member UUIDs rejected). Hosted
  Supabase email flows: env-dependent, staged in `staging-e2e.yml`.
- **Knowledge formats (07.7):** `tests/knowledge-formats-phase07.test.js`
  6/6 — PDF/DOCX/TXT/MD(Hindi)/CSV/500KB + 5 rejection cases. Failure
  isolation: failed index jobs never destroy the serving version
  (`reliability-phase07.test.js`).
- **Persistence:** all state assertions read back from the (fake) DB rows
  after each handler call; Postgres persistence/isolation independently
  proven by `verify-postgres.py` 107/107 and the backup/restore rehearsal.
- **Server-level smoke:** clean-room `scripts/server.mjs` served SPA,
  `/widget.js`, `/api/health` (honest `configured:false` on placeholder
  seed), public widget 503-on-unconfigured, and drained gracefully on
  SIGTERM (`docs/CLEAN_INSTALL_VERIFICATION.md`).

## Verdict

07.6 **PASS** at handler level with deterministic mocks. Browser/hosted
legs remain BLOCKED-external and are not folded into this verdict.
