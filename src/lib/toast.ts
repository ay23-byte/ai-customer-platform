/**
 * Non-component UI utilities (kept out of components/ui.tsx so the
 * react-refresh lint rule stays green): class-name joining + toast bus.
 */
export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

export interface ToastItem { id: number; message: string; tone: 'success' | 'error' | 'info' }

export const TOAST_EVENT = 'resolveai:toast';
export function toast(message: string, tone: ToastItem['tone'] = 'success') {
  window.dispatchEvent(new CustomEvent<ToastItem>(TOAST_EVENT, { detail: { id: Date.now() + Math.random(), message, tone } }));
}
/** Extracts a human-readable message from an SDK/API/unknown error. */
export function errorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return fallback;
}
export function toastError(err: unknown, prefix?: string) {
  toast(prefix ? `${prefix}: ${errorMessage(err)}` : errorMessage(err), 'error');
}
