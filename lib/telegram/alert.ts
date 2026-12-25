/**
 * The Telegram alert (opt-in, plain text — NOT end-to-end encrypted by Nirapod; it passes through n8n and Telegram).
 * It carries only: the event (999 tap, low sugar, a danger-sign screen or a missed check-in), the name the user typed, up to 3 chat ids, the time, a map link
 * (only if the user turned location on) and the language. Never a glucose value, a medicine or a diagnosis.
 */
import { z } from 'zod';
import { TELEGRAM_MAX_CONTACTS } from '@/config/family';
import { redact } from '@/lib/privacy/redact';

export const TELEGRAM_EVENTS = ['low_sugar', 'emergency_999', 'danger_sign', 'missed_checkin'] as const;
export type TelegramEvent = (typeof TELEGRAM_EVENTS)[number];

/** The only fields an alert may have (the request is refused if it carries anything else). */
export const ALERT_FIELDS = ['event', 'displayName', 'chatIds', 'time', 'locationUrl', 'locale'] as const;

export const chatIdSchema = z.string().regex(/^-?\d{1,20}$/);

/** "https://www.google.com/maps?q=23.7104,90.4074" — nothing else is accepted as a location. */
export const MAPS_URL = /^https:\/\/www\.google\.com\/maps\?q=-?\d{1,2}(?:\.\d{1,6})?,-?\d{1,3}(?:\.\d{1,6})?$/;

export const alertRequestSchema = z
  .object({
    event: z.enum(TELEGRAM_EVENTS),
    displayName: z.string().trim().min(1).max(40),
    chatIds: z.array(chatIdSchema).min(1).max(TELEGRAM_MAX_CONTACTS),
    time: z.iso.datetime({ offset: true }),
    locationUrl: z.string().regex(MAPS_URL).optional(),
    locale: z.enum(['bn', 'en']),
  })
  .strict();

export type AlertRequest = z.infer<typeof alertRequestSchema>;

/** The name as shown in the message: personal identifiers (phone numbers, IDs, e-mail…) removed. */
export function cleanDisplayName(name: string): string {
  return redact(name).replace(/\s+/g, ' ').trim().slice(0, 40) || 'Nirapod';
}

/** What is posted to n8n: exactly the allowed fields, with the name redacted and duplicate chat ids removed. */
export function n8nPayload(a: AlertRequest): AlertRequest {
  return {
    event: a.event,
    displayName: cleanDisplayName(a.displayName),
    chatIds: [...new Set(a.chatIds)],
    time: a.time,
    ...(a.locationUrl ? { locationUrl: a.locationUrl } : {}),
    locale: a.locale,
  };
}

export function mapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${Math.round(lat * 1e5) / 1e5},${Math.round(lng * 1e5) / 1e5}`;
}
