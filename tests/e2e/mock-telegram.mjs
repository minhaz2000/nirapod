/**
 * A tiny stand-in for the Telegram Bot API (e2e only; nothing reaches Telegram).
 * POST /bot<token>/sendMessage records { token_ok, body }; GET /bot<token>/getMe answers the test bot.
 * GET /received → { items }; POST /reset clears them.
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_TELEGRAM_PORT ?? 3197);
const TOKEN = process.env.MOCK_TELEGRAM_TOKEN ?? '';
let items = [];
const reply = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  if (req.url === '/health') return reply(res, 200, { ok: true });
  if (req.method === 'GET' && req.url === '/received') return reply(res, 200, { items });
  if (req.method === 'POST' && req.url === '/reset') {
    items = [];
    return reply(res, 200, { ok: true });
  }
  const m = /^\/bot([^/]+)\/(sendMessage|getMe)$/.exec(req.url ?? '');
  if (!m) return reply(res, 404, { ok: false });
  if (m[1] !== TOKEN) return reply(res, 401, { ok: false, description: 'Unauthorized' });
  if (m[2] === 'getMe') return reply(res, 200, { ok: true, result: { id: 1, is_bot: true, username: 'nirapod_direct_test_bot' } });
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    items.push({ body: JSON.parse(raw || '{}') });
    reply(res, 200, { ok: true, result: { message_id: items.length } });
  });
}).listen(PORT, () => console.log(`mock telegram on ${PORT}`));
