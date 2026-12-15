/**
 * A tiny stand-in for the n8n "Telegram alert" webhook (e2e only; nothing reaches n8n or Telegram).
 * It verifies the X-Nirapod signature like the real workflow and records what it received.
 * GET /received → { items: [{ verdict, body }] }; POST /reset clears them.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_N8N_PORT ?? 3198);
const SECRET = process.env.MOCK_N8N_SECRET ?? '';
let items = [];
const reply = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

function verdict(ts, sig, raw) {
  if (!/^\d{9,12}$/.test(ts ?? '') || !/^[0-9a-f]{64}$/.test(sig ?? '')) return 'missing';
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return 'stale';
  const expected = createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex');
  return timingSafeEqual(Buffer.from(expected), Buffer.from(sig)) ? 'ok' : 'bad_signature';
}

createServer((req, res) => {
  if (req.url === '/health') return reply(res, 200, { ok: true });
  if (req.method === 'GET' && req.url === '/received') return reply(res, 200, { items });
  if (req.method === 'POST' && req.url === '/reset') {
    items = [];
    return reply(res, 200, { ok: true });
  }
  if (req.method === 'POST' && req.url === '/webhook/nirapod-alert') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const v = verdict(req.headers['x-nirapod-timestamp'], req.headers['x-nirapod-signature'], raw);
      items.push({ verdict: v, body: JSON.parse(raw || '{}') });
      reply(res, v === 'ok' ? 200 : 401, { ok: v === 'ok' });
    });
    return;
  }
  reply(res, 404, { error: 'not found' });
}).listen(PORT, () => console.log(`mock n8n on ${PORT}`));
