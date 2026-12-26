import { sha256Hex } from './credentials.js';

// Secure incoming-webhook framework (TASK 05.6). Connectors supply
// verifyIncoming + handleIncoming; this module supplies the parts every
// receiver needs: signature verification happens in the handler before
// parsing trust is assumed, and every event is ledgered in
// `incoming_events` with insert-first dedupe so provider retries are safe.

const sanitizeError = (e) => String(e?.message || e || 'processing failed').replace(/\s+/g, ' ').slice(0, 300);

export function unsupportedError(message = 'unsupported event') {
  const e = new Error(message);
  e.code = 'unsupported';
  return e;
}

/**
 * Record + process one external event exactly once.
 * process() may throw unsupportedError (ledgered as unsupported) or any
 * other error (ledgered as failed; returned, not thrown, so one bad event
 * in a batch does not sink the rest).
 */
export async function recordIncomingEvent(db, { connector, workspaceId, externalEventId, eventType = null, rawBody = '', process }) {
  const payloadHash = sha256Hex(typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody ?? {}));
  const { data: row, error } = await db.from('incoming_events').insert({
    connector, workspace_id: workspaceId, external_event_id: String(externalEventId).slice(0, 300),
    event_type: eventType ? String(eventType).slice(0, 120) : null,
    status: 'received', payload_hash: payloadHash,
  }).select().maybeSingle();
  if (error) {
    const code = error.code || '';
    if (code === '23505' || /duplicate|unique/i.test(error.message || '')) {
      return { duplicate: true, ok: true, outcome: 'duplicate' };
    }
    throw error;
  }
  try {
    const result = await process();
    const { error: uerr } = await db.from('incoming_events').update({ status: 'processed' }).eq('id', row.id);
    if (uerr) throw uerr;
    return { duplicate: false, ok: true, outcome: 'processed', result, record: row };
  } catch (e) {
    const unsupported = e.code === 'unsupported';
    await db.from('incoming_events').update({
      status: unsupported ? 'unsupported' : 'failed',
      error: sanitizeError(e),
    }).eq('id', row.id);
    return { duplicate: false, ok: false, outcome: unsupported ? 'unsupported' : 'failed', error: e, record: row };
  }
}
