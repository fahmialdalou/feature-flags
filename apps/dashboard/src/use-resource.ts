import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

export function useResource<T>(path: string | null) {
  const [state, setState] = useState<{ data: T | null; error: Error | null; loading: boolean }>({
    data: null,
    error: null,
    loading: path !== null,
  });

  const load = useCallback(async () => {
    if (path === null) return;
    try {
      const data = await api<T>(path);
      setState({ data, error: null, loading: false });
    } catch (error) {
      setState((previous) => ({ ...previous, error: error as Error, loading: false }));
    }
  }, [path]);

  useEffect(() => {
    let cancelled = false;
    if (path === null) return;
    api<T>(path).then(
      (data) => !cancelled && setState({ data, error: null, loading: false }),
      (error: unknown) => !cancelled && setState({ data: null, error: error as Error, loading: false }),
    );
    return () => {
      cancelled = true;
    };
  }, [path]);

  return { ...state, reload: load };
}
