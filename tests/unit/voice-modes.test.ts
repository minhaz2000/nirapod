import { describe, expect, it } from 'vitest';
import { checkVoicePayload, dueVoiceMessages, dueVoiceReminders, nextPlayAt } from '@/lib/family/voice';

const base = { rid: 'r'.repeat(22), time: '20:00', kind: 'general', mime: 'audio/webm', seconds: 3, audio: 'AAAA' };

describe('voice messages: now / once (playAt) / daily', () => {
  it('older payloads without a mode stay daily reminders; bad modes are refused', () => {
    expect(checkVoicePayload(base)?.mode).toBeUndefined();
    expect(checkVoicePayload({ ...base, mode: 'now' })?.mode).toBe('now');
    expect(checkVoicePayload({ ...base, mode: 'once', playAt: 1_000 })).toMatchObject({ mode: 'once', playAt: 1000 });
    expect(checkVoicePayload({ ...base, mode: 'once' })).toBeNull();
    expect(checkVoicePayload({ ...base, mode: 'loud' })).toBeNull();
  });

  it('nextPlayAt: today if still ahead, else tomorrow', () => {
    const now = new Date(2026, 11, 26, 19, 30);
    expect(nextPlayAt('20:00', now)).toBe(new Date(2026, 11, 26, 20, 0).getTime());
    expect(nextPlayAt('08:00', now)).toBe(new Date(2026, 11, 27, 8, 0).getTime());
    expect(nextPlayAt('19:30', now)).toBe(new Date(2026, 11, 27, 19, 30).getTime());
  });

  it('one-off messages are due once; daily reminders keep their own schedule', () => {
    const list = [
      { id: 'a', active: true, time: '20:00', mode: 'now' as const },
      { id: 'b', active: true, time: '20:00', mode: 'once' as const, playAt: 5_000 },
      { id: 'c', active: true, time: '20:00', mode: 'once' as const, playAt: 9_000 },
      { id: 'd', active: true, time: '20:00', mode: 'now' as const, playedAt: 1 },
      { id: 'e', active: true, time: '20:00' },
    ];
    expect(dueVoiceMessages(6_000, list).map((v) => v.id)).toEqual(['a', 'b']);
    const since = new Date(2026, 11, 26, 19, 59).getTime();
    expect(dueVoiceReminders(since, since + 120_000, list).map((x) => x.reminder.id)).toEqual(['e']);
  });
});
