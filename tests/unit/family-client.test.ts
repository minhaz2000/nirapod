import { describe, expect, it } from 'vitest';
import { checkinStatus, deadlineToday } from '@/lib/family/checkin';
import {
  alertPayload,
  approveDevice,
  createFamily,
  advancePairCode,
  answerPairCode,
  startPairCode,
  inviteOf,
  joinFamily,
  joinRequests,
  leaveFamily,
  poll,
  removeDevice,
  sendAlert,
  sendCheckin,
  setCheckinDeadline,
} from '@/lib/family/client';
import { seal } from '@/lib/family/crypto';
import { MemoryStore } from '@/lib/family/relay';
import { MemoryTransport } from '@/lib/family/transport';

async function paired() {
  const store = new MemoryStore();
  const t = new MemoryTransport(store);
  let parent = await createFamily(t);
  let child = await joinFamily(t, inviteOf(parent), { myName: 'Rafi', parentLabel: 'Amma', parentPhone: '+880 1711-000000' });
  const [req] = await joinRequests(t, parent);
  expect(req!.name).toBe('Rafi');
  parent = await approveDevice(t, parent, req!);
  child = (await poll(t, child)).state;
  expect(child.status).toBe('approved');
  return { t, store, parent, child };
}

describe('family client flow (in-memory relay)', () => {
  it('pairing: the child is pending until the parent approves; the phone number stays on the child phone', async () => {
    const t = new MemoryTransport();
    const parent = await createFamily(t);
    const child = await joinFamily(t, inviteOf(parent), { myName: 'Rafi', parentLabel: 'Abba', parentPhone: '01711-000000' });
    expect(child.status).toBe('pending');
    expect((await poll(t, child)).state.status).toBe('pending');
    expect(child.parentPhone).toBe('01711000000');
  });

  it('a join request sealed with another key shows as unreadable (name null)', async () => {
    const t = new MemoryTransport();
    const parent = await createFamily(t);
    const fake = { f: parent.familyId, k: (await createFamily(t)).keys[0]! };
    await joinFamily(t, fake, { myName: 'Intruder', parentLabel: 'x' });
    const reqs = await joinRequests(t, parent);
    expect(reqs).toEqual([{ id: expect.any(String), name: null, pub: null }]);
    await expect(approveDevice(t, parent, reqs[0]!)).rejects.toThrow();
  });

  it('6-digit code: the phones agree a key, both see the same number, the parent still approves', async () => {
    const t = new MemoryTransport();
    let parent = await createFamily(t);
    let session = await startPairCode(t, parent);
    expect(session.code).toMatch(/^\d{6}$/);
    expect(await advancePairCode(t, parent, session)).toBe(session); // nobody answered yet
    const a = await answerPairCode(t, session.code, { stepMs: 5 });
    session = await advancePairCode(t, parent, session);
    expect(session.vnum).toBe(a.vnum);
    const invite = await a.invite;
    expect(invite).toEqual(inviteOf(parent));
    const child = await joinFamily(t, invite, { myName: 'Rafi', parentLabel: 'Amma', vnum: a.vnum });
    expect(child.status).toBe('pending');
    expect(child.pairVnum).toBe(a.vnum);
    const [req] = await joinRequests(t, parent);
    expect(req).toMatchObject({ name: 'Rafi', vnum: a.vnum });
    parent = await approveDevice(t, parent, req!);
    expect((await poll(t, child)).state.status).toBe('approved');
    // Single use: the same code cannot be answered again.
    await expect(answerPairCode(t, session.code)).rejects.toMatchObject({ status: 404 });
  });

  it('6-digit code: a second phone cannot take a code already answered', async () => {
    const t = new MemoryTransport();
    const parent = await createFamily(t);
    const session = await startPairCode(t, parent);
    await answerPairCode(t, session.code, { stepMs: 5 });
    await expect(answerPairCode(t, session.code)).rejects.toMatchObject({ status: 409 });
  });

  it('check-in, deadline setting and alerts reach the child; the relay keeps only ciphertext', async () => {
    const { t, store, parent: p0, child: c0 } = await paired();
    let parent = await setCheckinDeadline(t, p0, '09:30');
    parent = await sendCheckin(t, parent, 1_000_000);
    await sendAlert(t, parent, alertPayload('low_sugar', 1_000_500, { lat: 23.810331, lng: 90.412521 }));
    const dump = JSON.stringify(await Promise.all(store.keys().map((k) => store.get(k))));
    for (const plain of ['low_sugar', '09:30', '23.81', 'Rafi', 'Amma']) expect(dump).not.toContain(plain);
    const r = await poll(t, c0);
    expect(r.state.checkinDeadline).toBe('09:30');
    expect(r.state.lastCheckinAt).toBe(1_000_000);
    expect(r.alerts).toEqual([{ id: expect.any(String), event: 'low_sugar', at: 1_000_500, location: { lat: 23.81033, lng: 90.41252 }, seen: false }]);
    expect(store.keys().filter((k) => !k.startsWith('fam:rl:'))).toEqual([`fam:${c0.familyId}`]); // items deleted once received; only the family record (and 1-minute rate counters) left
    expect((await poll(t, r.state)).alerts).toEqual([]);
  });

  it('alert payload has only event, time and optional location', () => {
    expect(Object.keys(alertPayload('emergency_999', 5))).toEqual(['event', 'at']);
    expect(Object.keys(alertPayload('emergency_999', 5, { lat: 1, lng: 2 }))).toEqual(['event', 'at', 'location']);
  });

  it('removing a device rotates the key: the others get it, the removed one cannot read new items', async () => {
    const { t, parent: p0, child } = await paired();
    let second = await joinFamily(t, inviteOf(p0), { myName: 'Mina', parentLabel: 'Amma' });
    const req = (await joinRequests(t, p0)).find((r) => r.name === 'Mina')!;
    let parent = await approveDevice(t, p0, req);
    second = (await poll(t, second)).state;

    parent = await removeDevice(t, parent, child.deviceId);
    expect(parent.keys[0]).not.toBe(p0.keys[0]);
    second = (await poll(t, second)).state;
    expect(second.keys[0]).toBe(parent.keys[0]);
    expect((await poll(t, child)).removed).toBe(true);

    await sendAlert(t, parent, alertPayload('emergency_999', 7));
    expect((await poll(t, second)).alerts.map((a) => a.event)).toEqual(['emergency_999']);
    // Even holding a copy of the new item, the removed phone's old key cannot open it.
    const item = await seal(parent.keys[0]!, parent.familyId, 'alert', { event: 'x' });
    const { open } = await import('@/lib/family/crypto');
    await expect(open(child.keys[0]!, parent.familyId, 'alert', item)).rejects.toThrow();
  });

  it('tampered items are dropped and still acknowledged', async () => {
    const { t, parent, child } = await paired();
    const bad = await seal(parent.keys[0]!, parent.familyId, 'checkin', { at: 5 });
    await t.request('POST', 'send', `Bearer ${parent.familyId}.${parent.deviceId}.${parent.token}`, { type: 'alert', item: bad });
    const r = await poll(t, child);
    expect(r.alerts).toEqual([]);
    expect((await t.request<{ items: unknown[] }>('GET', 'inbox', `Bearer ${child.familyId}.${child.deviceId}.${child.token}`)).items).toEqual([]);
  });

  it('leave: a parent leaving closes the family for everyone', async () => {
    const { t, store, parent, child } = await paired();
    await leaveFamily(t, parent);
    expect((await poll(t, child)).removed).toBe(true);
    expect(store.keys().filter((k) => !k.startsWith('fam:rl:'))).toEqual([]);
    await leaveFamily(t, child); // already gone: no error
  });
});

describe('check-in status on the child phone', () => {
  const at = (h: number, m = 0, day = 15) => new Date(2026, 10, day, h, m);
  it('done after a check-in today, waiting before the deadline, missed after it', () => {
    expect(checkinStatus(at(8).getTime(), '10:00', at(9))).toBe('done');
    expect(checkinStatus(undefined, '10:00', at(9, 59))).toBe('waiting');
    expect(checkinStatus(undefined, '10:00', at(10))).toBe('missed');
    expect(checkinStatus(at(8, 0, 14).getTime(), '10:00', at(11))).toBe('missed'); // yesterday's check-in does not count
    expect(checkinStatus(at(11).getTime(), '10:00', at(11, 30))).toBe('done'); // late check-in clears it
  });
  it('a bad deadline falls back to 10:00', () => {
    expect(deadlineToday('25:00', at(1))).toBe(at(10).getTime());
  });
});
