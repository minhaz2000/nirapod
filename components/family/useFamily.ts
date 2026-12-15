'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FamilyState } from '@/lib/family/client';
import { http, loadFamily, onFamilyChange, saveFamily } from '@/lib/family/local';
import { getSettings } from '@/lib/store/settings';

export interface FamilyApi {
  ready: boolean;
  state: FamilyState | null;
  /** Relay configured on the server (Redis + VAPID). */
  connected: boolean;
  vapidPublicKey: string | null;
  demoMode: boolean;
  save: (s: FamilyState) => Promise<void>;
}

/** Shared view of this phone's Family Plan state (IndexedDB) and the relay status. */
export function useFamily(): FamilyApi {
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<FamilyState | null>(null);
  const [connected, setConnected] = useState(false);
  const [vapidPublicKey, setVapid] = useState<string | null>(null);
  const [demoMode, setDemo] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      Promise.all([loadFamily(), getSettings()]).then(([s, settings]) => {
        if (!alive) return;
        setState(s);
        setDemo(settings.demoMode);
      });
    Promise.all([load(), http.status()]).then(([, st]) => {
      if (!alive) return;
      setConnected(st.connected);
      setVapid(st.vapidPublicKey);
      setReady(true);
    });
    const off = onFamilyChange(load);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const save = useCallback(async (s: FamilyState) => {
    setState(s);
    await saveFamily(s);
  }, []);

  return { ready, state, connected, vapidPublicKey, demoMode, save };
}
