// Friendly mapping for Supabase Auth errors (pure, unit-tested).
// Raw provider messages vary with project settings; the UI shows these
// stable strings and can branch on `code` (e.g. offer email resend).

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'already_registered'
  | 'weak_password'
  | 'rate_limited'
  | 'oauth_unavailable'
  | 'session_expired'
  | 'generic';

export interface FriendlyAuthError {
  code: AuthErrorCode;
  message: string;
}

const RULES: Array<{ test: (hay: string, code: string) => boolean; code: AuthErrorCode; message: string }> = [
  {
    test: (_h, c) => c === 'email_not_confirmed',
    code: 'email_not_confirmed',
    message: 'Please verify your email first — check your inbox for the confirmation link, then sign in. You can resend it below.',
  },
  {
    test: (h, c) => c === 'invalid_credentials' || /invalid login credentials|invalid email or password/i.test(h),
    code: 'invalid_credentials',
    message: 'Incorrect email or password. If you use Google sign-in, use the Google button instead.',
  },
  {
    test: (_h, c) => c === 'weak_password',
    code: 'weak_password',
    message: 'That password is too weak. Use at least 8 characters with a mix of letters and numbers.',
  },
  {
    test: (h, c) => c === 'user_already_exists' || /user already registered|already been registered/i.test(h),
    code: 'already_registered',
    message: 'An account with this email already exists. Sign in instead — or use “Forgot password?” if you cannot remember it.',
  },
  {
    test: (h, c) => c === 'over_email_send_rate_limit' || /rate limit|too many requests/i.test(h),
    code: 'rate_limited',
    message: 'Too many attempts right now. Please wait a minute and try again.',
  },
  {
    test: (h, c) => /provider is not enabled|unsupported provider|oauth/i.test(h) && c !== 'invalid_credentials',
    code: 'oauth_unavailable',
    message: 'Google sign-in is not enabled on this deployment. Use email and password instead.',
  },
  {
    test: (h, c) => /session.*expired|token.*expired|invalid.*token/i.test(h) || c === 'session_not_found',
    code: 'session_expired',
    message: 'Your session has expired. Please sign in again.',
  },
];

export function friendlyAuthError(err: unknown): FriendlyAuthError {
  const e: any = err || {};
  const raw = String(e.message || err || 'Something went wrong');
  const code = String(e.code || e.error_code || '');
  const hay = `${code} ${raw}`.toLowerCase();
  for (const rule of RULES) {
    if (rule.test(hay, code)) return { code: rule.code, message: rule.message };
  }
  // Never echo raw provider internals that look like tokens/ids.
  const message = /token|jwt|eyJ|{|\bat\s+\w+\(/i.test(raw) ? 'Something went wrong. Please try again.' : raw;
  return { code: 'generic', message };
}

export class FriendlyAuthException extends Error {
  code: AuthErrorCode;
  constructor(err: unknown) {
    const f = friendlyAuthError(err);
    super(f.message);
    this.code = f.code;
    this.name = 'FriendlyAuthException';
  }
}
