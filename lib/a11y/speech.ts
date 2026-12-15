/**
 * Simple mode read-aloud. The button appears only if the phone has a speech voice for the app's language — for
 * Bangla that means a real Bangla voice (an English voice reading Bangla text is worse than nothing).
 */
export interface VoiceLike {
  lang: string;
  name: string;
  localService?: boolean;
}

/** The best voice for a locale ("bn" or "en"), or null when the phone has none. Prefers on-device voices. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], locale: string): V | null {
  const want = locale.toLowerCase().split(/[-_]/)[0]!;
  const matches = voices.filter((v) => v.lang.toLowerCase().replace('_', '-').split('-')[0] === want);
  if (!matches.length) return null;
  const bd = matches.filter((v) => /-bd$/i.test(v.lang.replace('_', '-')));
  const pool = bd.length ? bd : matches;
  return pool.find((v) => v.localService) ?? pool[0]!;
}
