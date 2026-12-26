/**
 * ResolveAI design-system primitives (TASK 03.2).
 *
 * One consistent set of building blocks so every page gets the same focus
 * rings, disabled treatment, loading affordances and error semantics.
 * Visual language matches the established brand: violet primary (#7c3aed),
 * slate neutrals, white surfaces, Sora display headings, Inter body text.
 * See docs/DESIGN_SYSTEM.md and docs/UI_COMPONENT_GUIDE.md.
 */
import { Component, useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

import { cx, TOAST_EVENT, type ToastItem } from '../lib/toast';

/* ---------------------------------- Button --------------------------------- */

export type ButtonVariant = 'primary' | 'dark' | 'secondary' | 'ghost' | 'danger' | 'dangerOutline';
export type ButtonSize = 'sm' | 'md' | 'lg';

const BTN_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-violet-600 text-white hover:bg-violet-700 shadow-sm shadow-violet-600/20',
  dark: 'bg-slate-950 text-white hover:bg-slate-800',
  secondary: 'bg-white ring-1 ring-slate-200 text-slate-800 hover:bg-slate-50',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  danger: 'bg-rose-600 text-white hover:bg-rose-700',
  dangerOutline: 'bg-white ring-1 ring-rose-300 text-rose-700 hover:bg-rose-50',
};
const BTN_SIZES: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs rounded-lg gap-1.5',
  md: 'px-4 py-2.5 text-sm rounded-xl gap-2',
  lg: 'px-5 py-3 text-sm rounded-xl gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function Button({ variant = 'primary', size = 'md', loading, disabled, className, children, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx('inline-flex items-center justify-center font-bold transition disabled:opacity-50 disabled:pointer-events-none', BTN_VARIANTS[variant], BTN_SIZES[size], className)}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return <span className={cx('inline-block w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin shrink-0', className)} aria-hidden='true' />;
}

/* ---------------------------------- Fields --------------------------------- */

export function Field({ label, hint, error, required, htmlFor, children, className = '' }: {
  label: string; hint?: ReactNode; error?: string; required?: boolean; htmlFor?: string; children: ReactNode; className?: string;
}) {
  return (
    <label htmlFor={htmlFor} className={cx('block', className)}>
      <span className='text-xs font-bold text-slate-700'>{label}{required && <span aria-hidden='true' className='text-rose-600'> *</span>}</span>
      {children}
      {hint && !error && <span className='block text-xs text-slate-400 mt-1'>{hint}</span>}
      {error && <span role='alert' className='block text-xs font-semibold text-rose-600 mt-1'>{error}</span>}
    </label>
  );
}

const CONTROL = 'w-full mt-1 bg-white ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-violet-400 disabled:bg-slate-50 disabled:text-slate-400';

export function Input({ className = '', invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input {...rest} aria-invalid={invalid || undefined} className={cx(CONTROL, invalid && 'ring-rose-400 focus:ring-rose-400', className)} />;
}

export function Select({ className = '', invalid, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select {...rest} aria-invalid={invalid || undefined} className={cx(CONTROL, invalid && 'ring-rose-400 focus:ring-rose-400', className)}>
      {children}
    </select>
  );
}

export function Textarea({ className = '', invalid, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea {...rest} aria-invalid={invalid || undefined} className={cx(CONTROL, invalid && 'ring-rose-400 focus:ring-rose-400', className)} />;
}

/** Accessible switch (role=switch) for boolean settings. */
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type='button'
      role='switch'
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx('relative w-11 h-6 rounded-full transition shrink-0 disabled:opacity-50', checked ? 'bg-violet-600' : 'bg-slate-300')}
    >
      <span className={cx('absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
    </button>
  );
}

/* ----------------------------------- Card ---------------------------------- */

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={cx('bg-white rounded-3xl ring-1 ring-slate-100 shadow-sm', className)}>{children}</section>;
}

/* ---------------------------------- Badge ---------------------------------- */

export type BadgeTone = 'emerald' | 'rose' | 'amber' | 'sky' | 'violet' | 'slate';
const BADGE_TONES: Record<BadgeTone, string> = {
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
};
export function Badge({ tone = 'slate', children, title, className = '' }: { tone?: BadgeTone; children: ReactNode; title?: string; className?: string }) {
  return <span title={title} className={cx('inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ring-1 capitalize', BADGE_TONES[tone], className)}>{children}</span>;
}

/* ------------------------------- Skeleton ---------------------------------- */

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={cx('bg-white rounded-3xl ring-1 ring-slate-100 animate-pulse', className)} aria-hidden='true' />;
}

/* ------------------------------ Empty / Error ------------------------------ */

export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-10 text-center'>
      {icon && <div className='flex justify-center text-slate-300 mb-3'>{icon}</div>}
      <p className='font-display font-bold text-slate-800'>{title}</p>
      {description && <p className='text-sm text-slate-500 mt-1 max-w-md mx-auto'>{description}</p>}
      {action && <div className='mt-4 flex justify-center'>{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className='p-4 sm:p-6'>
      <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-2xl p-5 text-sm flex flex-wrap items-center gap-3'>
        <AlertTriangle size={18} className='shrink-0' />
        <span className='flex-1 min-w-[200px]'>{message}</span>
        {onRetry && <Button variant='secondary' size='sm' onClick={onRetry}>Retry</Button>}
      </div>
    </div>
  );
}

