/**
 * Family relay request handling, shared by the API route (app/api/family/[action]) and the in-browser demo relay.
 * Validates input, applies rate limits and maps errors to HTTP status codes. Never logs anything.
 */
import { RELAY_RATE_LIMITS, RELAY_SIZE_LIMITS } from '@/config/family';
import { RelayError, type FamilyRelay, type PushSub } from './relay';

export interface RelayRequest {
  method: 'GET' | 'POST';
  action: string;
  authorization: string | null;
  body: string;
}

export interface RelayResponse {
  status: number;
  body: unknown;
}

export interface WakeInfo {
  urgent: boolean;
  /** Random relay item id (lets a notification tap open that item). */
  id?: string;
  /** Item kind, e.g. "voice" or "alert" (never its content). */
  kind?: string;
}

export type Waker = (subs: PushSub[], info: WakeInfo) => Promise<void>;

/** Item kinds that are urgent: a high-priority push that stays on screen. */
export const URGENT_TYPES = ['alert'];

const MAX_BODY = Math.ceil((RELAY_SIZE_LIMITS.audio * 4) / 3) + 4096;

function parse(text: string): Record<string, unknown> {
  if (text.length > MAX_BODY) throw new RelayError(413, 'too_large');
  try {
    const v = text ? JSON.parse(text) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new RelayError(400, 'bad_json');
  }
}

async function run(relay: FamilyRelay, req: RelayRequest, wake: Waker): Promise<unknown> {
  const { action, authorization: authz } = req;
  if (req.method === 'GET') {
    if (action === 'devices' || action === 'inbox') {
      const a = await relay.auth(authz);
      await relay.rateLimit(`read:${a.deviceId}`, RELAY_RATE_LIMITS.read);
      if (action === 'devices') return { devices: relay.devices(a) };
      return { items: a.rec.status === 'approved' ? await relay.inbox(a) : [] };
    }
    throw new RelayError(404, 'not_found');
  }

  const b = parse(req.body);
  switch (action) {
    case 'create':
      await relay.rateLimit('create', 120);
      return relay.createFamily(b.familyId);
    case 'join':
      await relay.rateLimit(`join:${String(b.familyId).slice(0, 22)}`, RELAY_RATE_LIMITS.join);
      return relay.join(b.familyId, b.hello);
    case 'pair':
      await relay.rateLimit('pair', 120);
      await relay.putPair(b.lookup, b.item);
      return { ok: true };
    case 'pair-take':
      await relay.rateLimit('pair-take', 120);
      return { item: await relay.takePair(b.lookup) };
  }

  const known = ['send', 'ack', 'approve', 'remove', 'push', 'leave'];
  if (!known.includes(action)) throw new RelayError(404, 'not_found');
  const a = await relay.auth(authz, { approved: action === 'send' || action === 'ack', parent: action === 'approve' || action === 'remove' });
  if (action === 'send') {
    await relay.rateLimit(`send:${a.deviceId}`, RELAY_RATE_LIMITS.send);
    const r = await relay.send(a, b.type, b.item, b.to);
    await wake(r.push, { urgent: URGENT_TYPES.includes(String(b.type)), ...(r.id ? { id: r.id } : {}), kind: String(b.type).slice(0, 20) });
    return { id: r.id, delivered: r.delivered };
  }
  await relay.rateLimit(`manage:${a.deviceId}`, RELAY_RATE_LIMITS.manage);
  if (action === 'approve') await relay.approve(a, b.deviceId);
  else if (action === 'remove') await relay.remove(a, b.deviceId);
  else if (action === 'ack') await relay.ack(a, b.ids);
  else if (action === 'push') await relay.setPush(a, b.subscription ?? null);
  else await relay.leave(a);
  return { ok: true };
}

export async function handleRelay(relay: FamilyRelay, req: RelayRequest, wake: Waker = async () => {}): Promise<RelayResponse> {
  try {
    return { status: 200, body: await run(relay, req, wake) };
  } catch (e) {
    if (e instanceof RelayError) return { status: e.status, body: { error: e.code } };
    return { status: 502, body: { error: 'relay_error' } };
  }
}
