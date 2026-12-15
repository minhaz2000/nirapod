/**
 * HMAC-SHA256 signatures between Nirapod and n8n (isomorphic: WebCrypto). Both directions sign
 * `timestamp + "." + rawBody` with N8N_WEBHOOK_SECRET; the headers are X-Nirapod-Timestamp (unix seconds) and
 * X-Nirapod-Signature (lowercase hex). A request older or newer than SIGNATURE_MAX_AGE_SECONDS is refused (replay).
 */
import { SIGNATURE_MAX_AGE_SECONDS } from '@/config/family';

export const TS_HEADER = 'X-Nirapod-Timestamp';
export const SIG_HEADER = 'X-Nirapod-Signature';

const enc = new TextEncoder();

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const signBody = (secret: string, timestamp: string, rawBody: string) => hmacHex(secret, `${timestamp}.${rawBody}`);

/** Headers for a signed POST. */
export async function signedHeaders(secret: string, rawBody: string, nowMs = Date.now()): Promise<Record<string, string>> {
  const ts = String(Math.floor(nowMs / 1000));
  return { 'content-type': 'application/json', [TS_HEADER]: ts, [SIG_HEADER]: await signBody(secret, ts, rawBody) };
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type Verdict = 'ok' | 'missing' | 'stale' | 'bad_signature';

export async function verifySignature(
  secret: string,
  timestamp: string | null,
  signature: string | null,
  rawBody: string,
  nowMs = Date.now(),
): Promise<Verdict> {
  if (!timestamp || !signature || !/^\d{9,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) return 'missing';
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > SIGNATURE_MAX_AGE_SECONDS) return 'stale';
  return sameHex(signature.toLowerCase(), await signBody(secret, timestamp, rawBody)) ? 'ok' : 'bad_signature';
}
