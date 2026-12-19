'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, refreshSession } from './api';
import type { MeResponse } from './types';

interface AuthState {
  me: MeResponse | null;
  loading: boolean;
  /** Re-fetch /auth/me. Returns the profile or null when unauthenticated. */
  reload: () => Promise<MeResponse | null>;
  logout: () => Promise<void>;
  hasPermission: (...permissions: string[]) => boolean;
  hasFeature: (feature: string) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const bootstrapped = useRef(false);

  const fetchMe = useCallback(async (): Promise<MeResponse | null> => {
    try {
      return await api<MeResponse>('/auth/me', { skipRefresh: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const refreshed = await refreshSession();
        if (refreshed) {
          try {
            return await api<MeResponse>('/auth/me', { skipRefresh: true });
          } catch {
            return null;
          }
        }
      }
      return null;
    }
  }, []);

  const reload = useCallback(async () => {
    const profile = await fetchMe();
    setMe(profile);
    return profile;
  }, [fetchMe]);

  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    void (async () => {
      const profile = await fetchMe();
      setMe(profile);
      setLoading(false);
    })();
  }, [fetchMe]);

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST', body: {}, skipRefresh: true });
    } catch {
      // even if the session was already gone, clear local state
    }
    setMe(null);
  }, []);

  const hasPermission = useCallback(
    (...permissions: string[]) => {
      if (!me) return false;
      if (me.user.isPlatformAdmin) return true;
      return permissions.every((p) => me.permissions.includes(p));
    },
    [me],
  );

  const hasFeature = useCallback(
    (feature: string) => {
      if (!me?.subscription) return false;
      return Boolean(me.subscription.features?.[feature]);
    },
    [me],
  );

  const value = useMemo<AuthState>(
    () => ({ me, loading, reload, logout, hasPermission, hasFeature }),
    [me, loading, reload, logout, hasPermission, hasFeature],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Client-side page guard: redirects to /login when unauthenticated, to /platform when a platform admin opens a tenant page. */
export function useRequireAuth(options: { allowPlatformAdmin?: boolean } = {}) {
  const { me, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (loading) return;
    if (!me) {
      router.replace('/login');
      return;
    }
    if (me.user.isPlatformAdmin && !options.allowPlatformAdmin) {
      router.replace('/platform');
    }
  }, [loading, me, router, options.allowPlatformAdmin]);
  return { me, loading };
}
