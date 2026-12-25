/**
 * Push on new family items (mocked: the waker is a fake, nothing is sent). The push says only "new", whether it is
 * urgent, the random item id and its kind — never the content. Alerts (999, low sugar, danger sign, missed
 * check-in) are urgent; messages and voice messages are not. A child's message reaches the parent's phone.
 */
import { describe, expect, it } from 'vitest';
import { approveDevice, createFamily, inviteOf, joinFamily, joinRequests, poll, sendAlert, alertPayload, sendFamilyMessage, savePush, type FamilyState } from '@/lib/family/client';
import { handleRelay, type WakeInfo } from '@/lib/family/handler';
import { FamilyRelay, MemoryStore, type PushSub } from '@/lib/family/relay';
import type { Transport } from '@/lib/family/transport';
import { PRESET_MESSAGES } from '@/lib/family/chat';
import en from '@/messages/en.json';
import bn from '@/messages/bn.json';

function transport() {
  const relay = new FamilyRelay(new MemoryStore());
  const pushes: Array<{ subs: PushSub[]; info: WakeInfo }> = [];
  const t: Transport = {
    status: async () => ({ connected: true, vapidPublicKey: 'x' }),
    request: async <T,>(method: 'GET' | 'POST', action: string, auth: string | null, body?: unknown) => {
      const r = await handleRelay(relay, { method, action, authorization: auth, body: method === 'POST' ? JSON.stringify(body ?? {}) : '' }, async (subs, info) => {
        pushes.push({ subs, info });
      });
      if (r.status !== 200) throw Object.assign(new Error('relay'), { status: r.status });
      return r.body as T;
    },
  };
  return { t, pushes };
}

const sub = (n: string) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(10) } });

async function paired() {
  const { t, pushes } = transport();
  let parent = await createFamily(t);
  let child: FamilyState = await joinFamily(t, inviteOf(parent), { myName: 'Rafi', parentLabel: 'Amma' });
  parent = await approveDevice(t, parent, (await joinRequests(t, parent))[0]!);
  child = (await poll(t, child)).state;
  await savePush(t, parent, sub('parent') as PushSubscriptionJSON);
  await savePush(t, child, sub('child') as PushSubscriptionJSON);
  pushes.length = 0;
  return { t, pushes, parent, child };
}

describe('family push (mocked)', () => {
  for (const event of ['emergency_999', 'low_sugar', 'danger_sign', 'missed_checkin'] as const) {
    it(`${event}: the child's phone gets an urgent push with no content`, async () => {
      const { t, pushes, parent, child } = await paired();
      await sendAlert(t, parent, alertPayload(event, Date.now(), null));
      expect(pushes).toHaveLength(1);
      expect(pushes[0]!.subs.map((s) => s.endpoint)).toEqual(['https://push.example/child']);
      expect(pushes[0]!.info).toMatchObject({ urgent: true, kind: 'alert', id: expect.any(String) });
      expect(JSON.stringify(pushes[0]!.info)).not.toContain(event);
      const r = await poll(t, child);
      expect(r.alerts.map((a) => a.event)).toEqual([event]);
    });
  }

  it('a suggested message reaches the parent with a (non-urgent) push', async () => {
    const { t, pushes, parent, child } = await paired();
    await sendFamilyMessage(t, child, { preset: 'medicine', text: 'আম্মা, ওষুধ খেয়েছেন?' });
    expect(pushes[0]!.subs.map((s) => s.endpoint)).toEqual(['https://push.example/parent']);
    expect(pushes[0]!.info).toMatchObject({ urgent: false, kind: 'message' });
    const r = await poll(t, parent);
    expect(r.messages).toHaveLength(1);
    expect(r.messages[0]).toMatchObject({ preset: 'medicine', text: 'আম্মা, ওষুধ খেয়েছেন?', fromName: 'Rafi' });
    expect(r.state.messages).toHaveLength(1);
  });

  it('only an approved member sends messages, and only the parent keeps them', async () => {
    const { t, parent } = await paired();
    await expect(sendFamilyMessage(t, parent, { text: 'hi' })).rejects.toThrow();
  });
});

describe('suggested messages never give medical advice (safety rule 3)', () => {
  it('no preset talks about stopping, changing or a dose', () => {
    for (const msgs of [en, bn]) {
      const presets = msgs.family.chat.presets as Record<string, string>;
      expect(Object.keys(presets).sort()).toEqual([...PRESET_MESSAGES].sort());
      for (const text of Object.values(presets)) {
        expect(text).not.toMatch(/stop|change|increase|reduce|dose|skip|insulin|units?\b|mg\b|বন্ধ|বাদ|কমা|বাড়া|ডোজ|ইনসুলিন|মাত্রা/i);
      }
    }
  });
});

describe('missed check-in alert (parent phone)', () => {
  it('only after the time, without a check-in, for a family that existed at that time', async () => {
    const { missedCheckinAlertDue } = await import('@/lib/family/checkin');
    const at = (h: number, m = 0) => new Date(2026, 11, 26, h, m);
    const pairedYesterday = [new Date(2026, 11, 25, 18).getTime()];
    expect(missedCheckinAlertDue(undefined, '10:00', pairedYesterday, at(9, 59))).toBe(false); // not yet
    expect(missedCheckinAlertDue(undefined, '10:00', pairedYesterday, at(10, 1))).toBe(true);
    expect(missedCheckinAlertDue(at(9).getTime(), '10:00', pairedYesterday, at(10, 1))).toBe(false); // checked in
    expect(missedCheckinAlertDue(undefined, '10:00', [at(11).getTime()], at(12))).toBe(false); // paired after the time today
    expect(missedCheckinAlertDue(undefined, '10:00', [], at(12))).toBe(false); // no family member
  });
});
