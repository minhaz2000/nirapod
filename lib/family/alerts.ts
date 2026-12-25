'use client';
/**
 * Emergency alerts to family (free for everyone — safety rule 11). Called when the parent taps Call 999 or saves a
 * blood sugar reading below 3.9 mmol/L. Never blocks or delays the call or the low-sugar guidance: it runs in the
 * background and failures are silent (the in-app emergency guidance is unaffected).
 */
import { sendTelegramAlert } from '@/lib/telegram/local';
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

async function sendRelayAlert(event: AlertEvent, location: () => Promise<{ lat: number; lng: number } | null>): Promise<FamilyAlertResult> {
  const s = await loadFamily();
  if (!s || s.role !== 'parent' || !Object.keys(s.members ?? {}).length) return 'no_family';
  const loc = s.shareLocation ? await location() : null;
  try {
    const r = await sendAlert(http, s, alertPayload(event, Date.now(), loc));
    return r.delivered > 0 ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Whether an alert of this kind was already sent recently from this phone (stops repeats when a screen reopens). */
const ONCE_KEY = 'nirapod.family.alertOnce';
export function claimAlertOnce(key: string, ttlMs: number, now = Date.now()): boolean {
  try {
    const all = JSON.parse(localStorage.getItem(ONCE_KEY) ?? '{}') as Record<string, number>;
    if ((all[key] ?? 0) > now - ttlMs) return false;
    for (const k of Object.keys(all)) if (all[k]! < now - 2 * 86_400_000) delete all[k];
    all[key] = now;
    localStorage.setItem(ONCE_KEY, JSON.stringify(all));
    return true;
  } catch {
    return true;
  }
}

/** The parent's phone: the danger-sign guidance was shown (at most once per 10 minutes). */
export function alertDangerSign(): void {
  if (claimAlertOnce('danger_sign', 10 * 60_000)) void sendFamilyAlert('danger_sign');
}

/**
 * The parent's phone, while Nirapod is open: today's check-in time passed without "I'm fine" — tell the family
 * once a day. (Nothing runs when the app is closed; the child's phone also shows "missed" whenever it is opened.)
 */
export function alertMissedCheckin(day: string): void {
  if (claimAlertOnce(`missed_checkin:${day}`, 2 * 86_400_000)) void sendFamilyAlert('missed_checkin');
}

/**
 * Sends the encrypted family alert and (if the user turned it on) the Telegram alert, in parallel. The location is
 * asked for at most once and only if one of them has location sharing on.
 */
export async function sendFamilyAlert(event: AlertEvent): Promise<FamilyAlertResult> {
  let position: Promise<{ lat: number; lng: number } | null> | null = null;
  const location = () => (position ??= currentPosition(5000));
  const [relay, telegram] = await Promise.all([sendRelayAlert(event, location), sendTelegramAlert(event, location).catch(() => 'failed' as const)]);
  if (relay === 'sent' || telegram === 'sent') return 'sent';
  return relay === 'no_family' && telegram === 'off' ? 'no_family' : 'failed';
}
