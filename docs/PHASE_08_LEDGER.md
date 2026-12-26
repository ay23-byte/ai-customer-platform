# Phase 08 Ledger — Commercial Packaging & Acquisition Readiness

**Release:** `1.0.0` (finalised at packaging; acceptance re-verified on the
final tree — see §5). **Base:** Phase 07 RC `1.0.0-rc.1` at `b34a589`
(PR #10 merged). Branch note: this session is pinned to
`arena/fe861821-ai-customer-platform`; the requested
`release/phase-08-commercial-packaging` branch cannot be created here —
PR is opened from the pinned branch titled
*PHASE-08: Commercial Source-Code Packaging and Final Buyer Handover*
(not merged by the agent).

## 1. Inheritance audit (08.1) — phases 01–07 consolidated

| Subsystem | Status carried into Phase 08 | Phase 08 action |
|---|---|---|
| Frontend SPA | implemented-verified (jsdom/build); browser legs BLOCKED | marketing accuracy pass; screenshots remain BLOCKED |
| Backend API (25 handlers) | implemented-verified | API docs package validated against routes + OpenAPI |
| DB migrations | implemented-verified 0001–0010; **defect found in 08** → 0011 added | migration 0011 + harness fix (below) |
| Auth/RBAC | implemented-verified (mocked boundary); hosted env-dependent | documented; no change |
| AI/RAG | implemented-verified (mock); live env-dependent | documented; demo seed labels simulation honestly |
| Knowledge ingestion | implemented-verified (incl. crafted PDF/DOCX) | documented in manuals |
| Widget/tickets/inbox/analytics | implemented-verified | demo seed covers the journey end-to-end |
| Integrations (8 connectors) | implemented, contract-tested; live unverified | marketing + manuals corrected to this status (stale "not implemented" text in USER_GUIDE fixed in USER_MANUAL) |
| Security | Phase 06: 0 Critical/High; regression green | unchanged; status carried |
| Billing (Stripe) | implemented-verified with mocks; live env-dependent | cost model uses plan catalogue as-is |
| Workers | implemented-verified in-process | documented in administrator manual |
| Deployment | Vercel + Docker packaging; Docker build BLOCKED | buyer guide covers both; P07-D11 fix stands |
| Tests/CI | 388 green; 3× acceptance PASS (Phase 07) | **re-verified on final 1.0.0 tree (§5)** |

## 2. Defects found & fixed in Phase 08

| ID | Severity | Defect | Root cause | Fix | Evidence |
|---|---|---|---|---|---|
| P08-D1 | **High** | Real PostgreSQL rejected **every** workspace deletion: `DELETE FROM workspaces` cascades into `workspace_members`, tripping `guard_last_owner` (final owner). Fake-DB suites could not see it. | Guard fires on cascade; no parent-gone exemption — and the 0007 advisory-lock definition must be preserved | Migration `0011_phase08_workspace_delete_guard.sql`: guard stands down when the parent workspace row is gone; advisory lock kept verbatim | Demo rehearsal probe as authenticated owner: delete succeeds; `verify-postgres.py` 107/107 with 0011 |
| P08-D2 | Medium (harness) | Adding any migration after 0010 broke `verify-postgres.py` "anon has no table privileges" (42 stray grants) | Harness blanket-grant re-granted creation-time defaults on 0010's new tables; revokes applied by their creating file were invisible to snapshot diffs | Complement-exclusion in `apply_migrations`: privileges absent post-file on newly created tables/routines are recorded as that file's revokes | 107/107 restored; no assertion weakened |
| P08-D3 | Low | `docs/USER_GUIDE.md` Integrations section still said Shopify/WooCommerce/WordPress/Slack/WhatsApp "Not implemented — planned" | Pre-Phase-05 text | Corrected status language in `docs/USER_MANUAL.md`; marketing integrations section added with honest connector status | Manual + marketing review |

## 3. Cleanup audit (08.3)

Repo-wide scan (src/, api/, scripts/, marketing/):
- `console.log`: only intended sites (server lifecycle lines; observability sink default — structured logging, injectable in tests). No debug leftovers.
- TODO/FIXME/XXX: **none**.
- Hardcoded personal data/credentials/workspace IDs in distributable source: **none found** (one nil-UUID sentinel in `api/widget.js` is a code sentinel, not data).
- Unused dependencies: previously removed (Phase 07: framer-motion, react-router-dom). ESLint flags unused vars/imports — at 0 errors.
- Obsolete scripts: all 24 scripts are referenced by docs/CI/package.json (root `reindex-knowledge.mjs` is a documented CLI entry point over `scripts/reindex-lib.mjs` — kept).
- Generated artifacts in worktree (`dist/`, `dist-release/`, `node_modules/`, `scripts/__pycache__/`) are gitignored and excluded from release archives by `package-release.sh` and `.dockerignore`.
- Duplicate docs pairs (USER_GUIDE/USER_MANUAL, ADMIN_MANUAL/ADMINISTRATOR_MANUAL, API_REFERENCE/API_DOCUMENTATION, COST_ANALYSIS/OPERATING_COST_MODEL) are intentional: Phase 08 manuals are the buyer-facing canonical supersets; earlier guides remain as phase records (cross-linked, not deleted).

## 4. Flags requiring owner/legal decisions (not silently decided)

| ID | Item | Position taken in this package |
|---|---|---|
| F-08-01 | **No LICENSE file exists.** The seller must choose licence terms (e.g. proprietary source-sale terms vs an OSS licence) with counsel before listing/transfer. | Documented in `ASSET_OWNERSHIP_INVENTORY.md`, `LICENSE_INVENTORY.md`, `THIRD_PARTY_NOTICES.md`. No licence invented. |
| F-08-02 | **Commercial eligibility** (age/guardian, marketplace rules, tax) for any sale/listing. | No accounts, listings or agreements created; handover requires explicit authorised-adult/guardian + legal review (`OWNERSHIP_TRANSFER.md`). |
| F-08-03 | Dual-licensed `jszip` (MIT OR GPL-3.0) — choose MIT when redistributing (record the choice). CC-BY-4.0 component requires attribution (provided in notices). | Noted in `ASSET_OWNERSHIP_INVENTORY.md`. |
| F-08-04 | Domain/brand assets (`resolveai` name, marketing site domain) — ownership status to confirm before valuing brand in a listing. | Flagged in `ACQUISITION_HANDOVER.md`; no brand value asserted. |

## 5. Final verification (08.22) — executed on the 1.0.0 tree

Executed on the final 1.0.0 tree (`1a30e41` + this evidence commit):

- `npm ci --ignore-scripts` ✅ · typecheck ✅ · lint 0 errors ✅
- `npm test` **388/388** ✅ · `npm run build` ✅ ·
  `npm audit --audit-level=high` **0 vulnerabilities** ✅
- `python3 scripts/verify-postgres.py` **107/107** ✅ (migrations 0001–0011)
- `python3 scripts/demo-rehearsal.py` **10/10** ✅
- Acceptance battery (`phase08-final`): **PASS** 7/7 steps
  (`docs/evidence-phase07/acceptance-phase08-final.json`)
- Clean-room install from `git archive` (docs-only flow): **exit 0**,
  388/388 in the extracted tree, env report honest on placeholders
- Browser tests / Docker verification: **BLOCKED** (sandbox limits —
  unchanged from Phase 07; procedures documented)
- Final archive + checksums: `docs/marketplace/PACKAGE_MANIFEST.md`

## 6. Still BLOCKED (externally; never claimed complete)

Browser/responsive/axe execution (08.13 screenshots included), Docker
build/run, hosted Supabase Auth email flows, live AI quality/embeddings,
live Stripe, real SMTP, live connector stores, screen-reader passes,
video recording (production package delivered instead), installed-OS
matrix beyond Linux + CI Windows leg. Commercial readiness is therefore
**conditional** on operator-run hosted verification + F-08-01/F-08-02
decisions (see `docs/FINAL_PRODUCT_READINESS_REPORT.md`).
