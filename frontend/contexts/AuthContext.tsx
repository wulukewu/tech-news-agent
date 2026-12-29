'use client';

/**
 * Authentication Context
 *
 * This module provides a React Context for managing authentication state only.
 * It handles authentication status, login/logout flows, and token validation.
 *
 * Responsibilities:
 * - Authentication status (isAuthenticated, loading)
 * - Login/logout operations
 * - Token validation
 * - Automatic logout on 401 responses
 *
 * Does NOT handle:
 * - User profile data (see UserContext)
 * - Theme preferences (see ThemeContext)
 *
 * Usage:
 * ```tsx
 * // In app/layout.tsx
 * <AuthProvider>
 *   {children}
 * </AuthProvider>
 *
 * // In any component
 * const { isAuthenticated, login, logout } = useAuth();
 * ```
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { ReadingSessionProvider } from './ReadingSession';
import { checkAuthStatus, logout as logoutApi } from '@/lib/api/auth';
import { getRuntimeConfig } from '@/lib/config';

/**
 * Authentication Context Type
 *
 * Defines the shape of the authentication context.
 * Only includes authentication-related state and methods.
 */
export interface AuthContextType {
  isAuthenticated: boolean;
  loading: boolean;
  login: (redirectPath?: string) => void;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
}

/**
 * Authentication Context
 *
 * Provides authentication state and methods to all child components.
 * Should not be used directly - use the useAuth hook instead.
 */
export const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * AuthProvider Component
 *
 * Wraps the application and provides authentication state to all child components.
 * Automatically checks authentication status on mount and listens for unauthorized events.
 *
 * @param children - Child components to wrap
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  // 驗證通過就綁定閱讀狀態，避免稍後載入的個人資料清掉剛輸入的草稿。
  const [userId, setUserId] = useState<string>();
  const [loading, setLoading] = useState<boolean>(true);
  const router = useRouter();

  /**
   * Check authentication status
   *
   * Verifies JWT token validity by calling the backend /api/auth/me endpoint.
   * Updates authentication state based on the response.
   *
   * Note: This only checks if the user is authenticated. User data is managed
   * separately by UserContext to prevent unnecessary re-renders.
   */
  const checkAuth = useCallback(async () => {
    try {
      setLoading(true);
      const user = await checkAuthStatus();
      setUserId(user.id);
    } catch (error) {
      // Token is invalid or expired
      setUserId(undefined);
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Login function
   *
   * Redirects the user to the FastAPI Discord OAuth2 login endpoint.
   * The backend will handle the OAuth2 flow and redirect back to the callback page.
   *
   * @param redirectPath - Optional path to redirect to after successful login
   */
  const login = useCallback(async (redirectPath?: string) => {
    const { apiBaseUrl } = await getRuntimeConfig();

    // Store redirect path in sessionStorage so callback page can retrieve it
    if (redirectPath) {
      sessionStorage.setItem('auth_redirect', redirectPath);
    } else {
      sessionStorage.removeItem('auth_redirect');
    }

    window.location.href = `${apiBaseUrl}/api/auth/discord/login`;
  }, []);

  /**
   * Logout function
   *
   * Logs out the user by:
   * 1. Calling the backend logout API to revoke the JWT token
   * 2. Clearing the authentication state
   * 3. Redirecting to the login page
   *
   * Note: UserContext will automatically clear user data when it detects
   * the authentication state change.
   */
  const logout = useCallback(async () => {
    try {
      await logoutApi();
    } catch (error) {
      // Logout API call failed, continue with logout anyway
    } finally {
      // Clear authentication state
      setUserId(undefined);
      // Redirect to login page
      router.push('/login');
    }
  }, [router]);

  /**
   * Initialize authentication state on mount
   *
   * Checks if the user has a valid JWT token by calling the checkAuth function.
   * Skip this check if we're on the callback page.
   */
  useEffect(() => {
    // Skip auto-check on callback page
    if (typeof window !== 'undefined' && window.location.pathname === '/auth/callback') {
      setLoading(false);
      return;
    }
    checkAuth();
  }, [checkAuth]);

  /**
   * Listen for unauthorized events
   *
   * When the API client receives a 401 Unauthorized response,
   * it dispatches an 'unauthorized' event. This listener catches
   * that event and triggers the logout flow.
   */
  useEffect(() => {
    const handleUnauthorized = () => {
      // The protected layout owns the return URL. Public pages stay put on a 401.
      setUserId(undefined);
    };
    const handleSessionChange = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage || (event.key && event.key !== 'auth_token'))
        return;
      // Drop private React state, drafts and caches together before switching accounts.
      if (window.location.pathname !== '/auth/callback') window.location.reload();
    };

    window.addEventListener('unauthorized', handleUnauthorized);
    window.addEventListener('storage', handleSessionChange);

    return () => {
      window.removeEventListener('unauthorized', handleUnauthorized);
      window.removeEventListener('storage', handleSessionChange);
    };
  }, []);

  const value: AuthContextType = {
    isAuthenticated: !!userId,
    loading,
    login,
    logout,
    checkAuth,
  };

  return (
    <AuthContext.Provider value={value}>
      <ReadingSessionProvider userId={userId}>{children}</ReadingSessionProvider>
    </AuthContext.Provider>
  );
}

/**
 * useAuth Hook
 *
 * Custom hook to access authentication state and methods.
 * Must be used within a component wrapped by AuthProvider.
 *
 * @returns AuthContextType - Authentication state and methods
 * @throws Error if used outside of AuthProvider
 *
 * @example
 * ```tsx
 * function MyComponent() {
 *   const { isAuthenticated, login, logout } = useAuth();
 *
 *   if (!isAuthenticated) {
 *     return <button onClick={login}>Login</button>;
 *   }
 *
 *   return <button onClick={logout}>Logout</button>;
 * }
 * ```
 */
export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
