'use client';
/**
 * Telegram alert on the phone: settings and linked chats in IndexedDB, linking by a one-time code, and sending the
 * alert. Sending never blocks or delays the 999 call or the low-sugar guidance; failures are silent.
 */
import { TELEGRAM_MAX_CONTACTS } from '@/config/family';
import { randomId } from '@/lib/family/crypto';
import { getDb, type TelegramSettings } from '@/lib/store/db';
import { mapsUrl, type TelegramEvent } from './alert';

export const TELEGRAM_CHANGED = 'nirapod-telegram-changed';

export function defaultTelegram(): TelegramSettings {
  return { id: 'telegram', enabled: false, displayName: '', deviceKey: randomId(), shareLocation: false, contacts: [] };
}

export async function loadTelegram(): Promise<TelegramSettings> {
  try {
    const s = await getDb().telegram.get('telegram');
    if (s) return s;
    const fresh = defaultTelegram();
    await getDb().telegram.put(fresh);
    return fresh;
  } catch {
    return defaultTelegram();
  }
}

export async function saveTelegram(s: TelegramSettings): Promise<void> {
  await getDb().telegram.put(s);
  window.dispatchEvent(new Event(TELEGRAM_CHANGED));
}

export interface TelegramStatus {
  connected: boolean;
  bot: string | null;
  /** direct: this server talks to Telegram itself; n8n: through an n8n workflow. */
  mode?: 'direct' | 'n8n';
}

export async function telegramStatus(): Promise<TelegramStatus> {
  try {
    const r = await fetch('/api/family/telegram/status', { cache: 'no-store' });
    if (!r.ok) return { connected: false, bot: null };
    return (await r.json()) as TelegramStatus;
  } catch {
    return { connected: false, bot: null };
  }
}

async function post<T>(path: string, s: TelegramSettings, body: unknown, keepalive = false): Promise<{ status: number; data: T }> {
  const r = await fetch(path, {
    method: 'POST',
    // keepalive: the request still goes out when the 999 tap sends the page to the phone's dialer.
    keepalive,
    headers: { 'content-type': 'application/json', 'x-nirapod-device': s.deviceKey },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: (await r.json().catch(() => ({}))) as T };
}

export interface LinkCode {
  code: string;
  link: string;
  expiresAt: number;
}

export async function createLinkCode(s: TelegramSettings, locale: 'bn' | 'en'): Promise<LinkCode> {
  const r = await post<LinkCode>('/api/family/telegram/code', s, { displayName: s.displayName, locale });
  if (r.status !== 200) throw new Error(String(r.status));
  return r.data;
}

export type CheckResult = { status: 'pending' } | { status: 'expired' } | { status: 'linked'; chatId: string; firstName: string };

export async function checkLinkCode(s: TelegramSettings, code: string): Promise<CheckResult> {
  const r = await post<CheckResult>('/api/family/telegram/check', s, { code });
  if (r.status === 404) return { status: 'expired' };
  if (r.status !== 200) throw new Error(String(r.status));
  return r.data;
}

/** Adds a linked chat (at most TELEGRAM_MAX_CONTACTS; the same chat replaces its old entry). */
export function addContact(s: TelegramSettings, chatId: string, firstName: string, now = Date.now()): TelegramSettings {
  const others = s.contacts.filter((c) => c.chatId !== chatId);
  return { ...s, contacts: [...others, { chatId, firstName: firstName.slice(0, 40), linkedAt: now }].slice(-TELEGRAM_MAX_CONTACTS) };
}

export const removeContact = (s: TelegramSettings, chatId: string): TelegramSettings => ({ ...s, contacts: s.contacts.filter((c) => c.chatId !== chatId) });

/** The JSON sent to /api/family/alert: nothing but these fields. */
export function telegramAlertBody(
  s: TelegramSettings,
  event: TelegramEvent,
  locale: 'bn' | 'en',
  now: number,
  location: { lat: number; lng: number } | null,
) {
  return {
    event,
    displayName: s.displayName.trim() || 'Nirapod',
    chatIds: s.contacts.map((c) => c.chatId).slice(0, TELEGRAM_MAX_CONTACTS),
    time: new Date(now).toISOString(),
    ...(s.shareLocation && location ? { locationUrl: mapsUrl(location.lat, location.lng) } : {}),
    locale,
  };
}

export type TelegramAlertResult = 'sent' | 'off' | 'failed';

/** The last alert's result, kept on this phone so the Telegram card can say what happened (and why). */
export interface TelegramLast {
  at: number;
  event: TelegramEvent;
  result: 'sent' | 'failed' | 'rate_limited' | 'not_connected' | 'offline';
  reasons?: string[];
}
const LAST_KEY = 'nirapod.telegram.last';

export function lastTelegramAlert(): TelegramLast | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as TelegramLast | null;
    return v && typeof v.at === 'number' ? v : null;
  } catch {
    return null;
  }
}

function rememberLast(v: TelegramLast) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(v));
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(TELEGRAM_CHANGED));
}

/** The 999 tap opens the dialer at once: wait for the location at most this long (a cached fix comes at once). */
const URGENT_LOCATION_MS = 1200;

export async function sendTelegramAlert(
  event: TelegramEvent,
  getLocation: () => Promise<{ lat: number; lng: number } | null>,
): Promise<TelegramAlertResult> {
  const s = await loadTelegram();
  if (!s.enabled || !s.contacts.length) return 'off';
  const locale = document.documentElement.lang === 'en' ? 'en' : 'bn';
  const location = !s.shareLocation
    ? null
    : event === 'emergency_999'
      ? await Promise.race([getLocation(), new Promise<null>((r) => setTimeout(() => r(null), URGENT_LOCATION_MS))])
      : await getLocation();
  try {
    const r = await post<{ ok?: boolean; error?: string; reasons?: string[] }>('/api/family/alert', s, telegramAlertBody(s, event, locale, Date.now(), location), true);
    const result: TelegramLast['result'] =
      r.status === 200 ? 'sent' : r.status === 429 ? 'rate_limited' : r.status === 503 ? 'not_connected' : 'failed';
    rememberLast({ at: Date.now(), event, result, ...(r.data.reasons?.length ? { reasons: r.data.reasons.slice(0, 3) } : {}) });
    return r.status === 200 ? 'sent' : 'failed';
  } catch {
    rememberLast({ at: Date.now(), event, result: 'offline' });
    return 'failed';
  }
}

export interface TelegramTestResult {
  status: number;
  error?: string;
  mode?: 'direct' | 'n8n';
  results?: Array<{ chatId: string; ok: boolean; reason?: string }>;
  webhook?: { set: boolean; ours: boolean; host: string | null; pending: number; lastError: string | null } | null;
  note?: string;
}

/** "Send test message": the server sends a test text to each linked chat and says what Telegram answered. */
export async function sendTelegramTest(s: TelegramSettings, locale: 'bn' | 'en'): Promise<TelegramTestResult> {
  try {
    const r = await post<Omit<TelegramTestResult, 'status'>>('/api/family/telegram/test', s, {
      displayName: s.displayName.trim() || 'Nirapod',
      chatIds: s.contacts.map((c) => c.chatId).slice(0, TELEGRAM_MAX_CONTACTS),
      locale,
    });
    return { status: r.status, ...r.data };
  } catch {
    return { status: 0, error: 'offline' };
  }
}
