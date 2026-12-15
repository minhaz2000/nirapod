/**
 * Family Plan step 2: voice reminders, refill alerts and the monthly summary — the pure rules and the encrypted flow
 * through the in-memory relay.
 */
import { describe, expect, it } from 'vitest';
import { RELAY_SIZE_LIMITS, VOICE_MAX_SECONDS } from '@/config/family';
import { REFILL_WARNING_DAYS } from '@/config/refill';
import { applyStock, needsRefillAlert, parsePills, refillStatus, stockDelta } from '@/lib/care/refill';
import {
  approveDevice,
  createFamily,
  deleteVoice,
  inviteOf,
  joinFamily,
  joinRequests,
  poll,
  sendCheckin,
  sendRefill,
  sendSummary,
  sendVoice,
} from '@/lib/family/client';
import { b64url, randomBytes, randomId, seal } from '@/lib/family/crypto';
import { MemoryStore } from '@/lib/family/relay';
import { buildMonthlySummary, checkSummary, localDay } from '@/lib/family/summary';
import { MemoryTransport } from '@/lib/family/transport';
import { checkVoicePayload, dueVoiceReminders, isAllowedVoiceMime, pickRecorderMime, type VoicePayload } from '@/lib/family/voice';
import type { DoseLog, MedicinePlan } from '@/lib/store/db';

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

function voice(over: Partial<VoicePayload> = {}): VoicePayload {
  return { rid: randomId(), time: '21:00', kind: 'medicine', mime: 'audio/webm', seconds: 4.2, audio: b64url(randomBytes(3000)), ...over };
}

/** Parent + two children (Rafi, Mina), all approved. */
async function family() {
  const store = new MemoryStore();
  const t = new MemoryTransport(store);
  let parent = await createFamily(t);
  let rafi = await joinFamily(t, inviteOf(parent), { myName: 'Rafi', parentLabel: 'Amma' });
  let mina = await joinFamily(t, inviteOf(parent), { myName: 'Mina', parentLabel: 'Amma' });
  for (const r of await joinRequests(t, parent)) parent = await approveDevice(t, parent, r);
  rafi = (await poll(t, rafi)).state;
  mina = (await poll(t, mina)).state;
  return { t, store, parent, rafi, mina };
}

const comet = (over: Partial<MedicinePlan> = {}): MedicinePlan => ({
  id: 1,
  personId: 'me',
  brand: 'Comet',
  generic: 'Metformin Hydrochloride',
  strength: '500 mg',
  instructions: '1+0+1',
  times: ['08:00', '21:00'],
  startDate: at(2026, 12, 1),
  endDate: null,
  source: 'prescription',
  active: true,
  ...over,
});

