# ResolveAI — Security Overview (public summary)

This is a customer-facing summary of docs/SECURITY_MODEL.md and
docs/SECURITY_AUDIT.md. It makes no certification claims (no SOC 2 / ISO /
GDPR certification is claimed).

- **Tenant isolation:** every business has an isolated workspace; database
  row-level security plus server-side membership checks ensure one business
  cannot read another's data.
- **Access control:** role-based permissions (owner/admin/agent/analyst/viewer);
  sensitive actions are audit-logged.
- **Data protection:** encryption in transit (TLS); secrets server-side only;
  payment card data handled by Stripe, never stored by us.
- **AI safety:** answers grounded in your knowledge with citations; unsupported
  questions escalate to humans; documents are treated as untrusted data.
- **Your controls:** export your data (JSON) or delete your workspace/account
  at any time from Profile & Security.
- **Reporting:** security concerns to [INSERT SECURITY CONTACT] — coordinated
  disclosure appreciated; please do not access other tenants' data.
