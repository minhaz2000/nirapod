/**
 * Family Plan step 4: remote setup (proposals the parent must accept), simple mode read-aloud and plate sharing —
 * the pure rules and the encrypted flow through the in-memory relay.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PLATE_PHOTO_MAX_BYTES, PLATE_PHOTO_MAX_PX, RELAY_SIZE_LIMITS } from '@/config/family';
import { pickVoice } from '@/lib/a11y/speech';
import {
  answerProposal,
  approveDevice,
  auth,
  createFamily,
  inviteOf,
  joinFamily,
  joinRequests,
  poll,
  sendProposal,
  sendReaction,
  shareMeds,
  sharePlate,
} from '@/lib/family/client';
import { b64url, randomBytes, randomId, seal } from '@/lib/family/crypto';
import { PLATE_PHOTO_MAX_CHARS, REACTION_EMOJI, REACTION_MESSAGES, checkPlate, checkReaction, fitWithin, isPlatePhoto, type PlatePayload } from '@/lib/family/plate';
import { MemoryStore, sizeLimit } from '@/lib/family/relay';
import { checkMeds, checkProposal, medOptions, medsFingerprint, reminderChange, type Proposal } from '@/lib/family/remote';
import { MemoryTransport } from '@/lib/family/transport';
import type { MedicinePlan } from '@/lib/store/db';
import en from '@/messages/en.json';
import bn from '@/messages/bn.json';

/** Parent + two children (Rafi, Mina), all approved. */
async function family() {
  const t = new MemoryTransport(new MemoryStore());
  let parent = await createFamily(t);
  let rafi = await joinFamily(t, inviteOf(parent), { myName: 'Rafi', parentLabel: 'Amma' });
  let mina = await joinFamily(t, inviteOf(parent), { myName: 'Mina', parentLabel: 'Amma' });
  for (const r of await joinRequests(t, parent)) parent = await approveDevice(t, parent, r);
  rafi = (await poll(t, rafi)).state;
  mina = (await poll(t, mina)).state;
  return { t, parent, rafi, mina };
}

const plan = (over: Partial<MedicinePlan> = {}): MedicinePlan => ({
  id: 1,
  personId: 'me',
  brand: 'Comet',
  generic: 'Metformin Hydrochloride',
  strength: '500 mg',
  instructions: '1+0+1',
  times: ['08:00', '21:00'],
  startDate: 0,
  endDate: null,
  source: 'prescription',
  active: true,
  ...over,
});
const napa = plan({ id: 2, brand: 'Napa', generic: 'Paracetamol', strength: '500 mg', instructions: '1+1+1 after meal', times: ['08:00', '14:00', '22:00'] });
const seclo = plan({ id: 3, brand: 'Seclo', generic: 'Omeprazole', strength: '20 mg', instructions: '1+0+0 before breakfast', times: [] });
const stopped = plan({ id: 4, brand: 'Losectil', active: false });

const reminder = (over: Partial<Extract<Proposal, { kind: 'reminder' }>> = {}): Extract<Proposal, { kind: 'reminder' }> => ({
  pid: randomId(),
  at: 1,
  kind: 'reminder',
  medKey: 'plan:1',
  slot: 0,
  from: '08:00',
  time: '09:00',
  ...over,
});

