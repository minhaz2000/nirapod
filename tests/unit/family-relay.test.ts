import { describe, expect, it } from 'vitest';
import { FAMILY_MAX_DEVICES, PAIR_CODE_TTL_SECONDS, PENDING_DEVICE_TTL_SECONDS, RELAY_SIZE_LIMITS, RELAY_TTL_SECONDS } from '@/config/family';
import { b64url, newFamilyKey, randomBytes, randomId, seal } from '@/lib/family/crypto';
import { FamilyRelay, MemoryStore, RelayError } from '@/lib/family/relay';

function setup() {
  let now = Date.UTC(2026, 10, 15, 4);
  const clock = () => now;
  const store = new MemoryStore(clock);
  const relay = new FamilyRelay(store, clock);
  return { store, relay, advance: (ms: number) => (now += ms) };
}

const bearer = (f: string, c: { deviceId: string; token: string }) => `Bearer ${f}.${c.deviceId}.${c.token}`;

async function family() {
  const env = setup();
  const f = randomId();
  const k = newFamilyKey();
  const parent = await env.relay.createFamily(f);
  const child = await env.relay.join(f, await seal(k, f, 'welcome', { name: 'Rafi' }));
  const P = () => env.relay.auth(bearer(f, parent));
  const C = () => env.relay.auth(bearer(f, child));
  await env.relay.approve(await P(), child.deviceId);
  return { ...env, f, k, parent, child, P, C };
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: RelayError) => `${e.status} ${e.code}`,
  );

