import { afterEach, describe, expect, it, vi } from 'vitest';
import * as webpush from 'web-push';

vi.mock('server-only', () => ({}));

const ENV = ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'FAMILY_RELAY_MEMORY_FOR_TESTS', 'VERCEL'];

async function load() {
  vi.resetModules();
  return import('@/app/api/family/[action]/route');
}
const call = async (mod: Awaited<ReturnType<typeof load>>, method: 'GET' | 'POST', action: string, body?: unknown, auth?: string) => {
  const req = new Request(`http://localhost/api/family/${action}`, {
    method,
    headers: auth ? { authorization: auth } : {},
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  }) as unknown as import('next/server').NextRequest;
  const res = await (method === 'GET' ? mod.GET : mod.POST)(req, { params: Promise.resolve({ action }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

function testVapid() {
  const k = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = k.publicKey;
  process.env.VAPID_PRIVATE_KEY = k.privateKey;
  process.env.VAPID_SUBJECT = 'mailto:test@example.invalid';
}

describe('/api/family/[action]', () => {
  afterEach(() => ENV.forEach((k) => delete process.env[k]));

  it('without Redis or VAPID: "not connected" (503), never a crash', async () => {
    let mod = await load();
    expect(await call(mod, 'GET', 'status')).toEqual({ status: 200, body: { connected: false, vapidPublicKey: null } });
    expect((await call(mod, 'POST', 'create', { familyId: 'a'.repeat(22) })).status).toBe(503);
    process.env.KV_REST_API_URL = 'https://example.invalid';
    process.env.KV_REST_API_TOKEN = 'x';
    mod = await load();
    expect((await call(mod, 'GET', 'status')).body.connected).toBe(false); // VAPID still missing
  });

  it('the in-memory test relay is refused on Vercel', async () => {
    testVapid();
    process.env.FAMILY_RELAY_MEMORY_FOR_TESTS = '1';
    process.env.VERCEL = '1';
    expect((await call(await load(), 'GET', 'status')).body.connected).toBe(false);
  });

  it('with the test relay: create, auth required, unknown actions 404, leave deletes the device', async () => {
    testVapid();
    process.env.FAMILY_RELAY_MEMORY_FOR_TESTS = '1';
    const mod = await load();
    const st = await call(mod, 'GET', 'status');
    expect(st.body).toEqual({ connected: true, vapidPublicKey: process.env.VAPID_PUBLIC_KEY });
    const familyId = 'b'.repeat(22);
    const c = await call(mod, 'POST', 'create', { familyId });
    expect(c.status).toBe(200);
    expect(Object.keys(c.body).sort()).toEqual(['deviceId', 'token']);
    expect((await call(mod, 'GET', 'inbox')).status).toBe(401);
    const auth = `Bearer ${familyId}.${c.body.deviceId}.${c.body.token}`;
    expect(await call(mod, 'GET', 'inbox', undefined, auth)).toEqual({ status: 200, body: { items: [] } });
    expect((await call(mod, 'POST', 'nope', {}, auth)).status).toBe(404);
    expect((await call(mod, 'POST', 'leave', {}, auth)).status).toBe(200);
    expect((await call(mod, 'GET', 'inbox', undefined, auth)).status).toBe(401);
  });
});
