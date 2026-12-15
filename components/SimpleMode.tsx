'use client';

import { useEffect, useState } from 'react';
import { getSettings, SETTINGS_CHANGED } from '@/lib/store/settings';

/** Puts the "simple-mode" class on <html> while simple mode is on (larger text and buttons everywhere). */
export default function SimpleMode() {
  useEffect(() => {
    let alive = true;
    const apply = () =>
      getSettings()
        .then((s) => alive && document.documentElement.classList.toggle('simple-mode', !!s.simpleMode))
        .catch(() => undefined);
    apply();
    window.addEventListener(SETTINGS_CHANGED, apply);
    return () => {
      alive = false;
      window.removeEventListener(SETTINGS_CHANGED, apply);
    };
  }, []);
  return null;
}

/** True while simple mode is on (follows changes made anywhere in the app). */
export function useSimpleMode(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => getSettings().then((s) => alive && setOn(!!s.simpleMode)).catch(() => undefined);
    load();
    window.addEventListener(SETTINGS_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(SETTINGS_CHANGED, load);
    };
  }, [setOn]);
  return on;
}
