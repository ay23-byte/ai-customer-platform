import { test, expect } from '@playwright/test';
import { e2eUser, e2eUser2, supabaseToken, apiGet, createWorkspace } from './helpers';

/**
 * FINAL-006 cross-tenant denial at the API layer (staging).
 * User 2 must never reach user 1's workspace data, whether by listing,
 * by guessing the workspace id, or via the public widget config surface.
 */

test.describe('cross-tenant isolation (staging API)', () => {
  test('second account is denied access to first account\'s workspace', async () => {
    const token1 = await supabaseToken(e2eUser().email, e2eUser().password);
    const token2 = await supabaseToken(e2eUser2().email, e2eUser2().password);

    const ws1 = await createWorkspace(token1, `e2e-isolation-${Date.now()}`);

    // Owner can read own agents list (may be empty, but must succeed).
    const own = await apiGet(token1, '/api/agents', ws1);
    expect(own.status).toBe(200);

    // Intruder with a guessed/known X-Workspace-Id is denied (401/403/404),
    // and the response must not contain a successful agents payload.
    const intruder = await apiGet(token2, '/api/agents', ws1);
    expect([401, 403, 404]).toContain(intruder.status);
    const body = await intruder.text();
    expect(body).not.toContain('agents');

    // Intruder's own workspace list must not include user 1's workspace.
    const listRes = await apiGet(token2, '/api/workspaces');
    expect(listRes.status).toBe(200);
    const listBody = await listRes.text();
    expect(listBody).not.toContain(ws1);
  });

  test('unauthenticated API calls are rejected', async () => {
    const base = process.env.E2E_BASE_URL;
    const res = await fetch(`${base}/api/agents`);
    expect([401, 403]).toContain(res.status);
  });
});
