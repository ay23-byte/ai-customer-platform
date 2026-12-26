# Ownership Transfer Checklist — ResolveAI Source-Code Sale

For seller and buyer. Complete in order; tick off with dates/initials.
Nothing here authorises submitting listings or transferring assets —
those steps happen only under explicit written instruction of the seller.

## 1. Pre-listing (seller)

- [ ] Decide licence terms for the codebase (the repo currently has **no
      LICENSE file** — add one before listing; the draft sale terms in
      `docs/marketplace/SALE_TERMS.md` assume a buyer licence/supply
      agreement is executed at sale, not an open-source release).
- [ ] Scan git history for secrets/credentials; rotate anything found.
- [ ] Capture genuine screenshots (`marketing/capture-screenshots.mjs`)
      from a seeded staging workspace; replace labelled previews if used.
- [ ] Run the full verification suite one final time and attach results:
      `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`,
      `python3 scripts/verify-postgres.py`, `npm audit --audit-level=high`.
- [ ] Build the release archive: `./scripts/package-release.sh`
      (verify no `.env` files inside; record SHA-256).
- [ ] Confirm disclosures in `docs/marketplace/LISTING.md` are accurate
      (pre-revenue; credential-gated verifications listed honestly).

## 2. Repository transfer

- [ ] Transfer GitHub repository to buyer's account/org (Settings →
      Transfer ownership) **or** deliver the verified release archive +
      a fresh `git push --mirror` endpoint, per sale terms.
- [ ] Confirm branch protections/CI runs on the default branch after transfer.
- [ ] Update documentation links that hard-code the old repo path
      (e.g. `marketing/index.html` docs links) to the new location.

## 3. Accounts the buyer must create fresh (do NOT transfer seller keys)

- [ ] **Supabase** — new project (or transferred project with all keys
      rotated). Apply migrations 0001–0005; configure Auth + SMTP.
- [ ] **Stripe** — buyer's own account; create products/prices/webhook
      endpoint per `ADMIN_MANUAL.md` §3. Never hand over live secret keys.
- [ ] **AI provider(s)** — buyer's own API keys (OpenAI/Anthropic/Gemini
      or compatible endpoint).
- [ ] **Hosting** — Vercel project or Docker host; set env per `.env.example`.
- [ ] **Domain/DNS** — transfer or register; set `APP_URL` accordingly.
- [ ] Rotate **every** credential that ever touched the old deployment
      (Supabase service role, AI keys, Stripe restricted keys, webhook
      secrets, SMTP passwords).

## 4. Handover data room (deliverables)

- [ ] This repository / release archive (SHA-256 recorded).
- [ ] `docs/SALE_READINESS_LEDGER.md` + `docs/FINAL_PRODUCTION_LEDGER.md`.
- [ ] `docs/marketplace/` listing + due-diligence pack.
- [ ] Test evidence (CI links, harness output, audit results).
- [ ] Known limitations & open blockers (`docs/KNOWN_LIMITATIONS.md`).
- [ ] Third-party expense/operating-cost notes (`docs/COST_ANALYSIS.md`).
- [ ] Administrator + deployment manuals; troubleshooting guide.

## 5. Post-transfer acceptance (buyer, within first week)

- [ ] `./scripts/install.sh` succeeds on a clean machine.
- [ ] Migrations apply cleanly; `verify-postgres.py` passes.
- [ ] Smoke tests in `ADMIN_MANUAL.md` §7 pass end-to-end.
- [ ] Marketing site deployed with real contact email + legal pages
      completed by counsel (bracketed fields in `marketing/privacy.html`,
      `marketing/terms.html`).
- [ ] Commercial terms (pricing) confirmed against real costs before
      enabling paid plans (`docs/COST_ANALYSIS.md`).

## 6. Legal/commercial close-out

- [ ] Sale agreement signed (escrow/payment method per marketplace terms).
- [ ] IP assignment WHOIS/domain records updated where applicable.
- [ ] Seller removes access to buyer systems; buyer revokes seller sessions.
- [ ] Retain transfer records (dates, archive hash, repo commit) per
      counsel's advice.

---

## Phase 08 update (2026-12-26) — security handover sequence

The 1.0.0 package is prepared for transfer as documented in
`docs/ACQUISITION_HANDOVER.md`. Operational sequence once a sale is
formally agreed and authorised (owner + counsel review first — see flags
F-08-01/F-08-02 in `docs/ASSET_OWNERSHIP_INVENTORY.md`):

1. **Verify the archive:** `sha256sum -c CHECKSUMS.sha256` against the
   delivered `ResolveAI-v1.0.0` artefacts; confirm the manifest commit.
2. **Repository/source handover:** transfer the repository (or deliver the
   verified archive) per the signed agreement; preserve git history if agreed.
3. **Buyer-controlled environment:** buyer provisions their own Supabase,
   AI, Stripe, SMTP and domain accounts; seller credentials are never
   transferred.
4. **Credential rotation & revocation:** buyer issues fresh keys from day
   one; any seller-side test keys are revoked; seller collaborator access
   to transferred repos/hosts is removed on completion.
5. **Domain/brand review:** confirm domain ownership/registrar transfer
   and trademark status separately (F-08-04) — code transfer does not
   automatically convey them.
6. **Licence obligations travel with the code:** retain
   `THIRD_PARTY_NOTICES.md`, the SBOM and per-package notices; record the
   `jszip` MIT election (F-08-03); application licence per owner's
   counsel-selected terms (F-08-01).
7. **Migration & verification:** buyer applies migrations 0001–0012 in
   their database, runs the buyer install guide + smoke checklist, and
   schedules the hosted-verification items listed as BLOCKED in
   `docs/PHASE_08_LEDGER.md` §6.
8. **Documentation delivery:** this docs set + release archive manifest.

No accounts, repositories, credentials or ownership are transferred by
this development phase itself.
