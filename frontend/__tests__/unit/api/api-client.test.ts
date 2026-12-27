/**
 * Unit tests for API Client
 * Tests the exported apiClient axios instance
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/config', () => ({
  getRuntimeConfig: vi.fn().mockResolvedValue({ apiBaseUrl: 'http://localhost:8000' }),
}));

vi.mock('@/lib/utils/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { apiClient } from '@/lib/api/client';
import { removeToken, setToken } from '@/lib/api/auth';

describe('apiClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(apiClient).toBeDefined();
  });

  it('should have interceptors configured', () => {
    expect(apiClient.interceptors).toBeDefined();
    expect(apiClient.interceptors.request).toBeDefined();
    expect(apiClient.interceptors.response).toBeDefined();
  });

  it('should have a timeout configured', () => {
    expect(apiClient.defaults.timeout).toBe(30000);
  });

  it('should have JSON content-type header', () => {
    expect(apiClient.defaults.headers['Content-Type']).toBe('application/json');
  });

  it('blocks a stale private draft even before the cross-tab storage event runs', async () => {
    const adapter = vi.fn().mockResolvedValue({ status: 200, data: {} });
    setToken('reader-a');
    try {
      localStorage.setItem('auth_token', 'reader-b');
      await expect(
        apiClient.post('/api/discovery/memories', { items: [] }, { adapter })
      ).rejects.toMatchObject({ code: 'ERR_CANCELED' });
      expect(adapter).not.toHaveBeenCalled();
      removeToken();
      expect(localStorage.getItem('auth_token')).toBe('reader-b');
      setToken('reader-b');
      await apiClient.get('/api/discovery', { adapter });
      expect(adapter.mock.calls[0][0].headers.Authorization).toBe('Bearer reader-b');
    } finally {
      removeToken();
    }
  });
});
