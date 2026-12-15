import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { refillStatus } from '@/lib/care/refill';
import { addPlan, listPlans, markDose, markRefillAlerted, setPillsInHand } from '@/lib/store/care';
import { getDb, type MedicinePlan } from '@/lib/store/db';

describe('pills in hand on the phone (IndexedDB)', () => {
  it('each dose marked taken lowers the count once; un-marking gives it back; a new count resets the alert', async () => {
    const id = await addPlan({
      personId: 'me',
      brand: 'Seclo',
      generic: 'Omeprazole',
      strength: '20 mg',
      instructions: '1+0+1',
      times: ['08:00', '21:00'],
      startDate: 0,
      endDate: null,
      source: 'prescription',
      active: true,
    });
    const plan = async () => (await getDb().medicines.get(id)) as MedicinePlan;
    // No count entered: marking doses changes nothing.
    await markDose(await plan(), 1000, 'taken');
    expect((await plan()).pillsLeft).toBeUndefined();

    await setPillsInHand(id, 12, 1);
    await markDose(await plan(), 2000, 'taken');
    await markDose(await plan(), 2000, 'taken'); // same dose again: no double count
    expect((await plan()).pillsLeft).toBe(11);
    expect(refillStatus(await plan())).toEqual({ pillsLeft: 11, daysLeft: 5, low: true });
    await markDose(await plan(), 2000, 'missed');
    expect((await plan()).pillsLeft).toBe(12);

    await markRefillAlerted(id, 5);
    expect((await plan()).refillAlertedAt).toBe(5);
    await setPillsInHand(id, 60, 1);
    expect(await plan()).toMatchObject({ pillsLeft: 60, pillsPerDose: 1, refillAlertedAt: null });
    expect((await listPlans('me')).map((p) => p.brand)).toEqual(['Seclo']);
  });
});
