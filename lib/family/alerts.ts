'use client';
/**
 * Emergency alerts to family (free for everyone — safety rule 11). Called when the parent taps Call 999 or saves a
 * blood sugar reading below 3.9 mmol/L. Never blocks or delays the call or the low-sugar guidance: it runs in the
 * background and failures are silent (the in-app emergency guidance is unaffected).
 */
import { alertPayload, sendAlert, type AlertEvent } from './client';
import { http, loadFamily } from './local';

function currentPosition(timeoutMs: number): Promise<{ lat: number; lng: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(timer);
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude });
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 120_000 },
    );
  });
}

export type FamilyAlertResult = 'sent' | 'no_family' | 'failed';

export async function sendFamilyAlert(event: AlertEvent): Promise<FamilyAlertResult> {
  const s = await loadFamily();
  if (!s || s.role !== 'parent' || !Object.keys(s.members ?? {}).length) return 'no_family';
  const location = s.shareLocation ? await currentPosition(5000) : null;
  try {
    const r = await sendAlert(http, s, alertPayload(event, Date.now(), location));
    return r.delivered > 0 ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}
