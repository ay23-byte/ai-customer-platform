# Product Roadmap — Post-Acquisition Options (Phase 08.25)

Optional enhancements for a future owner. **None of these are release
blockers, commitments, or shipped claims.** Ordered by buyer-value-per-effort
as engineering judgement, not promises.

## Existing functionality (1.0.0, for contrast)

Core support loop (knowledge → cited answers → escalation → tickets),
widgets, analytics, usage/billing, REST API/webhooks, 8 connectors,
workers, multi-tenant RBAC — see `docs/PRODUCT_SPECIFICATION.md` status split.

## Planned enhancements (candidate backlog)

| Item | Sketch | Depends on |
|---|---|---|
| Hosted verification sprint | Run BLOCKED items on staging: browsers, Docker, live providers/Stripe/SMTP/connectors, CWV | Operator accounts/keys |
| Stronger retrieval evaluation | Larger labelled eval sets per language/domain; live-model eval harness in CI (nightly, key-gated) | Provider keys |
| Advanced reporting | Custom date ranges saved views, per-agent quality trends, scheduled email digests | Existing analytics |
| Knowledge sync improvements | Shopify/WooCommerce/WordPress incremental sync polish, change-detection, source health alerts | Connector live verification first |
| Additional communication connectors | e.g. Telegram/Discord/Zendesk-class helpdesks via the same registry pattern | Per-connector authorisation + credentials |
| Enterprise identity | Google/Microsoft SSO, SAML/OIDC, SCIM provisioning | Hosted Supabase auth configuration |
| Capacity hardening | Load-test on staging with seeded data, connection pooling tuning, edge caching for widget bootstrap | Staging environment |
| Accessibility completion | Browser axe pass + screen-reader testing, remediation to WCAG 2.2 AA | Browser-capable environment |
| Native mobile apps | Companion inbox/agent mobile clients reusing the REST API | API stability |
| Organisation customisation | White-label themes per workspace, custom domains for widget | Existing widget settings |

## Unverified concepts (explicitly not planned commitments)

Anything beyond the shipped provider abstraction (e.g. voice channels,
autonomous ticket resolution, CRM-native round-tripping) is a concept
only — no code, estimates or timelines exist for it in this package.

## Guidance

Freeze 1.0.0 as the transferable baseline. Sequence: (1) hosted
verification sprint, (2) accessibility + screenshot/video capture,
(3) retrieval-eval depth, then feature work. Re-run the full acceptance
battery (`scripts/acceptance-run.sh`) after every change set.
