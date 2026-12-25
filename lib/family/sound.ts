'use client';
/**
 * Sound on the parent's phone. Browsers block audio that starts without a tap first, so the parent taps
 * "Turn on sound" once; the choice is saved on this phone. After that, voice messages play by themselves while the
 * app is open — in the same visit after any tap, and on Android also on later visits once Nirapod is added to the
 * home screen. When a phone still refuses, a big Play button is shown instead (never a silent failure).
 */
const KEY = 'nirapod.sound.on';

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

let ctx: AudioContext | null = null;

/** Resumes an audio context inside a user tap so later playback in this visit is allowed. */
export async function unlockAudio(): Promise<boolean> {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return false;
    ctx ??= new Ctx();
    if (ctx.state === 'suspended') await ctx.resume();
    // A silent, very short buffer: counts as "played" for the browser's autoplay rules.
    const b = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.connect(ctx.destination);
    src.start(0);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

/** The one-time "Turn on sound" tap: saved on this phone. */
export async function enableSound(): Promise<void> {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* private mode: works for this visit */
  }
  await unlockAudio();
  window.dispatchEvent(new Event(SOUND_CHANGED));
}

export const SOUND_CHANGED = 'nirapod-sound-changed';

/** With sound on, the first tap anywhere in a visit unlocks audio for the rest of the visit. */
export function unlockOnFirstTouch(): () => void {
  const on = () => {
    if (soundEnabled()) void unlockAudio();
  };
  window.addEventListener('pointerdown', on, { once: true, capture: true });
  return () => window.removeEventListener('pointerdown', on, { capture: true });
}