describe('remote setup rules (rule 3: never change a dose)', () => {
  it('shares only active saved medicines, dose text copied as written', () => {
    const meds = medOptions([plan(), napa, seclo, stopped]);
    expect(meds.map((m) => m.key)).toEqual(['plan:1', 'plan:2', 'plan:3']);
    expect(meds[1]).toEqual({ key: 'plan:2', brand: 'Napa', strength: '500 mg', instructions: '1+1+1 after meal', times: ['08:00', '14:00', '22:00'] });
    expect(medsFingerprint(meds)).toBe(medsFingerprint(medOptions([plan(), napa, seclo])));
    expect(medsFingerprint(meds)).not.toBe(medsFingerprint(medOptions([plan({ times: ['09:00', '21:00'] }), napa, seclo])));
    expect(checkMeds({ meds })).toEqual(meds);
    expect(checkMeds({ meds: [{ key: 'rx:1', brand: 'Napa' }] })).toBeNull();
  });

  it('a proposal keeps only its own fields: dose text or anything else is dropped', () => {
    const p = checkProposal({ ...reminder(), instructions: '2+2+2', dose: 'double', strength: '1000 mg' });
    expect(p).not.toBeNull();
    expect(Object.keys(p!).sort()).toEqual(['at', 'from', 'kind', 'medKey', 'pid', 'slot', 'time']);
    expect(JSON.stringify(p)).not.toMatch(/2\+2\+2|double|1000/);
    const simple = checkProposal({ pid: randomId(), at: 1, kind: 'simple', on: true, extra: 'x' });
    expect(simple).toEqual({ pid: simple!.pid, at: 1, kind: 'simple', on: true });
  });

  it('rejects malformed proposals', () => {
    expect(checkProposal({ ...reminder(), time: '25:00' })).toBeNull();
    expect(checkProposal({ ...reminder(), time: '9:00' })).toBeNull();
    expect(checkProposal({ ...reminder(), medKey: 'Napa' })).toBeNull();
    expect(checkProposal({ ...reminder(), slot: -1 })).toBeNull();
    expect(checkProposal({ ...reminder(), from: 'morning' })).toBeNull();
    expect(checkProposal({ ...reminder(), kind: 'dose' })).toBeNull();
    expect(checkProposal({ pid: randomId(), at: 1, kind: 'simple', on: 'yes' })).toBeNull();
  });

  it('accepting moves one reminder time; the number of doses and the dose text stay as written', () => {
    const r = reminderChange(reminder(), [plan(), napa]);
    expect(r).toEqual({ ok: true, planId: 1, times: ['09:00', '21:00'] });
    const n = reminderChange(reminder({ medKey: 'plan:2', slot: 1, from: '14:00', time: '13:30' }), [plan(), napa]);
    expect(n).toEqual({ ok: true, planId: 2, times: ['08:00', '13:30', '22:00'] });
    // Only times come back: nothing else of the plan can be changed by a proposal.
    expect(Object.keys(n)).toEqual(['ok', 'planId', 'times']);
  });

  it('a medicine with no reminder gets its first; otherwise a proposal cannot add a dose', () => {
    expect(reminderChange(reminder({ medKey: 'plan:3', slot: null, from: null, time: '07:30' }), [seclo])).toEqual({ ok: true, planId: 3, times: ['07:30'] });
    expect(reminderChange(reminder({ slot: null, from: null, time: '14:00' }), [plan()])).toEqual({ ok: false, reason: 'stale' });
  });

  it('unknown, stopped or changed medicines are not touched', () => {
    expect(reminderChange(reminder({ medKey: 'plan:99' }), [plan()])).toEqual({ ok: false, reason: 'unknown' });
    expect(reminderChange(reminder({ medKey: 'plan:4' }), [stopped])).toEqual({ ok: false, reason: 'unknown' });
    expect(reminderChange(reminder({ from: '07:00' }), [plan()])).toEqual({ ok: false, reason: 'stale' });
    expect(reminderChange(reminder({ time: '21:00' }), [plan()])).toEqual({ ok: false, reason: 'same' });
  });
});

