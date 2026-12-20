import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type Me, type Role } from './api';

type Session = { me: Me | null; loading: boolean; refresh: () => Promise<void>; signOut: () => Promise<void> };

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setMe(await api<Me>('/api/auth/me'));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' });
    setMe(null);
  }, []);

  useEffect(() => {
    api<Me>('/api/auth/me')
      .then(setMe, () => setMe(null))
      .finally(() => setLoading(false));
  }, []);

  return <SessionContext value={{ me, loading, refresh, signOut }}>{children}</SessionContext>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession outside SessionProvider');
  return session;
}

const RANK: Record<Role, number> = { VIEWER: 0, EDITOR: 1, OWNER: 2 };

/** Mirrors the server's rules so the UI can disable what would be rejected. The server still decides. */
export function useCan() {
  const { me } = useSession();
  const rank = me ? RANK[me.role] : -1;
  return {
    edit: rank >= RANK.EDITOR,
    editEnvironment: (environment: { protected: boolean }) =>
      rank >= (environment.protected ? RANK.OWNER : RANK.EDITOR),
  };
}
