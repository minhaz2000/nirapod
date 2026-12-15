'use client';
/**
 * The real (non-demo) Family Plan on this phone: state in IndexedDB, the HTTP relay, and a small change signal so
 * every open component (home button, family page, alert listener) sees the same state.
 */
import { getDb } from '@/lib/store/db';
import type { FamilyState } from './client';
import { leaveFamily } from './client';
import { HttpTransport } from './transport';

export const http = new HttpTransport();

const EVENT = 'nirapod-family-changed';

export async function loadFamily(): Promise<FamilyState | null> {
  try {
    return (await getDb().family.get('family')) ?? null;
  } catch {
    return null;
  }
}

export async function saveFamily(s: FamilyState): Promise<void> {
  await getDb().family.put(s);
  window.dispatchEvent(new Event(EVENT));
}

export async function clearFamily(): Promise<void> {
  await getDb().family.delete('family');
  window.dispatchEvent(new Event(EVENT));
}

export function onFamilyChange(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

/** "Leave family" and "Delete all my data": delete this device's records on the relay, then locally. */
export async function leaveAndForget(): Promise<void> {
  const s = await loadFamily();
  if (s) {
    try {
      await leaveFamily(http, s);
    } catch {
      /* offline or relay down: local data is still removed; relay items expire within 7 days */
    }
  }
  const { clearVoices } = await import('./voice-local');
  await clearVoices();
  await clearFamily();
}
