/**
 * Family Plan plate sharing (Premium). After a plate scan the parent may share the food names, the signal colour
 * and, only if they choose, a plate photo downscaled to at most 640 px (JPEG). Food photos only: the skin page has
 * no share button, and skin photos never leave the phone (rule 9). Children react with one of 4 emoji and a short
 * preset message — never free text, and never advice about food or medicine.
 */
import { PLATE_PHOTO_MAX_BYTES, PLATE_PHOTO_MAX_PX } from '@/config/family';

export const PLATE_SIGNALS = ['green', 'amber', 'red'] as const;
export type PlateSignal = (typeof PLATE_SIGNALS)[number];

export const REACTION_EMOJI = ['👏', '❤️', '💪', '🙂'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJI)[number];

/** Preset messages (translated on each phone): kind words only, no advice. */
export const REACTION_MESSAGES = ['wellDone', 'looksGood', 'proud', 'thanks'] as const;
export type ReactionMessage = (typeof REACTION_MESSAGES)[number];

export interface PlateFood {
  /** Model class id (each phone translates it). */
  cls: string;
  /** Name as shown on the parent's phone (used if the class is unknown). */
  name: string;
}

export interface PlatePayload {
  sid: string;
  foods: PlateFood[];
  signal: PlateSignal;
  takenAt: number;
  /** "data:image/jpeg;base64,…", only if the parent chose to include the photo. */
  photo?: string;
}

export interface ReactionPayload {
  sid: string;
  emoji: ReactionEmoji;
  msg: ReactionMessage;
  at: number;
}

const MAX_FOODS = 12;
const JPEG_PREFIX = 'data:image/jpeg;base64,';
/** Base64 grows bytes by 4/3. */
export const PLATE_PHOTO_MAX_CHARS = JPEG_PREFIX.length + Math.ceil((PLATE_PHOTO_MAX_BYTES * 4) / 3);

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');

/** Size to draw a w×h photo so its longest side is at most `max` px (never enlarged). */
export function fitWithin(w: number, h: number, max = PLATE_PHOTO_MAX_PX): { w: number; h: number } {
  if (!(w > 0 && h > 0)) return { w: 0, h: 0 };
  const scale = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

export function isPlatePhoto(v: unknown): v is string {
  return typeof v === 'string' && v.startsWith(JPEG_PREFIX) && v.length <= PLATE_PHOTO_MAX_CHARS && /^[A-Za-z0-9+/]+=*$/.test(v.slice(JPEG_PREFIX.length));
}

/** Only food names, the signal, the time and (optional) a small JPEG are kept; anything else is dropped. */
export function checkPlate(v: unknown): PlatePayload | null {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p.sid !== 'string' || !/^[\w-]{6,40}$/.test(p.sid)) return null;
  if (!PLATE_SIGNALS.includes(p.signal as PlateSignal)) return null;
  const takenAt = Number(p.takenAt);
  if (!Number.isFinite(takenAt) || takenAt <= 0) return null;
  if (!Array.isArray(p.foods) || p.foods.length > MAX_FOODS) return null;
  const foods: PlateFood[] = [];
  for (const f of p.foods as Array<Record<string, unknown>>) {
    const cls = clip(f?.cls, 40);
    const name = clip(f?.name, 40) || cls;
    if (!name) return null;
    foods.push({ cls, name });
  }
  if (p.photo !== undefined && !isPlatePhoto(p.photo)) return null;
  return { sid: p.sid, foods, signal: p.signal as PlateSignal, takenAt, ...(p.photo !== undefined ? { photo: p.photo as string } : {}) };
}

export function checkReaction(v: unknown): ReactionPayload | null {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p.sid !== 'string' || !/^[\w-]{6,40}$/.test(p.sid)) return null;
  if (!REACTION_EMOJI.includes(p.emoji as ReactionEmoji) || !REACTION_MESSAGES.includes(p.msg as ReactionMessage)) return null;
  const at = Number(p.at);
  if (!Number.isFinite(at) || at <= 0) return null;
  return { sid: p.sid, emoji: p.emoji as ReactionEmoji, msg: p.msg as ReactionMessage, at };
}
