/**
 * Telegram alert via n8n: signatures (both directions), replay rejection, link codes (10-minute TTL, one-time),
 * rate limits, and that the alert carries no forbidden fields. Nothing here talks to n8n or Telegram: fetch is fake.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@/lib/family/relay';
import { ALERT_FIELDS, alertRequestSchema, mapsUrl, n8nPayload } from '@/lib/telegram/alert';
import { handleTelegram, startLink, type TelegramDeps } from '@/lib/telegram/core';
import { SIG_HEADER, TS_HEADER, signBody, signedHeaders, verifySignature } from '@/lib/telegram/sign';

const SECRET = 'test-secret-not-real';
const DEVICE = 'AAAAAAAAAAAAAAAAAAAAAA';
const T0 = Date.UTC(2026, 11, 15, 3, 0, 0);

function setup() {
  let now = T0;
  const store = new MemoryStore(() => now);
  const sent: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  let n8nStatus = 200;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
    return new Response('{"ok":true}', { status: n8nStatus });
  }) as unknown as typeof fetch;
  const deps: TelegramDeps = { store, env: { webhookUrl: 'https://n8n.example.invalid/webhook/nirapod-alert', secret: SECRET, bot: 'nirapod_test_bot' }, fetch: fakeFetch, now: () => now };
  const call = (action: string, body: unknown, headers: Record<string, string> = { 'x-nirapod-device': DEVICE }) =>
    handleTelegram(deps, { method: 'POST', action, headers: new Headers(headers), body: typeof body === 'string' ? body : JSON.stringify(body) });
  const signed = async (action: string, body: unknown, at = now) => {
    const raw = JSON.stringify(body);
    return handleTelegram(deps, { method: 'POST', action, headers: new Headers(await signedHeaders(SECRET, raw, at)), body: raw });
  };
  return { store, sent, call, signed, tick: (ms: number) => (now += ms), failN8n: (s: number) => (n8nStatus = s) };
}

const alert = (over: Record<string, unknown> = {}) => ({
  event: 'emergency_999',
  displayName: 'Amma',
  chatIds: ['123456789'],
  time: new Date(T0).toISOString(),
  locale: 'bn',
  ...over,
});

describe('signatures (HMAC-SHA256 of timestamp + "." + raw body)', () => {
  it('a signed body verifies; a changed body, timestamp or secret does not', async () => {
    const h = await signedHeaders(SECRET, '{"a":1}', T0);
    expect(h[SIG_HEADER]).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifySignature(SECRET, h[TS_HEADER]!, h[SIG_HEADER]!, '{"a":1}', T0)).toBe('ok');
    expect(await verifySignature(SECRET, h[TS_HEADER]!, h[SIG_HEADER]!, '{"a":2}', T0)).toBe('bad_signature');
    expect(await verifySignature('other', h[TS_HEADER]!, h[SIG_HEADER]!, '{"a":1}', T0)).toBe('bad_signature');
    expect(await verifySignature(SECRET, String(Number(h[TS_HEADER]) + 1), h[SIG_HEADER]!, '{"a":1}', T0)).toBe('bad_signature');
    expect(await verifySignature(SECRET, null, h[SIG_HEADER]!, '{"a":1}', T0)).toBe('missing');
    expect(await verifySignature(SECRET, h[TS_HEADER]!, 'zz', '{"a":1}', T0)).toBe('missing');
  });

  it('replay: older (or newer) than 5 minutes is refused', async () => {
    const h = await signedHeaders(SECRET, '{}', T0);
    expect(await verifySignature(SECRET, h[TS_HEADER]!, h[SIG_HEADER]!, '{}', T0 + 299_000)).toBe('ok');
    expect(await verifySignature(SECRET, h[TS_HEADER]!, h[SIG_HEADER]!, '{}', T0 + 301_000)).toBe('stale');
    expect(await verifySignature(SECRET, h[TS_HEADER]!, h[SIG_HEADER]!, '{}', T0 - 301_000)).toBe('stale');
  });

  it('matches Node crypto (what the n8n Code node uses)', async () => {
    const { createHmac } = await import('node:crypto');
    expect(await signBody(SECRET, '1765767600', 'x')).toBe(createHmac('sha256', SECRET).update('1765767600.x').digest('hex'));
  });
});

describe('linking a Telegram chat (one-time code, 10 minutes)', () => {
  it('code → /start via n8n (signed) → the phone collects the chat id once → deleted from the server', async () => {
    const { call, signed, store } = setup();
    const c = await call('code', { displayName: 'Amma', locale: 'bn' });
    expect(c.status).toBe(200);
    const { code, link } = c.body as { code: string; link: string };
    expect(link).toBe(startLink('nirapod_test_bot', code));
    expect(link).toMatch(/^https:\/\/t\.me\/nirapod_test_bot\?start=[A-Za-z0-9_-]{22}$/);
    expect(store.keys().join()).not.toContain(code); // stored only as a hash

    expect((await call('check', { code })).body).toEqual({ status: 'pending' });
    const l = await signed('link', { code, chatId: '987654321', firstName: 'Rafi' });
    expect(l).toEqual({ status: 200, body: { ok: true, displayName: 'Amma', locale: 'bn' } });
    expect((await signed('link', { code, chatId: '111', firstName: 'X' })).status).toBe(409); // one-time

    expect((await call('check', { code })).body).toEqual({ status: 'linked', chatId: '987654321', firstName: 'Rafi' });
    expect((await call('check', { code })).status).toBe(404); // handed over once, then gone
    expect(store.keys().filter((k) => k.startsWith('tg:code:'))).toEqual([]);
  });

  it('a code expires after 10 minutes, linked or not', async () => {
    const { call, signed, tick } = setup();
    const { code } = (await call('code', { displayName: 'Abba', locale: 'en' })).body as { code: string };
    tick(10 * 60_000 + 1000);
    expect((await signed('link', { code, chatId: '42' })).status).toBe(404);
    expect((await call('check', { code })).status).toBe(404);

    const { code: c2 } = (await call('code', { displayName: 'Abba', locale: 'en' })).body as { code: string };
    expect((await signed('link', { code: c2, chatId: '42' })).status).toBe(200);
    tick(10 * 60_000 + 1000);
    expect((await call('check', { code: c2 })).status).toBe(404); // the chat id did not stay on the server
  });

  it('the link route refuses unsigned, wrongly signed and replayed requests', async () => {
    const { call, signed, tick } = setup();
    const { code } = (await call('code', { displayName: 'Amma', locale: 'bn' })).body as { code: string };
    expect((await call('link', { code, chatId: '1' })).status).toBe(401);
    const raw = JSON.stringify({ code, chatId: '1' });
    const bad = await signedHeaders('wrong-secret', raw, T0);
    expect((await call('link', raw, bad)).status).toBe(401);
    const old = T0;
    tick(6 * 60_000);
    expect((await signed('link', { code, chatId: '1' }, old)).body).toEqual({ error: 'stale' });
  });

  it('the name is redacted; bad input is refused', async () => {
    const { call, signed } = setup();
    const { code } = (await call('code', { displayName: 'Amma 01711-000000', locale: 'bn' })).body as { code: string };
    expect((await signed('link', { code, chatId: '5' })).body).toMatchObject({ displayName: 'Amma [PHONE]' });
    expect((await call('code', { displayName: '', locale: 'bn' })).status).toBe(400);
    expect((await call('code', { displayName: 'A', locale: 'bn' }, {})).status).toBe(400); // no device id
    expect((await signed('link', { code: 'short', chatId: '5' })).status).toBe(400);
  });
});

describe('alert → n8n', () => {
  it('posts exactly the allowed fields, signed; the name is redacted', async () => {
    const { call, sent } = setup();
    const r = await call('alert', alert({ displayName: 'Mrs. Rahima Begum', chatIds: ['1', '2', '1'], locationUrl: mapsUrl(23.71041, 90.40744) }));
    expect(r).toEqual({ status: 200, body: { ok: true, sent: 2 } });
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!.body);
    expect(Object.keys(body).every((k) => (ALERT_FIELDS as readonly string[]).includes(k))).toBe(true);
    expect(body).toEqual({ event: 'emergency_999', displayName: '[NAME]', chatIds: ['1', '2'], time: new Date(T0).toISOString(), locationUrl: 'https://www.google.com/maps?q=23.71041,90.40744', locale: 'bn' });
    expect(await verifySignature(SECRET, sent[0]!.headers[TS_HEADER]!, sent[0]!.headers[SIG_HEADER]!, sent[0]!.body, T0)).toBe('ok');
  });

  it('refuses forbidden fields (glucose value, medicines, diagnosis) and bad values', async () => {
    const { call, sent } = setup();
    for (const extra of [{ glucose: 3.2 }, { mmol: 2.9 }, { medicines: ['Comet'] }, { diagnosis: 'hypoglycaemia' }, { note: 'x' }]) {
      expect((await call('alert', alert(extra))).status, JSON.stringify(extra)).toBe(400);
    }
    expect((await call('alert', alert({ event: 'chest_pain' }))).status).toBe(400);
    expect((await call('alert', alert({ chatIds: ['1', '2', '3', '4'] }))).status).toBe(400);
    expect((await call('alert', alert({ chatIds: ['@rafi'] }))).status).toBe(400);
    expect((await call('alert', alert({ locationUrl: 'https://evil.example/x' }))).status).toBe(400);
    expect(sent).toHaveLength(0);
    expect(alertRequestSchema.safeParse(alert({ glucose: 3 })).success).toBe(false);
  });

  it('rate limit: 1 per event per 10 minutes, at most 3 per phone per hour', async () => {
    const { call, tick } = setup();
    expect((await call('alert', alert())).status).toBe(200);
    expect((await call('alert', alert())).status).toBe(429); // same event within 10 min
    // A new device id does not get around the per-event limit for the same chats.
    expect((await call('alert', alert(), { 'x-nirapod-device': 'BBBBBBBBBBBBBBBBBBBBBB' })).status).toBe(429);
    expect((await call('alert', alert({ event: 'low_sugar' }))).status).toBe(200);
    tick(11 * 60_000);
    expect((await call('alert', alert())).status).toBe(200);
    tick(11 * 60_000);
    expect((await call('alert', alert({ event: 'low_sugar' }))).status).toBe(429); // 4th in the hour
  });

  it('if n8n fails, the phone may retry at once (the slot is released)', async () => {
    const { call, failN8n } = setup();
    failN8n(500);
    expect((await call('alert', alert())).status).toBe(502);
    failN8n(200);
    expect((await call('alert', alert())).status).toBe(200);
  });

  it('n8nPayload keeps nothing else', () => {
    const p = n8nPayload(alertRequestSchema.parse(alert()));
    expect(Object.keys(p).sort()).toEqual(['chatIds', 'displayName', 'event', 'locale', 'time']);
  });
});

/** Runs an n8n Code node script the way n8n does (async function body with $input, $ and this.helpers). */
async function runCode(file: string, input: { json: unknown; binary?: Buffer }, extra: { $?: unknown } = {}) {
  const src = readFileSync(`n8n/code/${file}`, 'utf8').replace("'REPLACE_WITH_N8N_WEBHOOK_SECRET'", `'${SECRET}'`);
  const require = createRequire(import.meta.url);
  const fn = new Function('require', '$input', '$', `return (async function () {\n${src}\n}).call(this);`);
  const $input = { first: () => input, all: () => [input] };
  const helpers = { getBinaryDataBuffer: async () => input.binary ?? Promise.reject(new Error('no binary')) };
  return (await fn.call({ helpers }, require, $input, extra.$)) as Array<{ json: Record<string, unknown> }>;
}

