import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { handleRelay } from '@/lib/family/handler';
import { getRelay, vapidEnv, wake } from '@/lib/server/family';

/**
 * Family Plan relay (end-to-end encrypted; see lib/family/handler.ts for the actions). Only ciphertext,
 * device-token hashes and push subscriptions are stored; no names, no plain health data, no IP logs.
 * GET /api/family/status → { connected, vapidPublicKey }. Without Redis or VAPID every other action → 503.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };

async function route(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  const relay = getRelay();
  if (action === 'status' && req.method === 'GET') {
    return NextResponse.json({ connected: relay !== null, vapidPublicKey: relay ? (vapidEnv()?.publicKey ?? null) : null }, { headers });
  }
  if (!relay) return NextResponse.json({ error: 'not_connected' }, { status: 503, headers });
  // Wrong-code lock for 6-digit pairing: a short hash of the caller's address, kept by the relay for 10 minutes only.
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || req.headers.get('x-real-ip') || 'unknown';
  const client = createHash('sha256').update(`nirapod-pair6-client|${ip}`).digest('hex').slice(0, 24);
  const res = await handleRelay(
    relay,
    { method: req.method === 'GET' ? 'GET' : 'POST', action, authorization: req.headers.get('authorization'), body: req.method === 'GET' ? '' : await req.text(), client },
    wake,
  );
  return NextResponse.json(res.body, { status: res.status, headers });
}

export const GET = route;
export const POST = route;
