import type { NextRequest } from 'next/server';
import { telegramRoute } from '@/lib/server/telegram';

/**
 * POST /api/family/alert — the opt-in Telegram alert (low sugar or a 999 tap), forwarded signed to n8n.
 * Only event, displayName (redacted), chatIds (≤ 3), time, locationUrl (if the user turned location on) and locale.
 * Not stored. Rate-limited: 3 per phone per hour, 1 per event per 10 minutes.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = (req: NextRequest) => telegramRoute(req, 'alert');
