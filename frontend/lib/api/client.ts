import axios, { AxiosError, AxiosResponse, CanceledError } from 'axios';
import { getRuntimeConfig } from '@/lib/config';

// Bind this tab to its session. Another tab may replace localStorage between
// opening a private editor and submitting it, even before the storage event.
let tabToken: string | null | undefined;

export function setSessionToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token === null) {
    if (tabToken !== undefined && tabToken !== localStorage.getItem('auth_token')) return;
    localStorage.removeItem('auth_token');
  } else {
    localStorage.setItem('auth_token', token);
  }
  tabToken = token;
}

// Create axios instance - baseURL will be set lazily on first request
export const apiClient = axios.create({
  timeout: 30000, // 30 seconds timeout
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor: set baseURL lazily + add auth tokens
apiClient.interceptors.request.use(
  async (config) => {
    // Set baseURL from runtime config on first request
    if (!config.baseURL) {
      const runtimeConfig = await getRuntimeConfig();
      config.baseURL = runtimeConfig.apiBaseUrl;
    }

    // Add auth token if available
    if (typeof window !== 'undefined') {
      const token = localStorage.getItem('auth_token');
      if (tabToken === undefined) tabToken = token;
      if (token !== tabToken) throw new CanceledError('Session changed in another tab');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor for handling errors
apiClient.interceptors.response.use(
  (response: AxiosResponse) => {
    return response;
  },
  (error: AxiosError) => {
    // Handle 401 errors (unauthorized)
    if (error.response?.status === 401) {
      // Clear auth token
      if (
        typeof window !== 'undefined' &&
        error.config?.headers.Authorization === (tabToken ? `Bearer ${tabToken}` : undefined) &&
        tabToken === localStorage.getItem('auth_token')
      ) {
        setSessionToken(null);

        // Dispatch unauthorized event for AuthContext to handle
        window.dispatchEvent(new CustomEvent('unauthorized'));
      }
    }

    // Handle network errors
    if (!error.response && !axios.isCancel(error)) {
      console.error('Network error:', error.message);
    }

    return Promise.reject(error);
  }
);

// API error handling utility
export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, any>;
  timestamp: string;
  requestId?: string;
}

export function handleApiError(error: AxiosError): ApiError {
  if (error.response?.data) {
    return error.response.data as ApiError;
  }

  return {
    code: 'NETWORK_ERROR',
    message: error.message || 'An unexpected error occurred',
    timestamp: new Date().toISOString(),
  };
}
