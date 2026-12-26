# Data Retention Policy (Phase 06.19)

Default behaviour of the shipped code, plus the operator runbook for the
classes that need scheduled care. "Enforced" = code deletes/expires it;
"Runbook" = operator must schedule it (SQL/job) — no purge job ships by
default, deliberately, so buyers can map it to their own legal duties.

| Data class | Retention | Mechanism |
|---|---|---|
| Conversations, messages, tickets | Until workspace hard-delete | Enforced by FK cascade on workspace deletion; archived workspaces retain data until hard-deleted (grace period is an operator choice) |
| Knowledge sources + chunks | Until source/workspace deletion; failed reindex keeps last good version | Enforced (versioned indexing, Phase 04) |
| Visitor leads (name/email in widget goals) | With the conversation | Enforced by cascade; export before workspace deletion if needed |
| Audit logs | Security record — recommend ≥ 12 months, then purge | **Runbook**: scheduled `DELETE … WHERE created_at < now() - interval` per your policy; IP is hashed at write time |
| Usage events / AI observability | Billing/analytics history | **Runbook**: purge older than your reporting window if desired |
| Email deliveries (incl. stored rendered body) | Audit/replay copy — recommend ≥ 90 days, then purge bodies | **Runbook**; mock transport sends nothing, so bodies are the only copy |
| Webhook deliveries / outbox / dead-letters | Delivered rows are the replay ledger | **Runbook**: purge delivered rows older than ~90 days; keep dead-letters until resolved |
| Incoming events (dedupe ledger) | Must outlive provider retry windows | **Runbook**: purge after ≥ 30 days; purging early re-opens duplicate ingestion |
| Processed Stripe events | Idempotency ledger | Retain long-term (small); safe to keep indefinitely |
| Subscriptions / invoices | Financial records | Retain per your jurisdiction's accounting duties; **export before deleting a workspace** |
| API keys (hashes) | Until revoked/expired | Enforced: revoked/expired keys are refused at auth time |
| Invite tokens (hashes) | 7-day expiry; accepted/cancelled retained as history | Enforced at redemption; purge runbook optional |
| Rate-limit counters | Window-scoped | Expire by window logic; periodic cleanup runbook optional |
| Backups | Per BACKUP_AND_RECOVERY.md | **Runbook**: weekly full + continuous/daily WAL, restore drills quarterly |
| Account data on deletion | Profiles cascade from auth user delete | Enforced (`DELETE /api/me`, sole-owner guard first) |

## Guidance

- **Never** shorten dedupe-ledger retention (incoming_events, processed
  webhook events, outbox) below provider retry horizons (Stripe retries
  for days; WhatsApp/Slack similar) — duplicates are worse than storage.
- Email bodies and audit logs are the two classes most likely to need
  jurisdiction-driven shortening; both are single-table purges.
- Test every purge on a restored backup first (BACKUP_AND_RECOVERY.md).
- Document your chosen periods in your own privacy notice; this file is
  the technical default, not legal advice.
