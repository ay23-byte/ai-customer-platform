// @vitest-environment jsdom
/**
 * TASK 03.23 — page behavior regression tests (mocked API layer).
 *
 * The Inbox test guards the Phase 03 fix: a failed reply send must preserve
 * the draft and surface an error (previously the draft was cleared and the
 * list reloaded with no success check). The Tickets test guards create-form
 * validation (title required, conversation UUID format).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const sendShouldFail = { value: true };
const CONV = { id: 'c1', subject: 'Where is my order?', customer_name: 'Sam Visitor', customer_email: 'sam@example.com', channel: 'widget', status: 'escalated', priority: 'high', assigned_to: null, created_at: '2026-12-20T10:00:00Z', updated_at: '2026-12-20T10:05:00Z' };

vi.mock('../src/lib/api', () => ({
  apiJson: vi.fn((path: string, opts?: any) => {
    if (path.startsWith('/api/conversations')) return Promise.resolve({ items: [CONV], total: 1 });
    if (path.startsWith('/api/messages') && opts?.method === 'POST') {
      return sendShouldFail.value ? Promise.reject(new Error('Network unreachable')) : Promise.resolve({});
    }
    if (path.startsWith('/api/messages')) return Promise.resolve({ items: [{ id: 'm1', sender: 'customer', content: 'Hi, where is my order?', created_at: '2026-12-20T10:00:00Z' }] });
    if (path.startsWith('/api/tickets')) return Promise.resolve({ items: [], total: 0 });
    if (path.startsWith('/api/workspaces')) return Promise.resolve([{ user_id: 'u1', profile: { display_name: 'Agent One', email: 'a@example.com' }, role: 'agent' }]);
    return Promise.resolve({});
  }),
  asArray: (d: any) => (Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : []),
  getWorkspaceId: () => 'ws-1',
  setWorkspaceId: () => {},
  apiFetch: vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })),
}));

import InboxView from '../src/components/Inbox';
import Tickets from '../src/components/Tickets';

afterEach(() => cleanup());

beforeEach(() => {
  sendShouldFail.value = true;
  (window.HTMLElement.prototype as any).scrollIntoView = vi.fn();
});

describe('Inbox reply flow (03.5)', () => {
  it('preserves the draft and shows an error when sending fails', async () => {
    render(<InboxView />);
    expect((await screen.findAllByText('Where is my order?')).length).toBeGreaterThan(0);
    const box = (await screen.findAllByLabelText('Reply to customer'))[0] as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Your order ships tomorrow.' } });
    // Limit accessibility-tree lookup to the reply form (jsdom can
    // be slow traversing the whole Inbox with its responsive duplicate pane).
    const form = box.closest('form')!;
    fireEvent.click(within(form).getByRole('button', { name: 'Send' }));
    const error = await screen.findByText(/Your draft is preserved/);
    expect(error.closest('[role=alert]')).not.toBeNull();
    expect((box as HTMLTextAreaElement).value).toBe('Your order ships tomorrow.');
  });

  it('clears the draft only after the server confirms success', async () => {
    sendShouldFail.value = false;
    render(<InboxView />);
    expect((await screen.findAllByText('Where is my order?')).length).toBeGreaterThan(0);
    const box = (await screen.findAllByLabelText('Reply to customer'))[0] as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'All sorted — thank you.' } });
    // Limit accessibility-tree lookup to the reply form (jsdom can
    // be slow traversing the whole Inbox with its responsive duplicate pane).
    const form = box.closest('form')!;
    fireEvent.click(within(form).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Tickets create validation (03.6)', () => {
  it('requires a title and a valid conversation UUID', async () => {
    render(<Tickets />);
    fireEvent.click(await screen.findByRole('button', { name: /New ticket/i }));
    // Submit with empty title → validation error, modal stays open.
    fireEvent.click(screen.getByRole('button', { name: 'Create ticket' }));
    expect(await screen.findByText(/Title is required/)).toBeTruthy();
    // Title present but malformed UUID → UUID error (no API write attempted).
    const titleInput = screen.getByPlaceholderText(/Damaged item/i);
    fireEvent.change(titleInput, { target: { value: 'Replacement requested' } });
    fireEvent.change(screen.getByPlaceholderText('xxxxxxxx-xxxx-…'), { target: { value: 'not-a-uuid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create ticket' }));
    expect((await screen.findAllByText(/valid UUID/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