describe('remote setup through the relay', () => {
  it('the parent shares the list; a child proposes; nothing is applied until the parent answers', async () => {
    const { t, parent: p0, rafi: r0 } = await family();
    let parent = await shareMeds(t, p0, medOptions([plan(), napa]));
    expect(parent.medsShared).toBeTruthy();
    expect(await shareMeds(t, parent, medOptions([plan(), napa]))).toBe(parent); // unchanged: not re-sent
    let rafi = (await poll(t, r0)).state;
    expect(rafi.meds?.map((m) => `${m.brand} ${m.instructions}`)).toEqual(['Comet 1+0+1', 'Napa 1+1+1 after meal']);

    rafi = await sendProposal(t, rafi, { kind: 'reminder', medKey: 'plan:2', slot: 0, from: '08:00', time: '09:00' }, 'Napa 500 mg');
    rafi = await sendProposal(t, rafi, { kind: 'simple', on: true }, '');
    const got = await poll(t, parent);
    parent = got.state;
    expect(got.proposals.map((x) => [x.fromName, x.p.kind])).toEqual([
      ['Rafi', 'reminder'],
      ['Rafi', 'simple'],
    ]);
    expect(parent.proposals).toHaveLength(2);

    parent = await answerProposal(t, parent, got.proposals[0]!.p.pid, 'accepted');
    parent = await answerProposal(t, parent, got.proposals[1]!.p.pid, 'declined');
    expect(parent.proposals).toEqual([]);
    rafi = (await poll(t, rafi)).state;
    expect(rafi.sentProposals?.map((x) => [x.p.kind, x.result])).toEqual([
      ['simple', 'declined'],
      ['reminder', 'accepted'],
    ]);
  });

  it('dose text smuggled into a proposal never reaches the parent', async () => {
    const { t, parent, rafi } = await family();
    const item = await seal(rafi.keys[0]!, rafi.familyId, 'proposal', { ...reminder(), instructions: '2+2+2' });
    await t.request('POST', 'send', auth(rafi), { type: 'proposal', item, to: parent.deviceId });
    const got = await poll(t, parent);
    expect(got.proposals).toHaveLength(1);
    expect(JSON.stringify(got.state.proposals)).not.toContain('2+2+2');
  });

  it('only the parent proposes nothing and only the parent shares the list', async () => {
    const { t, parent, rafi, mina } = await family();
    await expect(sendProposal(t, parent, { kind: 'simple', on: true }, '')).rejects.toThrow();
    await expect(shareMeds(t, rafi, [])).rejects.toThrow();
    // A list sealed by another member is ignored.
    const item = await seal(rafi.keys[0]!, rafi.familyId, 'meds', { meds: medOptions([napa]) });
    await t.request('POST', 'send', auth(rafi), { type: 'meds', item });
    expect((await poll(t, mina)).state.meds).toBeUndefined();
    expect(parent.role).toBe('parent');
  });
});

const jpeg = (bytes: number) => `data:image/jpeg;base64,${Buffer.alloc(bytes, 0xa7).toString('base64')}`;
const plateOf = (over: Partial<PlatePayload> = {}): PlatePayload => ({
  sid: randomId(),
  foods: [
    { cls: 'rice', name: 'Rice' },
    { cls: 'daal', name: 'Daal' },
  ],
  signal: 'amber',
  takenAt: 1_700_000_000_000,
  ...over,
});

describe('plate sharing rules', () => {
  it('photos are downscaled to at most 640 px on the longest side, never enlarged', () => {
    expect(PLATE_PHOTO_MAX_PX).toBe(640);
    expect(fitWithin(1600, 1200)).toEqual({ w: 640, h: 480 });
    expect(fitWithin(900, 1600)).toEqual({ w: 360, h: 640 });
    expect(fitWithin(320, 240)).toEqual({ w: 320, h: 240 });
    expect(fitWithin(0, 100)).toEqual({ w: 0, h: 0 });
  });

  it('only a small JPEG fits; the shared plate fits the relay media limit after encryption', async () => {
    expect(isPlatePhoto(jpeg(50_000))).toBe(true);
    expect(isPlatePhoto(jpeg(PLATE_PHOTO_MAX_BYTES + 3_000))).toBe(false);
    expect(isPlatePhoto(jpeg(100).replace('jpeg', 'png'))).toBe(false);
    // The largest allowed photo, sealed, is still under the relay's media limit.
    const biggest = jpeg(Math.floor(((PLATE_PHOTO_MAX_CHARS - 23) * 3) / 4) - 2);
    expect(isPlatePhoto(biggest)).toBe(true);
    const sealed = await seal(b64url(randomBytes(32)), 'fam', 'plate', plateOf({ photo: biggest }));
    expect(JSON.stringify(sealed).length).toBeLessThan(RELAY_SIZE_LIMITS.audio);
    expect(sizeLimit('plate')).toBe(RELAY_SIZE_LIMITS.audio);
    for (const type of ['meds', 'proposal', 'proposal-result', 'reaction']) expect(sizeLimit(type)).toBe(RELAY_SIZE_LIMITS.text);
  });

  it('keeps only food names, signal, time and the optional photo', () => {
    const p = checkPlate({ ...plateOf({ photo: jpeg(1000) }), glucose: 9.1, personName: 'Amma', carbs: 80 });
    expect(Object.keys(p!).sort()).toEqual(['foods', 'photo', 'sid', 'signal', 'takenAt']);
    expect(checkPlate(plateOf({ signal: 'blue' as never }))).toBeNull();
    expect(checkPlate(plateOf({ photo: 'https://example.com/a.jpg' }))).toBeNull();
    expect(checkPlate({ ...plateOf(), foods: [{ cls: 'rice', name: 'Rice', grams: 300 }] })!.foods).toEqual([{ cls: 'rice', name: 'Rice' }]);
  });

  it('reactions: one of 4 emoji and a preset message only (no free text)', () => {
    expect(REACTION_EMOJI).toHaveLength(4);
    expect(checkReaction({ sid: randomId(), emoji: '👏', msg: 'wellDone', at: 1 })).toBeTruthy();
    expect(checkReaction({ sid: randomId(), emoji: '😡', msg: 'wellDone', at: 1 })).toBeNull();
    expect(checkReaction({ sid: randomId(), emoji: '👏', msg: 'Eat less rice', at: 1 })).toBeNull();
    for (const m of REACTION_MESSAGES) {
      expect(en.family.plate.messages[m]).toBeTruthy();
      expect(bn.family.plate.messages[m]).toBeTruthy();
      // Kind words only: no advice about food, sugar or medicine.
      expect(en.family.plate.messages[m]).not.toMatch(/eat|less|more|sugar|medicine|dose|should|stop/i);
    }
  });
});

