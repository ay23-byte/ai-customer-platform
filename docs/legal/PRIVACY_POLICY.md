# Privacy Policy — DRAFT

> **DRAFT — REQUIRES REVIEW BY QUALIFIED COUNSEL BEFORE USE.**
> Prepared as a starting draft from the implemented product behaviour
> (see docs/COMMERCIAL_READINESS.md). Do not publish, sign, or rely on this
> text until counsel in the relevant jurisdictions has reviewed it.
> Last reviewed against code: 2026-12-25.

## Data we process
- **Account data:** email, display name, password hashes (held by our auth
  provider), workspace memberships and roles.
- **Customer content:** knowledge documents/URLs supplied by Customers;
  conversations and messages between End Users and Customer agents;
  tickets and internal notes.
- **Usage/billing metadata:** token counts, estimated AI costs, subscription
  and invoice records from our payment provider (full card data is held by
  the provider, never by us).
- **Technical data:** truncated IP hashes (audit logs), timestamps, device/
  browser data needed to operate the widget and dashboard.
- **Cookies/local storage:** authentication session (auth provider), widget
  visitor id and conversation id (see COOKIE_POLICY.md).

## Purposes and basis
Operate the service; provide AI answers grounded in Customer knowledge;
escalate to human agents; measure usage and bill subscriptions; secure the
service and audit sensitive actions; comply with legal obligations.

## Sharing
With subprocessors listed in SUBPROCESSORS.md (hosting, database/auth,
AI providers for inference/embeddings, payment provider, email provider
when configured). We do not sell personal data. AI providers receive the
question and retrieved chunks needed to generate an answer.

## Retention
Conversations/knowledge retained until Customer deletion; usage/audit logs
for billing and security for at least 13 months; then deleted or anonymised.
Backups expire per provider schedules.

## Your rights
Access, export (JSON self-export in Profile & Security), correction,
deletion (account/workspace deletion), and objection/restriction where
applicable. Contact [INSERT PRIVACY CONTACT]. You may complain to your
local supervisory authority.

## Security
Encryption in transit; tenant isolation enforced by database row-level
security and application authorisation; audit logging; secrets held
server-side only. See SECURITY_MODEL/SECURITY_OVERVIEW.

## Children
Not directed at children; do not submit children's personal data.
