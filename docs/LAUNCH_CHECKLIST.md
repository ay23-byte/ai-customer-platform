# ResolveAI — Launch Checklist (P5-005 / P5-006)

Everything here requires human authorization, credentials, or accounts that
do not exist in the engineering sandbox. Nothing below has been submitted.

## Before any public launch (hard gates)

- [ ] Supabase staging + production projects; migrations applied; RLS
      isolation script executed and recorded (`COMMERCIAL_READINESS` P1-004).
- [ ] AI provider production account + keys; live eval run recorded
      (`AI_EVALUATION_REPORT`); spend caps set at provider.
- [ ] Stripe live activation: products/prices, tax configuration, webhook
      endpoint; sandbox end-to-end checkout recorded first.
- [ ] SMTP provider configured (auth mail, invites, escalation notices).
- [ ] Load test on staging (PERFORMANCE_REPORT plan) + backup restore test.
- [ ] Legal drafts reviewed by qualified counsel (`docs/legal/`).
- [ ] Durable rate limiting (Redis/Upstash) + CSP + malware scanning decision
      (SECURITY_AUDIT open mediums) — fix or formally risk-accept.
- [ ] Dependency/license audit (`npm audit`, license list) archived.

## Marketing website (P5-001) — to build

Pages: Home, Features, Live demo (sandbox workspace, clearly labeled),
Use cases (e-commerce, SaaS, education, agencies), Pricing (only validated
prices), Documentation index, FAQ, Contact. Rules: no fabricated
testimonials, customer counts, or performance statistics; screenshots from
the real app only. The current deployment is the authenticated app shell.

## Marketplace / launch assets (P5-005) — to prepare (not submitted)

- AppSumo: tier mapping to PLANS, deal terms, support SLA statement.
- Product Hunt: tagline, gallery (real screenshots/GIFs of widget + inbox),
  first-comment draft, launch-day staffing plan.
- CodeCanyon: only if licensing model permits (self-host ZIP needs the
  standalone-server packaging from DEPLOYMENT_GUIDE — not yet built).
- Direct SaaS: pricing page copy from BILLING_GUIDE + COST_ANALYSIS.
- Assets: 3–5 screenshots (dashboard, knowledge, playground w/ citation,
  inbox/ticket, widget customization), 60–90s demo script, FAQ doc
  (USER_GUIDE), installation guide (DEPLOYMENT_GUIDE).

## Pilot program (P5-006) — 5–10 businesses

Cohort: 2 e-commerce, 2 SaaS, 1 education, 1 support agency (+ alternates).
Instrument per pilot: onboarding completion time, first grounded answer
time-to-value, escalation precision (sampled human review), widget install
success, support response SLA. Feedback: in-app Tickets + a structured
weekly form (onboarding / accuracy / install / reliability / pricing /
satisfaction 1–5 + free text). Weekly triage into IMPLEMENTATION_LEDGER;
no pilot results published without written consent.

## Final acceptance scenario (mission §6)

Executable only on staging with two real accounts. Runner assets ready:
`supabase/tests/rls_isolation.sql`, `scripts/eval-runner.mjs`,
`evals/cases.jsonl`, CI. Steps involving payments need Stripe test mode +
CLI webhook forwarding. Record evidence (JSON outputs, screenshots, audit
log excerpts) in a dated evidence folder when run — never fabricate.
