import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TinkeringIndexThreshold } from '@/features/notifications/components/TinkeringIndexThreshold';

import { getTechnicalDepthSettings } from '@/lib/api/notifications';

vi.mock('@/lib/api/notifications', () => ({
  getTechnicalDepthSettings: vi.fn(),
  getTechnicalDepthLevels: vi.fn().mockResolvedValue([
    { value: 'basic', numeric_value: 2 },
    { value: 'intermediate', numeric_value: 3 },
    { value: 'advanced', numeric_value: 4 },
    { value: 'expert', numeric_value: 5 },
  ]),
  getTechnicalDepthStats: vi.fn().mockResolvedValue(null),
  updateTechnicalDepthSettings: vi.fn(),
}));

vi.mock('@/lib/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const defaultSettings = {
  user_id: 'user1',
  threshold: 'intermediate' as const,
  enabled: true,
  threshold_numeric: 3,
};

describe('TinkeringIndexThreshold', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.clearAllMocks();
    vi.mocked(getTechnicalDepthSettings).mockResolvedValue(defaultSettings);
  });

  const renderWithQueryClient = (component: React.ReactElement) =>
    render(<QueryClientProvider client={queryClient}>{component}</QueryClientProvider>);

  it('should render the threshold component title', async () => {
    const onThresholdChange = vi.fn();
    renderWithQueryClient(
      <TinkeringIndexThreshold threshold={3} onThresholdChange={onThresholdChange} />
    );
    await waitFor(() => {
      expect(screen.getByText('Technical Depth Filter')).toBeInTheDocument();
    });
  });

  it.each(['basic', 'intermediate', 'advanced', 'expert'] as const)(
    'exposes the minimum depth selector with %s selected',
    async (threshold) => {
      vi.mocked(getTechnicalDepthSettings).mockResolvedValue({ ...defaultSettings, threshold });
      renderWithQueryClient(<TinkeringIndexThreshold />);
      const selector = await screen.findByRole('combobox', { name: 'Minimum Technical Depth' });
      expect(selector).toHaveTextContent(new RegExp(threshold, 'i'));
    }
  );

  it('disables the named depth selector when disabled', async () => {
    renderWithQueryClient(<TinkeringIndexThreshold disabled />);
    expect(await screen.findByRole('combobox', { name: 'Minimum Technical Depth' })).toBeDisabled();
  });
});
