# ResolveAI — Acquisition Presentation Outline (Phase 08.21)

Slide-ready outline for an authorised presenter. Honesty rules: **pre-revenue;
no customers/revenue/testimonials; screenshots pending browser capture**
(use the live demo or seeded workspace on screen instead of images);
simulated interactions labelled as such.

1. **Title** — ResolveAI · AI customer support, grounded in your knowledge ·
   source-code acquisition · (presenter/owner details added at presentation time)
2. **The problem** — repetitive support questions; generic bots hallucinate;
   enterprise tools are heavyweight. (No statistics invented — frame qualitatively.)
3. **The product** — knowledge-trained agent + cited answers + human escalation
   (widget → inbox → ticket loop diagram from `docs/DEVELOPER_HANDOVER.md`).
4. **Live walk-through (preferred over screenshots)** — seeded demo:
   Playground grounded answer → unsupported question escalation → inbox reply →
   ticket resolved → widget snippet on a test page. (`docs/DEMO.md`)
5. **Functionality map** — workspaces/RBAC, agents, knowledge pipeline,
   tickets, analytics, usage/billing, REST API + webhooks. Mark each
   "verified in deterministic scope" vs "live-verification pending".
6. **Technical architecture** — SPA → Node API → Supabase (PG+pgvector);
   workers; provider abstraction. (Diagram: developer handover.)
7. **Security & testing evidence** — RLS isolation 107/107 on real PostgreSQL;
   388 tests; coverage 85% (critical backend); Phase 06 audit 0 Critical/High;
   `npm audit` high = 0. No certifications claimed.
8. **Deployment & operations** — Vercel / Docker / standalone Node; Supabase
   required; one-command local setup; health/readiness probes.
9. **Operating requirements** — cost-model variables (`docs/OPERATING_COST_MODEL.md`);
   keyless degraded mode; mandatory vs optional services.
10. **Transferable deliverables** — archive + checksum workflow, docs set,
    tests/CI, demo seed, SBOM/notices; explicitly excluded: personal accounts,
    credentials, third-party subscriptions (`docs/ACQUISITION_HANDOVER.md`).
11. **Known limitations & pending verification** — BLOCKED list summarised
    (browsers/Docker/hosted/live providers); licence decision F-08-01.
12. **Roadmap** — post-acquisition options (`docs/PRODUCT_ROADMAP.md`), clearly
    separated from shipped capability.
13. **Next steps** — owner/legal review → buyer clean-room install → staging
    smoke → formal agreement via counsel. No terms are offered on-slide.

Presenter notes: never quote customers/revenue/valuations; if asked about
traction, answer per `docs/marketplace/BUYER_FAQ.md` (pre-revenue).