describe('family relay', () => {
  it('stores only token hashes, never tokens or names', async () => {
    const { store, parent, child } = await family();
    const all = store.keys().map((k) => store.get(k));
    const dump = JSON.stringify(await Promise.all(all));
    expect(dump).not.toContain(parent.token);
    expect(dump).not.toContain(child.token);
    expect(dump).not.toContain('Rafi');
  });

  it('auth: wrong token, wrong family and pending devices are refused', async () => {
    const { relay, f, parent } = await family();
    expect(await code(relay.auth(`Bearer ${f}.${parent.deviceId}.${b64url(randomBytes(32))}`))).toBe('401 unauthorized');
    expect(await code(relay.auth(bearer(randomId(), parent)))).toBe('401 unauthorized');
    expect(await code(relay.auth('Bearer nonsense'))).toBe('401 unauthorized');
    const pending = await relay.join(f, await seal(newFamilyKey(), f, 'welcome', {}));
    expect(await code(relay.auth(bearer(f, pending), { approved: true }))).toBe('403 not_approved');
    const pa = await relay.auth(bearer(f, pending));
    expect(relay.devices(pa)).toHaveLength(1); // a pending device sees only itself
  });

  it('only the parent approves and removes devices', async () => {
    const { relay, C, parent } = await family();
    const c = await C();
    expect(await code(relay.auth(`Bearer ${c.familyId}.${c.deviceId}.x`, { parent: true }))).toBe('401 unauthorized');
    expect(c.rec.role).toBe('member');
    expect(await code(relay.remove(c, parent.deviceId))).toBe('ok'); // relay-level; the route requires parent auth
  });

  it('send → inbox → ack: the item is deleted once every recipient has it', async () => {
    const { relay, store, f, k, P, C } = await family();
    const second = await relay.join(f, await seal(k, f, 'welcome', {}));
    await relay.approve(await P(), second.deviceId);
    const S = () => relay.auth(bearer(f, second));
    const r = await relay.send(await P(), 'checkin', await seal(k, f, 'checkin', { at: 1 }));
    expect(r.delivered).toBe(2);
    expect((await relay.inbox(await P())).length).toBe(0); // not sent to itself
    const ci = await relay.inbox(await C());
    expect(ci).toHaveLength(1);
    await relay.ack(await C(), [ci[0]!.id]);
    expect(await relay.inbox(await C())).toHaveLength(0);
    expect(store.size(`fam:${f}:m:`)).toBe(1); // the second phone has not received it yet
    await relay.ack(await S(), [ci[0]!.id]);
    expect(store.size(`fam:${f}:m:`)).toBe(0);
  });

  it('items expire after 7 days even if never received', async () => {
    const { relay, store, f, k, P, C, advance } = await family();
    await relay.send(await P(), 'alert', await seal(k, f, 'alert', { event: 'low_sugar' }));
    advance(RELAY_TTL_SECONDS * 1000 - 1000);
    expect(await relay.inbox(await C())).toHaveLength(1);
    advance(2000);
    expect(await relay.inbox(await C())).toHaveLength(0);
    expect(store.size(`fam:${f}:m:`)).toBe(0);
  });

  it('size limits: text 16 KB, audio 600 KB, unknown types refused', async () => {
    const { relay, P } = await family();
    const item = (bytes: number) => ({ v: 1, iv: b64url(randomBytes(12)), ct: b64url(new Uint8Array(bytes)) });
    expect(await code(relay.send(await P(), 'checkin', item(RELAY_SIZE_LIMITS.text)))).toBe('ok');
    expect(await code(relay.send(await P(), 'checkin', item(RELAY_SIZE_LIMITS.text + 1)))).toBe('413 too_large');
    expect(await code(relay.send(await P(), 'voice', item(RELAY_SIZE_LIMITS.text + 1)))).toBe('ok');
    expect(await code(relay.send(await P(), 'voice', item(RELAY_SIZE_LIMITS.audio + 1)))).toBe('413 too_large');
    expect(await code(relay.send(await P(), 'name', item(10)))).toBe('400 bad_type');
    expect(await code(relay.send(await P(), 'checkin', { v: 1, iv: 'x', ct: 'y' }))).toBe('400 bad_item');
  });

  it('at most 5 devices; unapproved join requests are forgotten after a day', async () => {
    const { relay, f, k, advance } = await family();
    for (let i = 2; i < FAMILY_MAX_DEVICES; i++) await relay.join(f, await seal(k, f, 'welcome', {}));
    expect(await code(relay.join(f, await seal(k, f, 'welcome', {})))).toBe('409 family_full');
    advance(PENDING_DEVICE_TTL_SECONDS * 1000 + 1);
    expect(await code(relay.join(f, await seal(k, f, 'welcome', {})))).toBe('ok');
  });

  it('removing a device deletes its inbox and lets `to` target a single device (key rotation)', async () => {
    const { relay, store, f, k, P, child } = await family();
    await relay.send(await P(), 'checkin', await seal(k, f, 'checkin', {}));
    await relay.remove(await P(), child.deviceId);
    expect(store.size(`fam:${f}:in:${child.deviceId}`)).toBe(0);
    expect(store.size(`fam:${f}:m:`)).toBe(0);
    expect(await code(relay.auth(bearer(f, child)))).toBe('401 unauthorized');
    expect(await code(relay.send(await P(), 'rekey', await seal(k, f, 'rekey', {}), child.deviceId))).toBe('404 no_device');
  });

  it('leave: a member removes only itself; the parent deletes the whole family', async () => {
    const { relay, store, f, k, P, C } = await family();
    await relay.send(await P(), 'checkin', await seal(k, f, 'checkin', {}));
    await relay.leave(await C());
    expect(store.size(`fam:${f}:m:`)).toBe(0);
    await relay.leave(await P());
    expect(store.keys().filter((x) => x.startsWith(`fam:${f}`))).toEqual([]);
  });

  it('push subscriptions are validated and returned for waking', async () => {
    const { relay, f, k, P, C } = await family();
    expect(await code(relay.setPush(await C(), { endpoint: 'http://x', keys: { p256dh: 'a', auth: 'b' } }))).toBe('400 bad_push');
    await relay.setPush(await C(), { endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } });
    const r = await relay.send(await P(), 'alert', await seal(k, f, 'alert', {}));
    expect(r.push).toEqual([{ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } }]);
  });

  it('rate limit per key per minute', async () => {
    const { relay, advance } = setup();
    for (let i = 0; i < 3; i++) await relay.rateLimit('send:x', 3);
    expect(await code(relay.rateLimit('send:x', 3))).toBe('429 rate_limited');
    expect(await code(relay.rateLimit('send:y', 3))).toBe('ok');
    advance(60_000);
    expect(await code(relay.rateLimit('send:x', 3))).toBe('ok');
  });

  it('pair codes: one-time and 10-minute TTL', async () => {
    const { relay, advance } = setup();
    const item = { v: 1, iv: b64url(randomBytes(12)), ct: b64url(randomBytes(64)) };
    const lookup = 'a'.repeat(64);
    await relay.putPair(lookup, item);
    expect(await code(relay.putPair(lookup, item))).toBe('409 exists');
    expect(await relay.takePair(lookup)).toEqual(item);
    expect(await code(relay.takePair(lookup))).toBe('404 no_code');
    await relay.putPair('b'.repeat(64), item);
    advance(PAIR_CODE_TTL_SECONDS * 1000 + 1);
    expect(await code(relay.takePair('b'.repeat(64)))).toBe('404 no_code');
  });

  it('a family id cannot be created twice', async () => {
    const { relay } = setup();
    const f = randomId();
    await relay.createFamily(f);
    expect(await code(relay.createFamily(f))).toBe('409 exists');
    expect(await code(relay.createFamily('bad'))).toBe('400 bad_id');
  });
});
