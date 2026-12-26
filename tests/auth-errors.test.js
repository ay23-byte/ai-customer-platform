import { describe, it, expect } from 'vitest';
import { friendlyAuthError, FriendlyAuthException } from '../src/lib/auth-errors.ts';

describe('friendlyAuthError', () => {
  it('maps invalid credentials (no account-enumeration detail)', () => {
    const f = friendlyAuthError({ message: 'Invalid login credentials', code: 'invalid_credentials' });
    expect(f.code).toBe('invalid_credentials');
    expect(f.message).toMatch(/Incorrect email or password/);
  });
  it('maps unconfirmed email distinctly (drives resend UI)', () => {
    const f = friendlyAuthError({ message: 'Email not confirmed', code: 'email_not_confirmed' });
    expect(f.code).toBe('email_not_confirmed');
    expect(f.message).toMatch(/verify your email/i);
  });
  it('maps duplicates and weak passwords', () => {
    expect(friendlyAuthError({ message: 'User already registered', code: 'user_already_exists' }).code).toBe('already_registered');
    expect(friendlyAuthError({ message: 'Password should be at least 6 characters', code: 'weak_password' }).code).toBe('weak_password');
  });
  it('maps rate limits and disabled OAuth providers', () => {
    expect(friendlyAuthError({ message: 'email rate limit exceeded', code: 'over_email_send_rate_limit' }).code).toBe('rate_limited');
    expect(friendlyAuthError({ message: 'Provider is not enabled' }).code).toBe('oauth_unavailable');
  });
  it('detects expired sessions by message when code is absent', () => {
    expect(friendlyAuthError(new Error('Token has expired or is invalid')).code).toBe('session_expired');
  });
  it('never echoes token-like internals', () => {
    const f = friendlyAuthError({ message: 'bad jwt eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig {stack}' });
    expect(f.message).not.toMatch(/eyJ/);
    expect(f.code).toBe('generic');
  });
  it('FriendlyAuthException carries code + friendly message', () => {
    const e = new FriendlyAuthException({ message: 'Email not confirmed', code: 'email_not_confirmed' });
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('email_not_confirmed');
    expect(e.message).toMatch(/verify/i);
  });
});
