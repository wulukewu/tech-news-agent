import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/sonner';
import { toast } from '@/lib/toast';

vi.mock('@/contexts/I18nContext', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

describe('Toaster', () => {
  afterEach(() => act(() => toast.dismiss()));

  it('shows messages and lets the reader close them', () => {
    render(<Toaster />);
    act(() => {
      toast.success('Saved', { description: 'All changes stored' });
    });

    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.getByText('All changes stored')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'toast.close' }));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('does not stack the same message twice and keeps the newest three', () => {
    render(<Toaster />);
    act(() => {
      ['a', 'b', 'b', 'c', 'd'].forEach((message) => toast.error(message));
    });

    expect(screen.queryByText('a')).not.toBeInTheDocument();
    expect(screen.getAllByText('b')).toHaveLength(1);
    expect(screen.getByText('d')).toBeInTheDocument();
  });
});
