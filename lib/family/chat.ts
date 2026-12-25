/**
 * Short messages from a family member to the parent's phone (sealed with the family key like every item).
 * Suggested messages are kind words and reminders to check in — never medical advice and never a word about
 * stopping, starting or changing a medicine or dose (safety rule 3). The member may also type their own words.
 */
export const PRESET_MESSAGES = ['medicine', 'sugar', 'callLater', 'water', 'love', 'eat'] as const;
export type PresetId = (typeof PRESET_MESSAGES)[number];

export const MESSAGE_MAX_CHARS = 200;

export interface MessagePayload {
  mid: string;
  preset?: PresetId;
  /** The words as the sender saw them (the parent's phone shows its own-language version of a preset). */
  text: string;
  at: number;
}

export function checkMessage(x: unknown): MessagePayload | null {
  const m = x as Record<string, unknown> | null;
  if (!m || typeof m !== 'object') return null;
  if (typeof m.mid !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(m.mid)) return null;
  if (typeof m.text !== 'string') return null;
  const text = m.text.replace(/\s+/g, ' ').trim().slice(0, MESSAGE_MAX_CHARS);
  if (!text) return null;
  const preset = typeof m.preset === 'string' && (PRESET_MESSAGES as readonly string[]).includes(m.preset) ? (m.preset as PresetId) : undefined;
  const at = Number(m.at);
  return { mid: m.mid, text, at: Number.isFinite(at) && at > 0 ? at : 0, ...(preset ? { preset } : {}) };
}