/* --------------------------------- Modal ----------------------------------- */

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<Element | null>(null);

  const close = useCallback(() => onClose(), [onClose]);
  useEffect(() => {
    if (!open) return;
    lastFocused.current = document.activeElement;
    const root = ref.current;
    const focusables = () => Array.from(root?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') || []).filter((el) => !el.hasAttribute('disabled'));
    const first = focusables()[0];
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      if (e.key === 'Tab') {
        const items = focusables();
        if (!items.length) return;
        const idx = items.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && idx <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
        else if (!e.shiftKey && idx === items.length - 1) { e.preventDefault(); items[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      (lastFocused.current as HTMLElement | null)?.focus?.();
    };
  }, [open, close]);

  if (!open) return null;
  return (
    <div className='fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4' role='presentation' onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={ref} role='dialog' aria-modal='true' aria-label={title} className={cx('bg-white w-full rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-auto p-6 shadow-2xl', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className='flex items-center justify-between gap-3 mb-4'>
          <h2 className='font-display text-xl font-bold text-slate-900'>{title}</h2>
          <button type='button' onClick={close} aria-label='Close dialog' className='p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100'><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ----------------------------- Confirm dialog ------------------------------ */

export function ConfirmDialog({ open, onClose, onConfirm, title, body, confirmLabel = 'Confirm', danger, busy, requireText }: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** When set, the user must type this exact text to enable confirmation (destructive ops). */
  requireText?: string;
}) {
  const [typed, setTyped] = useState('');
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) { setPrevOpen(open); if (open) setTyped(''); }
  const enabled = !requireText || typed.trim() === requireText;
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className='text-sm text-slate-600 space-y-4'>
        <div>{body}</div>
        {requireText && (
          <Field label={`Type “${requireText}” to confirm`}>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={requireText} autoComplete='off' />
          </Field>
        )}
        <div className='flex flex-wrap justify-end gap-2 pt-1'>
          <Button variant='secondary' onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={!enabled} onClick={() => void onConfirm()}>{confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------- Pagination -------------------------------- */

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  return (
    <nav aria-label='Pagination' className='flex flex-wrap items-center gap-2 justify-between text-sm text-slate-500'>
      <span aria-live='polite'>Showing {Math.min(total, (page - 1) * pageSize + 1)}–{Math.min(total, page * pageSize)} of {total}</span>
      <span className='flex items-center gap-2'>
        <Button variant='secondary' size='sm' disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label='Previous page'>‹ Prev</Button>
        <span aria-current='page'>Page {page} of {pages}</span>
        <Button variant='secondary' size='sm' disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label='Next page'>Next ›</Button>
      </span>
    </nav>
  );
}

/* ---------------------------------- Toasts --------------------------------- */

export function Toasts() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail;
      setItems((prev) => [...prev.slice(-3), item]);
      setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== item.id)), 6000);
    };
    window.addEventListener(TOAST_EVENT, on);
    return () => window.removeEventListener(TOAST_EVENT, on);
  }, []);
  if (!items.length) return null;
  return (
    <div className='fixed bottom-4 right-4 z-[60] space-y-2 max-w-sm w-[calc(100vw-2rem)]' aria-live='polite'>
      {items.map((t) => (
        <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className={cx('px-4 py-3 rounded-2xl shadow-2xl flex gap-2 text-sm font-semibold text-white',
          t.tone === 'error' ? 'bg-rose-700' : t.tone === 'info' ? 'bg-slate-900' : 'bg-slate-950')}>
          {t.tone === 'error' ? <AlertTriangle size={16} className='shrink-0 mt-0.5' /> : t.tone === 'info' ? <Info size={16} className='shrink-0 mt-0.5 text-violet-300' /> : <CheckCircle2 size={16} className='shrink-0 mt-0.5 text-emerald-300' />}
          <span className='flex-1 break-words'>{t.message}</span>
          <button aria-label='Dismiss notification' onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))} className='opacity-70 hover:opacity-100 shrink-0'><X size={15} /></button>
        </div>
      ))}
    </div>
  );
}

/** ErrorBoundary wrapper: one crashed page must never white-screen the shell. */
export class PageErrorBoundary extends Component<{ children: ReactNode; label?: string }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(err: Error) { return { error: err.message || 'This page failed to render.' }; }
  render() {
    if (this.state.error) {
      return (
        <div className='p-4 sm:p-6'>
          <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-800 rounded-2xl p-5 text-sm flex flex-wrap items-center gap-3'>
            <AlertTriangle size={18} className='shrink-0' />
            <span className='flex-1 min-w-[200px]'>{this.props.label || 'This page'} hit an unexpected error: {this.state.error}</span>
            <Button variant='secondary' size='sm' onClick={() => this.setState({ error: null })}>Try again</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
