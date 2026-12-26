// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import App from '../src/App';

const authMount = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/auth', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => { authMount(); return children; },
}));
vi.mock('../src/lib/auth-state', () => ({
  useAuth: () => ({ configured: false, loading: false, user: null }),
}));

afterEach(() => {
  cleanup();
  authMount.mockClear();
  window.history.replaceState({}, '', '/');
});

it('shows an explicitly synthetic preview without mounting authentication or making API calls', async () => {
  window.history.replaceState({}, '', '/?preview=demo');
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  try {
    render(<App />);
    expect(await screen.findByText(/synthetic sample data for evaluation/i)).toBeInTheDocument();
    expect(screen.getByText('Refund policy for unused items')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try the AI playground/i })).not.toBeInTheDocument();
    expect(authMount).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { fetchSpy.mockRestore(); }
});

it('does not unlock an ordinary protected route', () => {
  window.history.replaceState({}, '', '/?view=knowledge');
  render(<App />);
  expect(screen.getByText('Authentication is not configured')).toBeInTheDocument();
  expect(authMount).toHaveBeenCalled();
});

it('does not intercept password recovery', () => {
  window.history.replaceState({}, '', '/?preview=demo&reset=1');
  render(<App />);
  expect(authMount).toHaveBeenCalled();
  expect(screen.queryByText(/synthetic sample data for evaluation/i)).not.toBeInTheDocument();
});
