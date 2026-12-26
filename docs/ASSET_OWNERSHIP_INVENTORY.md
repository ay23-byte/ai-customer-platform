# Asset Ownership & License Inventory — ResolveAI (Phase 08.16)

Purpose: distinguish original project assets from third-party material so a
buyer (and the seller's counsel) can see exactly what is being transferred
and what obligations travel with it. **No ownership of third-party IP is
claimed. No licence is selected on the owner's behalf in this document.**

## A. Original project assets (created for ResolveAI)

| Asset | Location | Notes |
|---|---|---|
| Application source (SPA, API handlers, workers) | `src/`, `api/`, `scripts/`, `public/widget.js` | Original code written for this product across Phases 01–08 |
| Database migrations + demo seed | `supabase/migrations/`, `supabase/demo/` | Original SQL |
| Tests & eval datasets | `tests/`, `e2e/`, `evals/` | Original; eval cases authored for the product |
| Documentation | `docs/`, `README.md`, `CHANGELOG.md` | Original writing |
| Marketing site (source) | `marketing/` | Original HTML/CSS/JS; fonts loaded from Google Fonts at runtime (see B) |
| Brand mark usage | inline SVG in `marketing/index.html`, app favicon assets under `public/` | Simple geometric mark created for the product; domain/trademark status unconfirmed (flag F-08-04) |

## B. Third-party materials (not owned by the project)

| Material | Source | Licence posture |
|---|---|---|
| npm dependencies (395 components incl. transitive) | npm registry via `package-lock.json` | MIT/ISC/BSD/Apache-2.0 dominant; full list in `THIRD_PARTY_NOTICES.md` + `docs/LICENSE_INVENTORY.md` + SBOM |
| `jszip` (transitive, via mammoth) | npm | Dual **MIT OR GPL-3.0-or-later** — redistribute under MIT (record this choice) |
| One CC-BY-4.0 component (see notices) | npm | Attribution required — provided in `THIRD_PARTY_NOTICES.md` |
| BlueOak-1.0.0 components (6) | npm | Model-code licence; retain notices |
| Fonts (Inter, Sora) | Google Fonts CDN at runtime | SIL Open Font License (upstream); not bundled in repo |
| Icons | `lucide-react` (ISC) | Retain notices |
| Supabase / Stripe / AI provider platforms | SaaS | Governed by their terms; no assets transferred |
| `pgvector`, PostgreSQL | PostgreSQL ecosystem | PostgreSQL-style licence (upstream); server-side only, not redistributed |

Redistribution obligations: MIT/BSD/ISC require retaining copyright +
licence text (per-package `LICENSE` files + `THIRD_PARTY_NOTICES.md` /
SBOM in this package satisfy inventory; keep them with any archive).
Apache-2.0 components require retaining `NOTICE` files where present.

## C. Unclear / decision-needed items (owner + counsel)

| ID | Item | Required decision |
|---|---|---|
| F-08-01 | **No LICENSE file exists for the application itself.** | Owner (with qualified legal counsel) must choose terms — e.g. proprietary source-sale licence vs an OSS licence — before listing/transfer. This package deliberately does not choose. |
| F-08-02 | Commercial eligibility for any sale (age/guardian consent where required, marketplace rules, tax registration). | Authorised adult/guardian + counsel review before any listing, agreement or payment step. Nothing here pre-empts it. |
| F-08-03 | Dual-licensed `jszip` | Record MIT election (noted above) in the transfer paperwork. |
| F-08-04 | Domain name / trademark status of "ResolveAI" | Confirm ownership/registrability before assigning brand value; no valuation is asserted in this package. |
| F-08-05 | Any asset in `marketing/` screenshots dir / `public/` images contributed by third parties | None identified in the Phase 08 scan (all visuals are CSS/SVG generated in-repo); re-confirm at transfer if the owner adds assets later. |

## D. What is NOT part of the transferable assets

Personal accounts (GitHub, Supabase, Stripe, AI providers, email), private
credentials/keys, third-party SaaS subscriptions, personal payment
accounts, and any real customer data (none exists in this repo). See
`docs/OWNERSHIP_TRANSFER.md` for the operational handover sequence.
