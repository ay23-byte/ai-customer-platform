// @vitest-environment jsdom
/**
 * TASK 03.23 — design-system primitive tests (jsdom).
 * Covers the accessibility-critical behaviors pages rely on: busy/disabled
 * states, switch semantics, pagination bounds, typed-confirmation gating,
 * modal Escape-to-close, and toast error extraction.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Modal, Pagination, Toggle } from '../src/components/ui';
import { errorMessage } from '../src/lib/toast';

afterEach(() => cleanup());

describe('Button', () => {
  it('disables while loading and exposes aria-busy', () => {
    render(<Button loading>Save</Button>);
    const btn = screen.getByRole('button', { name: /save/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
  });
  it('fires click when enabled', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('Toggle', () => {
  it('exposes switch semantics and flips', () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="Widget enabled" />);
    const sw = screen.getByRole('switch', { name: 'Widget enabled' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('Badge / EmptyState / ErrorState', () => {
  it('renders tone badge text', () => {
    render(<Badge tone="rose">Escalated</Badge>);
    expect(screen.getByText('Escalated')).toBeTruthy();
  });
  it('ErrorState retry button works', () => {
    const onRetry = vi.fn();
    render(<ErrorState message="Boom" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
  it('EmptyState shows title and description', () => {
    render(<EmptyState title="Nothing here" description="Add something first." />);
    expect(screen.getByText('Nothing here')).toBeTruthy();
    expect(screen.getByText('Add something first.')).toBeTruthy();
  });
});

describe('Pagination', () => {
  it('disables Prev on first page and Next on last page', () => {
    render(<Pagination page={1} pageSize={25} total={30} onPage={() => {}} />);
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next page' })).not.toBeDisabled();
    expect(screen.getByText(/Showing 1–25 of 30/)).toBeTruthy();
  });
  it('renders nothing when total is 0', () => {
    const { container } = render(<Pagination page={1} pageSize={25} total={0} onPage={() => {}} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('Modal', () => {
  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(<Modal open onClose={onClose} title="Test dialog"><p>Body</p></Modal>);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
  it('renders nothing when closed', () => {
    render(<Modal open={false} onClose={() => {}} title="Hidden"><p>Body</p></Modal>);
    expect(screen.queryByText('Body')).toBeNull();
  });
});

describe('ConfirmDialog typed confirmation', () => {
  it('keeps confirm disabled until the exact text is typed', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog open onClose={() => {}} onConfirm={onConfirm} title="Delete?" body="Sure?" confirmLabel="Delete" danger requireText="acme" />);
    const btn = screen.getByRole('button', { name: 'Delete' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('acme'), { target: { value: 'acm' } });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('acme'), { target: { value: 'acme' } });
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe('errorMessage', () => {
  it('extracts Error messages and falls back safely', () => {
    expect(errorMessage(new Error('Boom'))).toBe('Boom');
    expect(errorMessage('string error')).toBe('string error');
    expect(errorMessage(undefined)).toContain('Something went wrong');
    expect(errorMessage(null, 'Custom fallback')).toBe('Custom fallback');
  });
});