describe('n8n workflows (Code node scripts run here; JSON built from them, no secrets)', () => {
  const lower = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

  it('alert workflow: accepts our signature, builds one Bangla message per chat; no value, medicine or diagnosis', async () => {
    const raw = JSON.stringify(n8nPayload(alertRequestSchema.parse(alert({ event: 'low_sugar', chatIds: ['11', '22'], locationUrl: mapsUrl(23.7104, 90.4074) }))));
    const headers = lower(await signedHeaders(SECRET, raw));
    const out = await runCode('alert-verify.js', { json: { headers, body: JSON.parse(raw) }, binary: Buffer.from(raw) });
    expect(out.map((o) => o.json.chatId)).toEqual(['11', '22']);
    expect(out[0]!.json.valid).toBe(true);
    const text = String(out[0]!.json.text);
    expect(text).toContain('Amma');
    expect(text).toContain('রক্তে শর্করার একটি কম রিডিং');
    expect(text).toContain('https://www.google.com/maps?q=23.7104,90.4074');
    expect(text).not.toMatch(/mmol|mg\/dL|\d\.\d\s*$/m);
  });

  it('alert workflow: refuses a bad signature and a request older than 5 minutes', async () => {
    const raw = JSON.stringify(alert());
    const good = lower(await signedHeaders(SECRET, raw));
    expect((await runCode('alert-verify.js', { json: { headers: good }, binary: Buffer.from(raw.replace('Amma', 'Abba')) }))[0]!.json).toEqual({ valid: false, reason: 'bad_signature' });
    const old = lower(await signedHeaders(SECRET, raw, Date.now() - 6 * 60_000));
    expect((await runCode('alert-verify.js', { json: { headers: old }, binary: Buffer.from(raw) }))[0]!.json).toEqual({ valid: false, reason: 'stale' });
  });

  it('link workflow: /start <code> is signed so that Nirapod accepts it; /stop and other text get a reply', async () => {
    const code = 'CCCCCCCCCCCCCCCCCCCCCC';
    const [parsed] = await runCode('link-parse.js', { json: { message: { chat: { id: 555 }, from: { first_name: 'Rafi' }, text: `/start ${code}` } } });
    expect(parsed!.json.mode).toBe('link');
    expect(JSON.parse(String(parsed!.json.body))).toEqual({ code, chatId: '555', firstName: 'Rafi' });
    expect(await verifySignature(SECRET, String(parsed!.json.ts), String(parsed!.json.sig), String(parsed!.json.body))).toBe('ok');
    expect((await runCode('link-parse.js', { json: { message: { chat: { id: 555 }, text: '/stop' } } }))[0]!.json.mode).toBe('stop');

    const $ = () => ({ first: () => ({ json: { chatId: '555' } }) });
    const [ok] = await runCode('link-reply.js', { json: { statusCode: 200, body: { ok: true, displayName: 'Amma', locale: 'bn' } } }, { $ });
    expect(ok!.json).toEqual({ chatId: '555', text: expect.stringContaining('আপনি এখন Amma-এর Nirapod সতর্কবার্তা পাবেন।') });
    const [no] = await runCode('link-reply.js', { json: { statusCode: 404, body: { error: 'expired' } } }, { $ });
    expect(String(no!.json.text)).toContain('আর কাজ করছে না');
  });

  it('the workflow JSON files contain the tested scripts and no secret', () => {
    for (const [wf, scripts] of [
      ['telegram-alert.workflow.json', ['alert-verify.js']],
      ['telegram-link.workflow.json', ['link-parse.js', 'link-reply.js']],
    ] as const) {
      const text = readFileSync(`n8n/${wf}`, 'utf8');
      const json = JSON.parse(text) as { nodes: Array<{ type: string; parameters: { jsCode?: string } }> };
      const codes = json.nodes.filter((n) => n.type === 'n8n-nodes-base.code').map((n) => n.parameters.jsCode);
      for (const s of scripts) expect(codes).toContain(readFileSync(`n8n/code/${s}`, 'utf8'));
      expect(text).not.toMatch(/\d{8,10}:AA[\w-]{30,}/); // no bot token
      expect(text).toContain('REPLACE_WITH_N8N_WEBHOOK_SECRET');
    }
  });
});
