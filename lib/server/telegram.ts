import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { handleTelegram } from '@/lib/telegram/core';
import { getFamilyStore, telegramEnv } from './family';

const headers = { 'Cache-Control': 'no-store' };

/**
 * Telegram alert routes. Without N8N_WEBHOOK_URL, N8N_WEBHOOK_SECRET, TELEGRAM_BOT_USERNAME and Redis they answer
 * 503 "not_connected" (status: { connected: false }) — the phone then says "Telegram alert not connected".
 */
export async function telegramRoute(req: NextRequest, action: string) {
  const env = telegramEnv();
  const store = getFamilyStore();
  if (!env || !store) {
    if (action === 'status' && req.method === 'GET') return NextResponse.json({ connected: false, bot: null }, { headers });
    return NextResponse.json({ error: 'not_connected' }, { status: 503, headers });
  }
  const res = await handleTelegram(
    { store, env, fetch },
    { method: req.method === 'GET' ? 'GET' : 'POST', action, headers: req.headers, body: req.method === 'GET' ? '' : await req.text() },
  );
  return NextResponse.json(res.body, { status: res.status, headers });
}
