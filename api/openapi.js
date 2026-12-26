import { handleCors, sendJson, sendError } from './_lib/http.js';
import { buildOpenApiSpec } from './_lib/integrations/openapi.js';

// GET /api/openapi — machine-readable description of the public REST API.
export default async function handler(req, res) {
  if (handleCors(req, res)) return;
  try {
    if (req.method !== 'GET') return sendJson(res, 405, { error: { code: 'method_not_allowed', message: 'Method not allowed' } });
    return sendJson(res, 200, buildOpenApiSpec());
  } catch (e) { sendError(res, e); }
}
