# Draft Sale Terms — ResolveAI Source-Code Acquisition

> **DRAFT — REQUIRES QUALIFIED LEGAL REVIEW.** This document is a
> starting outline prepared for the data room. It is not legal advice
> and must be reviewed/adapted by qualified counsel in the relevant
> jurisdictions before any transaction.

## 1. Assets sold ("the Assets")

The complete ResolveAI codebase as identified by repository commit /
release-archive SHA-256 recorded at closing, comprising: frontend and
backend source code, database schema and migrations, marketing website,
documentation set, test suites and CI configuration, and brand assets
created for the project.

## 2. Exclusions

Seller credentials, API keys, hosted accounts (Supabase, Stripe, AI
providers, hosting), customer data (none exists at sale), and any
third-party services are **not** transferred. Buyer provisions its own.

## 3. Intellectual property

Seller assigns to Buyer all right, title and interest in the Assets,
including copyright in original code/content, effective on closing and
payment. Third-party components remain under their licences
(`docs/LICENSE_INVENTORY.md`); Buyer receives the benefit of the
seller's rights only. [Counsel: confirm moral-rights/waiver language
for applicable jurisdictions; decide moral-rights treatment.]

## 4. Licence choice for the code itself

Option A (seller to select): full assignment under §3 with no retained
rights except [optional: portfolio-showcase right].
Option B: exclusive, perpetual, worldwide licence [terms to be drafted].
**The repository intentionally ships without a LICENSE file until the
seller selects terms here with counsel.**

## 5. Representations (seller)

- Seller has the right to sell the Assets.
- To seller's knowledge, the Assets do not infringe third-party IP
  (no proprietary competitor code/assets are included).
- **No revenue, customer, or performance representations are made.**
  The product is pre-revenue; verification status is as documented in
  `docs/SALE_READINESS_LEDGER.md` and `docs/KNOWN_LIMITATIONS.md`.

## 6. "As-is" and limitation

Assets provided "as is" without warranties beyond §5, to the maximum
extent permitted by law. [Counsel: liability caps, exclusions,
indemnities, tax allocation, governing law, dispute resolution.]

## 7. Closing mechanics

Transfer via [GitHub repository transfer / verified archive delivery]
against payment via [marketplace escrow / agreed method]. Seller to
revoke access and rotate any shared credentials at closing; buyer
acknowledges receipt inventory per `docs/OWNERSHIP_TRANSFER.md`.

## 8. Support / transition

[Seller to state: none, or time-boxed async Q&A window with scope.]

---

Prepared as a draft data-room document. **Requires qualified legal
review before use.** Bracketed items and Options A/B must be resolved
by seller's counsel.
