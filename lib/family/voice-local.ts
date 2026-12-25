'use client';
/**
 * Voice reminders on the phone: recording (MediaRecorder), storing received clips in IndexedDB (parent's phone), and
 * playing them with the normal reminder sound as the fallback.
 */
import { VOICE_MAX_REMINDERS, VOICE_MAX_SECONDS } from '@/config/family';
import { getDb, type VoiceReminder } from '@/lib/store/db';
import type { ReceivedVoice } from './client';
import { b64url, fromB64url } from './crypto';
import { pickRecorderMime } from './voice';

export function recorderMime(): string | null {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
  return pickRecorderMime((m) => MediaRecorder.isTypeSupported(m));
}

export async function blobToB64(blob: Blob): Promise<string> {
  return b64url(new Uint8Array(await blob.arrayBuffer()));
}

export const b64ToBlob = (b64: string, mime: string) => new Blob([fromB64url(b64)], { type: mime });

export interface Recording {
  blob: Blob;
  mime: string;
  seconds: number;
}

/**
 * Starts recording from the microphone; stops by itself after VOICE_MAX_SECONDS. `stop()` ends early.
 * Resolves `done` with the recording (or rejects if the microphone is not available).
 */
export async function startRecording(onTick?: (seconds: number) => void): Promise<{ stop: () => void; done: Promise<Recording> }> {
  const mime = recorderMime();
  if (!mime) throw new Error('no_recorder');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  const started = Date.now();
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const tick = setInterval(() => onTick?.(Math.min(VOICE_MAX_SECONDS, (Date.now() - started) / 1000)), 250);
  const limit = setTimeout(() => rec.state !== 'inactive' && rec.stop(), VOICE_MAX_SECONDS * 1000);
  const done = new Promise<Recording>((resolve, reject) => {
    rec.onstop = () => {
      clearInterval(tick);
      clearTimeout(limit);
      stream.getTracks().forEach((t) => t.stop());
      const seconds = Math.max(0.1, Math.min(VOICE_MAX_SECONDS, (Date.now() - started) / 1000));
      const type = (rec.mimeType || mime).split(';')[0]!;
      if (!chunks.length) reject(new Error('empty'));
      else resolve({ blob: new Blob(chunks, { type }), mime: type, seconds });
    };
    rec.onerror = () => reject(new Error('recorder'));
  });
  rec.start(250);
  return { stop: () => rec.state !== 'inactive' && rec.stop(), done };
}

// ---------- parent's phone: stored voice reminders ----------

export const VOICES_CHANGED = 'nirapod-voices-changed';
const changed = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(VOICES_CHANGED));

export async function listVoices(): Promise<VoiceReminder[]> {
  try {
    return (await getDb().voices.toArray()).sort((a, b) => a.time.localeCompare(b.time));
  } catch {
    return [];
  }
}

/** Stores new or replaced clips (same sender + id replaces), keeping at most VOICE_MAX_REMINDERS. */
export async function storeVoices(received: readonly ReceivedVoice[], removals: ReadonlyArray<{ from: string; rid: string }>): Promise<void> {
  if (!received.length && !removals.length) return;
  const db = getDb();
  await db.transaction('rw', db.voices, async () => {
    for (const r of removals) {
      const v = await db.voices.get(r.rid);
      if (v && v.from === r.from) await db.voices.delete(r.rid);
    }
    for (const v of received) {
      const existing = await db.voices.get(v.rid);
      if (existing && existing.from !== v.from) continue; // never let one member replace another's reminder
      await db.voices.put({
        id: v.rid,
        from: v.from,
        fromName: v.fromName,
        time: v.time,
        kind: v.kind,
        mime: v.mime,
        seconds: v.seconds,
        audio: b64ToBlob(v.audio, v.mime),
        receivedAt: v.receivedAt,
        active: true,
        ...(v.mode ? { mode: v.mode } : {}),
        ...(v.playAt ? { playAt: v.playAt } : {}),
        ...(v.itemId ? { itemId: v.itemId } : {}),
      });
    }
    const all = (await db.voices.toArray()).sort((a, b) => b.receivedAt - a.receivedAt);
    if (all.length > VOICE_MAX_REMINDERS) await db.voices.bulkDelete(all.slice(VOICE_MAX_REMINDERS).map((v) => v.id));
  });
  changed();
}

export async function markVoicePlayed(id: string, at = Date.now()) {
  await getDb().voices.update(id, { playedAt: at });
  changed();
}

export async function voiceByItem(itemId: string): Promise<VoiceReminder | undefined> {
  return (await listVoices()).find((v) => v.itemId === itemId);
}

export async function setVoiceActive(id: string, active: boolean) {
  await getDb().voices.update(id, { active });
  changed();
}

export async function deleteVoiceLocal(id: string) {
  await getDb().voices.delete(id);
  changed();
}

/** Removes the voice reminders of a device that left or was removed (or all of them). */
export async function clearVoices(from?: string) {
  try {
    if (from) await getDb().voices.where('from').equals(from).delete();
    else await getDb().voices.clear();
    changed();
  } catch {
    /* database not open yet */
  }
}

// ---------- playing ----------

/** The normal reminder sound (two short tones), used when a voice clip cannot be played. */
export async function playBeep(): Promise<boolean> {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return false;
    const ctx = new Ctx();
    if (ctx.state === 'suspended') await ctx.resume();
    if (ctx.state !== 'running') return false;
    for (const [i, f] of [880, 660].entries()) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.value = 0.2;
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.35);
      o.stop(ctx.currentTime + i * 0.35 + 0.3);
    }
    setTimeout(() => void ctx.close().catch(() => undefined), 1200);
    return true;
  } catch {
    return false;
  }
}

export type PlayResult = 'voice' | 'beep' | 'none';

/** Plays the clip; if the phone refuses (format, autoplay, broken file), plays the normal reminder sound instead. */
export async function playVoice(blob: Blob | null | undefined, opts: { beep?: boolean } = {}): Promise<PlayResult> {
  if (blob && blob.size) {
    const url = URL.createObjectURL(blob);
    try {
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
      return 'voice';
    } catch {
      URL.revokeObjectURL(url);
    }
  }
  if (opts.beep === false) return 'none';
  return (await playBeep()) ? 'beep' : 'none';
}
