import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, tokens } from './api';

export interface Me {
  user: { id: string; email: string; fullName: string; role: string; branchId: string | null; locale: string; twoFactorEnabled: boolean };
  permissions: string[];
  config: any;
}

interface Ctx {
  me: Me | null;
  loading: boolean;
  login: (email: string, password: string, totp?: string) => Promise<void>;
  logout: () => void;
  reload: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthCtx = createContext<Ctx>(null as any);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!tokens.access) { setMe(null); setLoading(false); return; }
    try { setMe(await api.get<Me>('/auth/me')); } catch { setMe(null); } finally { setLoading(false); }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const login = useCallback(async (email: string, password: string, totp?: string) => {
    const res = await api.post('/auth/login', { email, password, totp });
    tokens.set(res.accessToken, res.refreshToken);
    setMe(await api.get<Me>('/auth/me'));
  }, []);

  const logout = useCallback(() => {
    const rt = tokens.refresh;
    if (rt) api.post('/auth/logout', { refreshToken: rt }).catch(() => {});
    tokens.clear();
    setMe(null);
  }, []);

  return (
    <AuthCtx.Provider value={{ me, loading, login, logout, reload, can: (p) => !!me?.permissions.includes(p) }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
