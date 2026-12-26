# Technical Due Diligence Package — ResolveAI (Phase 08.15)

Organised buyer-review index. **Claims are separated from evidence**: every
verified claim points at its artifact; externally-blocked items are marked
BLOCKED, never rounded up.

## Product

- Specification & status split: `docs/PRODUCT_SPECIFICATION.md`
- Commercial stage: **pre-revenue; no customers/revenue/testimonials exist.**
- Readiness assessment: `docs/FINAL_PRODUCT_READINESS_REPORT.md`
- Latest release-engineering findings: `docs/SALE_READY_FINAL_AUDIT.md`

## Architecture & code

- System design: `docs/ARCHITECTURE.md`, `docs/DEVELOPER_HANDOVER.md`
- Data model: `docs/DATABASE_SCHEMA.md` · multi-tenancy:
  `docs/MULTI_TENANT_ARCHITECTURE.md` · RBAC matrix:
  `docs/RBAC_PERMISSION_MATRIX.md` · migrations `supabase/migrations/` 0001–0012
- AI/RAG: `docs/AI_ARCHITECTURE.md`, `docs/RAG_ARCHITECTURE.md`,
  `docs/AI_PERFORMANCE_REPORT.md`, `docs/AI_EVALUATION_REPORT.md`,
  `docs/EMBEDDING_COMPATIBILITY.md`
- API: `docs/API_DOCUMENTATION.md` + live `GET /api/openapi` ·
  integrations: `docs/INTEGRATIONS_ARCHITECTURE.md`

## Verification evidence (deterministic scope)

| Claim | Evidence artifact | Result |
|---|---|---|
| Core functionality works | `docs/END_TO_END_ACCEPTANCE_REPORT.md`, lifecycle suite | pass (all legs) |
| DB schema/RLS/RPCs correct on real PostgreSQL 16.2 + pgvector 0.8.0 | `scripts/verify-postgres.py` (CI `postgres-verify` job) | 116/116 |
| Test suite health + coverage | `docs/MASTER_TEST_REPORT.md` | 401/401 local refresh; historical 85.07% statements (`api/_lib`) |
| AI pipeline behaviour (mock) | `evals/results/mock-phase07.json` | 111/128, gates pass — **mock only** |
| Security posture | `docs/SECURITY_AUDIT.md`, `docs/PHASE_06_LEDGER.md`, `docs/THREAT_MODEL.md`, `docs/API_SECURITY_MATRIX.md`, `docs/TENANT_ISOLATION_REPORT.md` | 0 Critical/High (Phase 06); regression green |
| Performance/load (local overhead) | `docs/PERFORMANCE_REPORT.md`, `docs/LOAD_TEST_REPORT.md`, `docs/evidence-phase07/*.json` | loopback only — see caveats |
| Backup/restore works | `docs/BACKUP_AND_RECOVERY.md` (rehearsal 12/12) | pass (disposable PG) |
| Clean install reproduces | `docs/CLEAN_INSTALL_VERIFICATION.md` | pass on Linux; Windows CI leg |
| Demo seed works | `docs/DEMO.md`, `docs/evidence-phase07/demo-seed.json` | 10/10 |
| CI green | GitHub Actions run linked from the PR (`.github/workflows/ci.yml`: ubuntu+windows+postgres jobs) | check PR status |

## Dependencies & licensing

- SBOM: `docs/SOFTWARE_BILL_OF_MATERIALS.json` (395 components, 0 unresolved)
- Inventory + notices: `docs/LICENSE_INVENTORY.md`, `THIRD_PARTY_NOTICES.md`
- Ownership: `docs/ASSET_OWNERSHIP_INVENTORY.md` — **no LICENSE file exists;
  owner must select terms with counsel (flag F-08-01)**

## Operations

- Install/deploy: `docs/BUYER_INSTALLATION_GUIDE.md`, `docs/DEPLOYMENT_GUIDE.md`,
  `docs/DOCKER_DEPLOYMENT.md` (Docker build itself **BLOCKED** in seller sandbox)
- Admin: `docs/ADMINISTRATOR_MANUAL.md` · users: `docs/USER_MANUAL.md`
- Costs: `docs/OPERATING_COST_MODEL.md` (variables/formulas; no invented pricing)
- Release/rollback: `docs/RELEASE_RUNBOOK.md`; archive + SHA-256:
  `dist-buyer/PACKAGE_MANIFEST.md`

## Explicitly NOT verified (buyer to run on staging)

Live AI answer quality/embeddings; hosted Supabase Auth email flows;
live Stripe round-trip; real SMTP; live connector stores/channels;
browser/responsive/axe runs + screenshots; Docker build/run; Core Web
Vitals; screen-reader passes; macOS interactive install. Procedures for
each are documented in the linked guides; the readiness report lists them
as BLOCKED/COMPLETE-BUT-EXTERNALLY-UNVERIFIED rather than hiding them.

## Roadmap

`docs/PRODUCT_ROADMAP.md` (post-acquisition options; none are release
blockers or promises).