describe('plate sharing through the relay', () => {
  it('the parent shares a plate; every child sees it; a reaction reaches the parent only', async () => {
    const { t, parent: p0, rafi: r0, mina: m0 } = await family();
    const plate = plateOf({ photo: jpeg(40_000) });
    let parent = await sharePlate(t, p0, plate);
    const r = await poll(t, r0);
    const m = await poll(t, m0);
    expect(r.plates).toHaveLength(1);
    expect(r.plates[0]!.foods.map((f) => f.cls)).toEqual(['rice', 'daal']);
    expect(r.plates[0]!.photo).toBe(plate.photo);
    expect(m.state.plates).toHaveLength(1);

    const rafi = await sendReaction(t, r.state, plate.sid, '❤️', 'proud');
    expect(rafi.plates![0]!.reacted).toEqual({ emoji: '❤️', msg: 'proud' });
    const got = await poll(t, parent);
    parent = got.state;
    expect(got.reactions.map((x) => [x.fromName, x.emoji, x.msg])).toEqual([['Rafi', '❤️', 'proud']]);
    expect((await poll(t, m.state)).state.plates![0]!.reacted).toBeUndefined();
  });

  it('a plate sent by a member (not the parent) is ignored', async () => {
    const { t, rafi, mina } = await family();
    await expect(sharePlate(t, rafi, plateOf())).rejects.toThrow();
    const item = await seal(rafi.keys[0]!, rafi.familyId, 'plate', plateOf());
    await t.request('POST', 'send', auth(rafi), { type: 'plate', item });
    expect((await poll(t, mina)).plates).toEqual([]);
  });

  it('food photos only: no share control on the skin pages, and skin code never imports the family relay', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(p)) files.push(p);
      }
    };
    walk('app/[locale]/skin');
    walk('components/skin');
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/SharePlateButton|PlateShare|lib\/family|sharePlate/);
    }
  });
});

describe('simple mode read-aloud', () => {
  const v = (lang: string, name = lang, localService = false) => ({ lang, name, localService });

  it('Bangla needs a real Bangla voice; an English voice is never used for Bangla', () => {
    expect(pickVoice([v('en-US'), v('en-GB')], 'bn')).toBeNull();
    expect(pickVoice([], 'bn')).toBeNull();
    expect(pickVoice([v('en-US'), v('bn-IN')], 'bn')?.lang).toBe('bn-IN');
    expect(pickVoice([v('bn-IN'), v('bn-BD')], 'bn')?.lang).toBe('bn-BD');
    expect(pickVoice([v('bn_BD', 'a'), v('bn-BD', 'b', true)], 'bn')?.name).toBe('b');
  });

  it('English uses an English voice', () => {
    expect(pickVoice([v('bn-BD'), v('en-IN')], 'en')?.lang).toBe('en-IN');
    expect(pickVoice([v('bn-BD')], 'en')).toBeNull();
  });
});

describe('copy', () => {
  it('remote setup copy says the parent accepts and the dose is not changed (rule 3)', () => {
    expect(en.family.remote.parentIntro).toMatch(/Accept/);
    expect(en.family.remote.parentIntro).toMatch(/dose stays as written/);
    expect(en.family.remote.childIntro).toMatch(/nothing changes until they tap Accept/);
    expect(bn.family.remote.parentIntro).toMatch(/গ্রহণ করুন/);
    expect(b64url(new Uint8Array([1]))).toBeTruthy();
  });
});
