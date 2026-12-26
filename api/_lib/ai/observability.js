import { randomUUID } from 'node:crypto';

// ---------------------------------------------------------------------------
// AI observability (TASK 04.18): structured, privacy-conscious event logs.
// Serverless-friendly (single-line JSON to stdout; platform log sinks ingest
// it). ONLY allow-listed fields are emitted — message content, questions,
// answers, documents, credentials and personal data can never reach logs,
// even if a caller passes them by mistake.
// ---------------------------------------------------------------------------

export function newCorrelationId() {
  return randomUUID();
}

// Fields safe to log: identifiers, provider/model names, categories,
// reasons, scores, counts and durations. Anything else is dropped.
const SAFE_KEYS = new Set([
  'event', 'correlation_id', 'workspace_id', 'conversation_id', 'ticket_id',
  'job_id', 'source_id', 'agent_id', 'provider', 'model', 'category',
  'reason', 'status', 'escalated', 'ticket_failed', 'fallback_used',
  'streaming', 'mode', 'kind', 'duration_ms', 'retrieval_ms', 'embed_ms',
  'chunks_count', 'sub_queries', 'groundedness', 'lexical', 'numeric',
  'unsupported_numbers', 'numbers_checked', 'attempts', 'attempt',
  'prompt_tokens', 'completion_tokens', 'embedding_status', 'source',
  'flagged', 'patterns', 'reserved', 'settled', 'released', 'deduped',
  'doc_version', 'detail',
]);

export function sanitizeLogFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) {
    if (!SAFE_KEYS.has(k)) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 160);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = v.map((x) => String(x).slice(0, 32)).slice(0, 8);
    // objects/other types are dropped deliberately
  }
  return out;
}

/** Emit one structured event. `sink` defaults to console.log; tests inject a
 * collector. Returns the sanitized record (handy for assertions). */
export function logAiEvent(event, fields = {}, sink = null) {
  const record = { ts: new Date().toISOString(), ...sanitizeLogFields({ ...fields, event }) };
  const emit = sink || ((line) => console.log(line));
  try { emit(JSON.stringify(record)); } catch { /* logging must never break a turn */ }
  return record;
}
