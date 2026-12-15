import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { approveDevice, createFamily, inviteOf, joinFamily, joinRequests, poll, sendProposal, shareMeds } from '@/lib/family/client';
import { acceptProposal, declineProposal } from '@/lib/family/parent-local';
import { MemoryStore } from '@/lib/family/relay';
import { medOptions } from '@/lib/family/remote';
import { MemoryTransport } from '@/lib/family/transport';
import { addPlan, listPlans } from '@/lib/store/care';
import { ME } from '@/lib/store/db';
import { getSettings } from '@/lib/store/settings';

describe("accepting a proposal on the parent's phone (IndexedDB)", () => {
  it('changes only the reminder time of the saved medicine, and simple mode only after Accept', async () => {
    const id = await addPlan({
      personId: ME,
      brand: 'Napa',
      generic: 'Paracetamol',
      strength: '500 mg',
      instructions: '1+1+1 after meal',
      times: ['08:00', '14:00', '22:00'],
      startDate: 0,
      endDate: null,
      source: 'prescription',
      active: true,
    });
    const t = new MemoryTransport(new MemoryStore());
    let parent = await createFamily(t);
    let child = await joinFamily(t, inviteOf(parent), { myName: 'Rafi', parentLabel: 'Amma' });
    for (const r of await joinRequests(t, parent)) parent = await approveDevice(t, parent, r);
    child = (await poll(t, child)).state;
    parent = await shareMeds(t, parent, medOptions(await listPlans(ME)));
    child = (await poll(t, child)).state;
    const key = child.meds![0]!.key;

    child = await sendProposal(t, child, { kind: 'reminder', medKey: key, slot: 1, from: '14:00', time: '13:00' }, 'Napa 500 mg');
    child = await sendProposal(t, child, { kind: 'simple', on: true }, '');
    child = await sendProposal(t, child, { kind: 'reminder', medKey: key, slot: 0, from: '08:00', time: '07:00' }, 'Napa 500 mg');
    parent = (await poll(t, parent)).state;
    const [move, simple, declined] = parent.proposals!;

    // Received but not accepted: nothing changed yet.
    expect((await listPlans(ME))[0]!.times).toEqual(['08:00', '14:00', '22:00']);
    expect((await getSettings()).simpleMode).toBeFalsy();

    let r = await acceptProposal(t, parent, move!.p.pid);
    expect(r.result).toBe('accepted');
    const after = (await listPlans(ME)).find((p) => p.id === id)!;
    expect(after.times).toEqual(['08:00', '13:00', '22:00']);
    expect(after.instructions).toBe('1+1+1 after meal');
    expect(after.strength).toBe('500 mg');
    expect(after.brand).toBe('Napa');

    r = await acceptProposal(t, r.state, simple!.p.pid);
    expect((await getSettings()).simpleMode).toBe(true);
    parent = await declineProposal(t, r.state, declined!.p.pid);
    expect((await listPlans(ME))[0]!.times[0]).toBe('08:00');
    expect(parent.proposals).toEqual([]);

    // The same proposal again (already answered) is out of date.
    expect((await acceptProposal(t, parent, move!.p.pid)).result).toBe('stale');
    child = (await poll(t, child)).state;
    expect(child.sentProposals!.map((x) => x.result)).toEqual(['declined', 'accepted', 'accepted']);
  });
});
