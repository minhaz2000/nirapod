/**
 * Voice reminders (pure). A family member records up to VOICE_MAX_SECONDS ("Amma, time for your medicine"), picks a
 * time and what it is about, and sends it sealed with the family key to the parent's phone. The parent's phone keeps
 * it in IndexedDB and plays it at that time every day (falling back to the normal reminder sound if playback fails).
 * The app never adds anything about doses to a voice reminder.
 */
import { VOICE_MAX_SECONDS } from '@/config/family';
import { parseHHMM } from './checkin';

/** What the recorder may produce, best first: webm/opus (Chrome, Android) and mp4/aac (iPhone Safari). */
export const RECORDER_MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac'] as const;

const ALLOWED_BASE = new Set(['audio/webm', 'audio/mp4', 'audio/aac', 'audio/x-m4a']);

/** Picks the first format this browser can record, or null (no voice recording on this phone). */
export function pickRecorderMime(isTypeSupported: (mime: string) => boolean): string | null {
  for (const m of RECORDER_MIMES) {
    try {
      if (isTypeSupported(m)) return m;
    } catch {
      /* some browsers throw for unknown types */
    }
  }
  return null;
}

/** Only webm/opus and mp4/aac audio are accepted (anything else in a received item is dropped). */
export function isAllowedVoiceMime(mime: unknown): mime is string {
  if (typeof mime !== 'string' || mime.length > 60) return false;
  return ALLOWED_BASE.has(mime.split(';')[0]!.trim().toLowerCase());
}

/** What a voice reminder is about (a preset label shown with it; the voice itself says the rest). */
export const VOICE_KINDS = ['medicine', 'glucose', 'meal', 'walk', 'general'] as const;
export type VoiceKind = (typeof VOICE_KINDS)[number];

/**
 * How a voice message plays on the parent's phone: 'daily' at `time` every day (a voice reminder), 'now' as soon
 * as it arrives, or 'once' at `playAt`. Older senders omit it (= 'daily').
 */
export const VOICE_MODES = ['daily', 'now', 'once'] as const;
export type VoiceMode = (typeof VOICE_MODES)[number];
/** A scheduled message may be at most this far ahead. */
export const VOICE_MAX_AHEAD_MS = 7 * 86_400_000;

/** Sent inside the sealed 'voice' item. `audio` is base64url. */
export interface VoicePayload {
  mode?: VoiceMode;
  /** 'once': when to play (ms since epoch). */
  playAt?: number;
  /** Reminder id chosen by the sender (to replace or remove it later). */
  rid: string;
  time: string;
  kind: VoiceKind;
  mime: string;
  seconds: number;
  audio: string;
}

const RID = /^[A-Za-z0-9_-]{22}$/;

/** Validates a received payload; returns null for anything malformed (the item is then dropped). */
export function checkVoicePayload(p: unknown): VoicePayload | null {
  if (!p || typeof p !== 'object') return null;
  const v = p as Record<string, unknown>;
  if (typeof v.rid !== 'string' || !RID.test(v.rid)) return null;
  if (typeof v.time !== 'string' || !parseHHMM(v.time)) return null;
  if (typeof v.kind !== 'string' || !(VOICE_KINDS as readonly string[]).includes(v.kind)) return null;
  if (!isAllowedVoiceMime(v.mime)) return null;
  const seconds = Number(v.seconds);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > VOICE_MAX_SECONDS + 1) return null;
  if (typeof v.audio !== 'string' || !/^[A-Za-z0-9_-]+$/.test(v.audio)) return null;
  const mode = v.mode === undefined ? 'daily' : v.mode;
  if (typeof mode !== 'string' || !(VOICE_MODES as readonly string[]).includes(mode)) return null;
  const playAt = Number(v.playAt);
  if (mode === 'once' && (!Number.isFinite(playAt) || playAt <= 0)) return null;
  return {
    rid: v.rid,
    time: v.time,
    kind: v.kind as VoiceKind,
    mime: v.mime,
    seconds: Math.round(seconds * 10) / 10,
    audio: v.audio,
    ...(mode !== 'daily' ? { mode: mode as VoiceMode } : {}),
    ...(mode === 'once' ? { playAt: Math.round(playAt) } : {}),
  };
}

export interface VoiceSchedule {
  id: string;
  time: string;
  active: boolean;
}

function at(dayMs: number, hhmm: string): number {
  const [h, m] = parseHHMM(hhmm)!;
  const d = new Date(dayMs);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

/** One-off messages ('now' or 'once') that should play now: not played yet and their time has come. */
export function dueVoiceMessages<T extends VoiceSchedule & { mode?: VoiceMode; playAt?: number; playedAt?: number }>(now: number, list: readonly T[]): T[] {
  return list
    .filter((r) => r.active && !r.playedAt && (r.mode === 'now' || (r.mode === 'once' && (r.playAt ?? Infinity) <= now)))
    .sort((a, b) => (a.playAt ?? 0) - (b.playAt ?? 0));
}

/** Voice reminders whose daily time falls in (since, now], with the time they were due. */
export function dueVoiceReminders<T extends VoiceSchedule & { mode?: VoiceMode }>(since: number, now: number, list: readonly T[]): Array<{ reminder: T; at: number }> {
  const out: Array<{ reminder: T; at: number }> = [];
  for (const r of list) {
    if (!r.active || !parseHHMM(r.time) || (r.mode && r.mode !== 'daily')) continue;
    for (const day of [now - 86_400_000, now]) {
      const t = at(day, r.time);
      if (t > since && t <= now) out.push({ reminder: r, at: t });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Recording length shown as "0:07". */
export const formatSeconds = (s: number) => `0:${String(Math.min(59, Math.round(s))).padStart(2, '0')}`;

/** "Once at HH:MM": the next time that clock time comes (today if still ahead, else tomorrow), local time. */
export function nextPlayAt(hhmm: string, now: Date): number {
  const [h, m] = parseHHMM(hhmm) ?? [20, 0];
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at.getTime();
}