describe('voice reminders (pure)', () => {
  it('records webm/opus where supported, mp4/aac on iPhone Safari, nothing if neither', () => {
    expect(pickRecorderMime((m) => m.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(pickRecorderMime((m) => m === 'audio/mp4')).toBe('audio/mp4');
    expect(pickRecorderMime((m) => m === 'audio/aac')).toBe('audio/aac');
    expect(pickRecorderMime(() => false)).toBeNull();
    expect(
      pickRecorderMime(() => {
        throw new Error('x');
      }),
    ).toBeNull();
  });

  it('accepts only webm and mp4/aac audio', () => {
    for (const m of ['audio/webm', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/aac', 'audio/x-m4a']) expect(isAllowedVoiceMime(m), m).toBe(true);
    for (const m of ['audio/wav', 'video/mp4', 'text/html', 'image/png', '', 42]) expect(isAllowedVoiceMime(m), String(m)).toBe(false);
  });

  it(`a received voice reminder must be at most ${VOICE_MAX_SECONDS} s with a valid time, kind and format`, () => {
    expect(checkVoicePayload(voice())).not.toBeNull();
    expect(checkVoicePayload(voice({ seconds: VOICE_MAX_SECONDS }))).not.toBeNull();
    expect(checkVoicePayload(voice({ seconds: 45 }))).toBeNull();
    expect(checkVoicePayload(voice({ seconds: 0 }))).toBeNull();
    expect(checkVoicePayload(voice({ time: '25:00' }))).toBeNull();
    expect(checkVoicePayload(voice({ mime: 'audio/wav' }))).toBeNull();
    expect(checkVoicePayload(voice({ kind: 'dose-change' as never }))).toBeNull();
    expect(checkVoicePayload(voice({ rid: 'short' }))).toBeNull();
    expect(checkVoicePayload(voice({ audio: '<script>' }))).toBeNull();
    // Extra fields are dropped: the app never attaches anything else to a voice reminder.
    expect(Object.keys(checkVoicePayload({ ...voice(), dose: '2 tablets' })!).sort()).toEqual(['audio', 'kind', 'mime', 'rid', 'seconds', 'time']);
  });

  it('due daily at its time; switched-off reminders never play', () => {
    const list = [
      { id: 'a', time: '08:00', active: true },
      { id: 'b', time: '21:00', active: true },
      { id: 'c', time: '08:00', active: false },
    ];
    const due = dueVoiceReminders(at(2026, 12, 15, 7, 59), at(2026, 12, 15, 8, 1), list);
    expect(due.map((d) => d.reminder.id)).toEqual(['a']);
    expect(due[0]!.at).toBe(at(2026, 12, 15, 8, 0));
    // Next day again; across midnight the evening one from yesterday is found too.
    expect(dueVoiceReminders(at(2026, 12, 15, 20, 0), at(2026, 12, 16, 8, 0), list).map((d) => d.reminder.id)).toEqual(['b', 'a']);
    expect(dueVoiceReminders(at(2026, 12, 15, 8, 0), at(2026, 12, 15, 8, 30), list)).toEqual([]);
  });
});

describe('refill (pure)', () => {
  it(`default warning is ${REFILL_WARNING_DAYS} days (config)`, () => expect(REFILL_WARNING_DAYS).toBe(5));

  it('Comet 500 mg 1+0+1: 30 pills last 15 days; 10 pills → 5 days → running low', () => {
    expect(refillStatus(comet({ pillsLeft: 30 }))).toEqual({ pillsLeft: 30, daysLeft: 15, low: false });
    expect(refillStatus(comet({ pillsLeft: 12 }))).toEqual({ pillsLeft: 12, daysLeft: 6, low: false });
    expect(refillStatus(comet({ pillsLeft: 10 }))).toEqual({ pillsLeft: 10, daysLeft: 5, low: true });
    expect(refillStatus(comet({ pillsLeft: 0 }))!.low).toBe(true);
  });

  it('counts with the pills-per-dose the user entered (Napa 2 tablets 3 times a day)', () => {
    const napa = comet({ brand: 'Napa', strength: '500 mg', times: ['08:00', '14:00', '21:00'], pillsPerDose: 2, pillsLeft: 36 });
    expect(refillStatus(napa)).toEqual({ pillsLeft: 36, daysLeft: 6, low: false });
    expect(refillStatus({ ...napa, pillsLeft: 30 })!.low).toBe(true);
  });

  it('no count entered → nothing; "as needed" (no times) → pills only, never low', () => {
    expect(refillStatus(comet())).toBeNull();
    expect(refillStatus(comet({ times: [], pillsLeft: 3 }))).toEqual({ pillsLeft: 3, daysLeft: null, low: false });
    expect(refillStatus(comet({ active: false, pillsLeft: 1 }))!.low).toBe(false);
  });

  it('each confirmed dose lowers the count; un-marking gives it back; never below zero', () => {
    expect(stockDelta(undefined, 'taken', 1)).toBe(-1);
    expect(stockDelta('missed', 'taken', 0.5)).toBe(-0.5);
    expect(stockDelta('taken', 'taken', 1)).toBe(0);
    expect(stockDelta('taken', 'missed', 1)).toBe(1);
    expect(stockDelta(undefined, 'missed', 1)).toBe(0);
    expect(applyStock(11, -1)).toBe(10);
    expect(applyStock(0.5, -1)).toBe(0);
  });

  it('alerts once per low spell; a new count starts again', () => {
    expect(needsRefillAlert(comet({ pillsLeft: 10 }))).toBe(true);
    expect(needsRefillAlert(comet({ pillsLeft: 10, refillAlertedAt: 1 }))).toBe(false);
    expect(needsRefillAlert(comet({ pillsLeft: 12 }))).toBe(false);
    expect(needsRefillAlert(comet({ pillsLeft: 11 }))).toBe(true); // 5.5 days → 5 whole days
  });

  it('parses typed counts in English and Bangla digits', () => {
    expect(parsePills('30')).toBe(30);
    expect(parsePills('৩০')).toBe(30);
    expect(parsePills('12.5')).toBe(12.5);
    for (const bad of ['', 'abc', '-3', '99999']) expect(parsePills(bad), bad).toBeNull();
  });
});

describe('monthly summary (pure)', () => {
  const now = at(2026, 12, 15, 22, 0);
  const plan = comet();
  const logs: DoseLog[] = [
    { personId: 'me', medicineId: 1, dueAt: at(2026, 12, 1, 8), status: 'taken', recordedAt: 0 },
    { personId: 'me', medicineId: 1, dueAt: at(2026, 12, 1, 21), status: 'taken', recordedAt: 0 },
    { personId: 'me', medicineId: 1, dueAt: at(2026, 12, 2, 8), status: 'missed', recordedAt: 0 },
    { personId: 'me', medicineId: 1, dueAt: at(2026, 11, 30, 8), status: 'taken', recordedAt: 0 },
  ];
  const readings = [
    { takenAt: at(2026, 12, 2, 9), mmol: 7.0 },
    { takenAt: at(2026, 12, 5, 9), mmol: 3.4 },
    { takenAt: at(2026, 12, 9, 9), mmol: 8.6 },
    { takenAt: at(2026, 11, 28, 9), mmol: 2.9 }, // last month: not counted
  ];

  it('counts check-ins, average sugar (mmol/L), lows below 3.9 and doses taken — this month only', () => {
    const s = buildMonthlySummary(now, { checkinDays: ['2026-12-01', '2026-12-02', '2026-12-02', '2026-11-30', '2026-12-16'], readings, plans: [plan], logs });
    expect(s.month).toBe('2026-12');
    expect(s.days).toBe(15);
    expect(s.checkinDays).toBe(2);
    expect(s.glucose).toEqual({ count: 3, avgMmol: 6.3, lows: 1 });
    expect(s.doses).toEqual({ taken: 2, scheduled: 30 });
    expect(localDay(now)).toBe('2026-12-15');
  });

  it('no readings → average null', () => {
    expect(buildMonthlySummary(now, { checkinDays: [], readings: [], plans: [], logs: [] }).glucose).toEqual({ count: 0, avgMmol: null, lows: 0 });
  });

  it('numbers only: anything else in a received summary is dropped; malformed ones are rejected', () => {
    const s = buildMonthlySummary(now, { checkinDays: [], readings, plans: [plan], logs });
    const got = checkSummary({ ...s, advice: 'Reduce your dose', glucose: { ...s.glucose, note: 'eat less' } })!;
    expect(got).toEqual(s);
    expect(JSON.stringify(got)).not.toMatch(/advice|reduce|eat less/i);
    expect(checkSummary({ ...s, month: 'December' })).toBeNull();
    expect(checkSummary({ ...s, checkinDays: -1 })).toBeNull();
    expect(checkSummary({ ...s, glucose: { ...s.glucose, avgMmol: 'high' } })).toBeNull();
    expect(checkSummary(null)).toBeNull();
  });
});

describe('step 2 through the relay (encrypted)', () => {
  it('a voice reminder goes sealed to the parent only; the parent stores it with the sender name; removal works', async () => {
    const { t, store, parent, rafi, mina } = await family();
    const v = voice();
    const rafi2 = await sendVoice(t, rafi, v, 1000);
    expect(rafi2.sentVoices).toEqual([{ rid: v.rid, time: '21:00', kind: 'medicine', seconds: 4.2, sentAt: 1000 }]);
    // The relay never sees the audio or the time in clear.
    const dump = (await Promise.all(store.keys().map((k) => store.get(k)))).join('\n');
    expect(dump).not.toContain(v.audio.slice(0, 40));
    expect(dump).not.toContain('21:00');

    expect((await poll(t, mina)).voices).toEqual([]); // the other child gets nothing
    const got = await poll(t, parent);
    expect(got.voices).toHaveLength(1);
    expect(got.voices[0]).toMatchObject({ rid: v.rid, from: rafi.deviceId, fromName: 'Rafi', time: '21:00', audio: v.audio });

    const rafi3 = await deleteVoice(t, rafi2, v.rid);
    expect(rafi3.sentVoices).toEqual([]);
    expect((await poll(t, parent)).voiceRemovals).toEqual([{ from: rafi.deviceId, rid: v.rid }]);
  });

  it('a parent cannot send voice reminders; malformed or tampered voice items are dropped', async () => {
    const { t, parent, rafi } = await family();
    await expect(sendVoice(t, parent, voice())).rejects.toThrow();
    await expect(sendVoice(t, rafi, voice({ seconds: 60 }))).rejects.toThrow();
    // A sealed item with the right key but a bad payload (and one with a wrong key) never reaches storage.
    const bad = await seal(rafi.keys[0]!, rafi.familyId, 'voice', { ...voice(), mime: 'text/html' });
    await t.request('POST', 'send', `Bearer ${rafi.familyId}.${rafi.deviceId}.${rafi.token}`, { type: 'voice', item: bad, to: parent.deviceId });
    const wrongKey = await seal((await createFamily(t)).keys[0]!, rafi.familyId, 'voice', voice());
    await t.request('POST', 'send', `Bearer ${rafi.familyId}.${rafi.deviceId}.${rafi.token}`, { type: 'voice', item: wrongKey, to: parent.deviceId });
    expect((await poll(t, parent)).voices).toEqual([]);
  });

  it(`audio over ${RELAY_SIZE_LIMITS.audio / 1024} KB is refused by the relay`, async () => {
    const { t, rafi } = await family();
    const huge = voice({ audio: b64url(new Uint8Array(RELAY_SIZE_LIMITS.audio)) });
    await expect(sendVoice(t, rafi, huge)).rejects.toMatchObject({ status: 413 });
  });

  it('refill alert reaches every family phone with name, strength and days only', async () => {
    const { t, parent, rafi, mina } = await family();
    await sendRefill(t, parent, { brand: 'Comet', strength: '500 mg', daysLeft: 5, at: 42 });
    for (const child of [rafi, mina]) {
      const r = await poll(t, child);
      expect(r.refills).toEqual([{ id: expect.any(String), brand: 'Comet', strength: '500 mg', daysLeft: 5, at: 42, seen: false }]);
      expect(r.state.refills).toHaveLength(1);
    }
  });

  it('monthly summary reaches the children as numbers only; check-in days are recorded on the parent phone', async () => {
    const { t, parent, rafi } = await family();
    const p1 = await sendCheckin(t, parent, at(2026, 12, 1, 8));
    const p2 = await sendCheckin(t, p1, at(2026, 12, 1, 9));
    const p3 = await sendCheckin(t, p2, at(2026, 12, 2, 8));
    expect(p3.checkinDays).toEqual(['2026-12-02', '2026-12-01']);
    const s = buildMonthlySummary(at(2026, 12, 2, 22), { checkinDays: p3.checkinDays!, readings: [{ takenAt: at(2026, 12, 2, 9), mmol: 3.5 }], plans: [], logs: [] });
    const p4 = await sendSummary(t, p3, s, 7);
    expect(p4.lastSummarySentAt).toBe(7);
    const got = (await poll(t, rafi)).state.summaries!;
    expect(got).toEqual([s]);
    expect(got[0]!.checkinDays).toBe(2);
    expect(got[0]!.glucose.lows).toBe(1);
  });
});
