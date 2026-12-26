# Acquisition Handover Framework — ResolveAI (Phase 08.18)

Draft framework for a source-code acquisition. **This document is not a
contract and asserts no legal terms.** Any sale agreement, IP assignment or
exclusivity arrangement requires review by the authorised adult owner (and
guardian where applicable) and qualified legal counsel before execution.
Nothing in Phase 08 creates accounts, listings, payments or transfers.

## Transferable deliverables (when formally agreed)

| # | Deliverable | Form in this package |
|---|---|---|
| 1 | Original source code (app, API, workers, widget, marketing site) | Repo + `ResolveAI-v1.0.0` archive (checksum in `docs/marketplace/PACKAGE_MANIFEST.md`) |
| 2 | Repository history | As agreed (git history travels with the repo if transferred; otherwise the archive is the record) |
| 3 | Database migrations + demo seed | `supabase/migrations/` 0001–0011, `supabase/demo/` |
| 4 | Documentation set | `docs/` (spec, manuals, handover, API, TDD, ledgers) |
| 5 | Automated tests + CI | `tests/`, `e2e/`, `.github/workflows/` |
| 6 | Deployment assets | Dockerfile, compose, `vercel.json`, install/backup scripts |
| 7 | Marketing website source | `marketing/` (brand value subject to F-08-04 confirmation) |
| 8 | Demonstration materials | Demo seed SQL, marketing interactive demo, `docs/DEMO.md`, video production package (recording pending) |
| 9 | Due-diligence evidence | Test reports, SBOM/notices, security reports, rehearsal evidence JSONs |

## Explicitly NOT transferable automatically

- Personal accounts (GitHub, Supabase, Stripe, AI/email providers) — buyer
  creates their own; nothing to "hand over" except documented setup.
- Private credentials/secrets (none exist in the package by design).
- Third-party SaaS subscriptions or non-transferable licences.
- Personal payment accounts / banking details.
- Real customer information (none exists; demo data is fictional).
- Domain/trademark rights *unless/until* ownership is confirmed and
  separately assigned (flag F-08-04).

## Draft deliverables checklist (for counsel/owner to formalise)

- [ ] Licence/terms selected by owner with counsel (flag F-08-01) — recorded licence file added to the archive
- [ ] Final archive SHA-256 verified by both parties (`sha256sum -c`)
- [ ] Clean-room install by buyer from docs only (`docs/CLEAN_INSTALL_VERIFICATION.md` pattern)
- [ ] Buyer provisions own Supabase/AI/Stripe accounts; env set per `docs/BUYER_INSTALLATION_GUIDE.md`
- [ ] Smoke checklist passed on buyer infrastructure (guide §9)
- [ ] BLOCKED items either accepted as-is or scheduled (readiness report)
- [ ] Credential rotation: any seller-side keys ever used are revoked; buyer starts with fresh keys
- [ ] Access revocation: seller collaborator access removed post-transfer
- [ ] Domain/brand review completed (F-08-04)
- [ ] Commercial eligibility confirmed (F-08-02) before any payment/listing step

## Valuation posture

No valuation, revenue multiple or sale outcome is asserted or implied.
The product is **pre-revenue** with no customers; materials state this
plainly (`docs/PRODUCT_SPECIFICATION.md`, `docs/marketplace/BUYER_FAQ.md`).
Price discovery is a commercial negotiation for the authorised owner.
