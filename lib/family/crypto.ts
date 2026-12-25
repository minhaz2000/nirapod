/**
 * Family Plan end-to-end encryption (WebCrypto only; works in browsers and Node 20+).
 *
 * - Family key: random 256-bit AES-GCM key created on the parent's phone. It travels only in the URL fragment of the
 *   join link (never sent to the server) or, with the 6-digit code,
 *   sealed with a key the two phones agree by ECDH (the digits are only a meeting point on the relay).
 * - Every item: fresh 96-bit IV; associated data = familyId | type | version, so an item cannot be replayed as
 *   another type or into another family without failing authentication.
 * - Key rotation (a device is removed): the new key is wrapped for each remaining device with ECDH P-256
 *   (ephemeral parent key × the device's public key → HKDF → AES-GCM) and then sealed with the old family key.
 */

export const FAMILY_CRYPTO_VERSION = 1;

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad base64url');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

/** Random id (128 bits, base64url): family ids, device ids, item ids. */
export const randomId = () => b64url(randomBytes(16));

export async function sha256Hex(text: string): Promise<string> {
  const h = new Uint8Array(await subtle().digest('SHA-256', enc.encode(text)));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new family key as raw bytes (base64url). Kept in IndexedDB on each paired phone. */
export function newFamilyKey(): string {
  return b64url(randomBytes(32));
}

async function aesKey(raw: string | Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const bytes = typeof raw === 'string' ? fromB64url(raw) : raw;
  if (bytes.length !== 32) throw new Error('family key must be 256 bits');
  return subtle().importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export const associatedData = (familyId: string, type: string, v: number) => enc.encode(`${familyId}|${type}|${v}`);

export interface Sealed {
  v: number;
  iv: string;
  ct: string;
}

export async function seal(keyB64: string, familyId: string, type: string, payload: unknown): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: associatedData(familyId, type, FAMILY_CRYPTO_VERSION) },
    await aesKey(keyB64),
    enc.encode(JSON.stringify(payload)),
  );
  return { v: FAMILY_CRYPTO_VERSION, iv: b64url(iv), ct: b64url(ct) };
}

/** Throws if the item was changed, belongs to another family or type, or uses another key. */
export async function open<T = unknown>(keyB64: string, familyId: string, type: string, item: Sealed): Promise<T> {
  if (item.v !== FAMILY_CRYPTO_VERSION) throw new Error('unsupported version');
  const iv = fromB64url(item.iv);
  if (iv.length !== 12) throw new Error('bad iv');
  const pt = await subtle().decrypt(
    { name: 'AES-GCM', iv, additionalData: associatedData(familyId, type, item.v) },
    await aesKey(keyB64),
    fromB64url(item.ct),
  );
  return JSON.parse(dec.decode(pt)) as T;
}

/** Tries the current key, then older ones (items sent just before a key rotation). */
export async function openWithAny<T = unknown>(keys: string[], familyId: string, type: string, item: Sealed): Promise<T> {
  for (const k of keys) {
    try {
      return await open<T>(k, familyId, type, item);
    } catch {
      /* try the next key */
    }
  }
  throw new Error('cannot decrypt');
}

// ---------- device key pairs and key rotation ----------

export interface DeviceKeyPair {
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

export async function newDeviceKeyPair(): Promise<DeviceKeyPair> {
  const kp = (await subtle().generateKey(ECDH, true, ['deriveBits'])) as CryptoKeyPair;
  return { publicJwk: await subtle().exportKey('jwk', kp.publicKey), privateJwk: await subtle().exportKey('jwk', kp.privateKey) };
}

async function wrapKeyFrom(privateJwk: JsonWebKey, publicJwk: JsonWebKey, familyId: string): Promise<CryptoKey> {
  const priv = await subtle().importKey('jwk', privateJwk, ECDH, false, ['deriveBits']);
  const pub = await subtle().importKey('jwk', { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y }, ECDH, false, []);
  const bits = await subtle().deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const hk = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(familyId), info: enc.encode('nirapod-family-rekey-v1') },
    hk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface WrappedKey {
  epk: JsonWebKey;
  iv: string;
  ct: string;
}

/** Wraps a new family key for one device (only that device's private key can unwrap it). */
export async function wrapFamilyKey(newKeyB64: string, devicePublicJwk: JsonWebKey, familyId: string): Promise<WrappedKey> {
  const eph = await newDeviceKeyPair();
  const k = await wrapKeyFrom(eph.privateJwk, devicePublicJwk, familyId);
  const iv = randomBytes(12);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: associatedData(familyId, 'rekey', FAMILY_CRYPTO_VERSION) }, k, fromB64url(newKeyB64));
  const { kty, crv, x, y } = eph.publicJwk;
  return { epk: { kty, crv, x, y }, iv: b64url(iv), ct: b64url(ct) };
}

export async function unwrapFamilyKey(w: WrappedKey, devicePrivateJwk: JsonWebKey, familyId: string): Promise<string> {
  const k = await wrapKeyFrom(devicePrivateJwk, w.epk, familyId);
  const raw = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromB64url(w.iv), additionalData: associatedData(familyId, 'rekey', FAMILY_CRYPTO_VERSION) },
    k,
    fromB64url(w.ct),
  );
  const out = new Uint8Array(raw);
  if (out.length !== 32) throw new Error('bad key');
  return b64url(out);
}

// ---------- 6-digit pairing code (rendezvous only) + ECDH key agreement ----------

/**
 * The 6 digits only find the two phones on the relay; they never protect the family key. Each phone makes a fresh
 * P-256 key pair; the relay passes the public keys; the invite travels sealed with an AES key derived (HKDF) from
 * the ECDH shared secret. Both phones show a 4-digit verification number made from both public keys: if they
 * match, nobody (not even the relay) sits in the middle. The parent then still approves the device.
 */
export function newPairDigits(): string {
  // Rejection sampling: uniform 000000–999999.
  for (;;) {
    const n = new DataView(randomBytes(4).buffer).getUint32(0);
    if (n < 4_294_000_000) return String(n % 1_000_000).padStart(6, '0');
  }
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

/** Accepts "123 456", "123-456", Bangla digits (১২৩৪৫৬) or a mix. Returns the 6 digits or null. */
export function parsePairDigits(text: string): string | null {
  const ascii = Array.from(text, (ch) => (BN_DIGITS.includes(ch) ? String(BN_DIGITS.indexOf(ch)) : ch)).join('');
  const d = ascii.replace(/[\s\-.,]/g, '');
  return /^\d{6}$/.test(d) ? d : null;
}

/** "123456" → "123 456" (Bangla digits for locale bn). */
export function formatPairDigits(code: string, locale = 'en'): string {
  const s = `${code.slice(0, 3)} ${code.slice(3)}`;
  return locale === 'bn' ? Array.from(s, (ch) => (/\d/.test(ch) ? BN_DIGITS[Number(ch)]! : ch)).join('') : s;
}

/** Where the two phones meet on the relay: a hash of the digits (the digits are not sent). */
export const pairDigitsLookup = (code: string) => sha256Hex(`nirapod-pair6|${code}`);

export interface PairKeys {
  priv: CryptoKey;
  /** Uncompressed P-256 public key, base64url (87 characters). */
  pub: string;
}

export async function newPairKeys(): Promise<PairKeys> {
  const kp = (await subtle().generateKey(ECDH, false, ['deriveBits'])) as CryptoKeyPair;
  return { priv: kp.privateKey, pub: b64url(await subtle().exportKey('raw', kp.publicKey)) };
}

/** The AES key both phones agree on. pubP = parent's, pubC = child's public key (both bound into the key). */
async function pairAgreedKey(mine: PairKeys, otherPub: string, pubP: string, pubC: string): Promise<CryptoKey> {
  const other = await subtle().importKey('raw', fromB64url(otherPub), ECDH, false, []);
  const bits = await subtle().deriveBits({ name: 'ECDH', public: other }, mine.priv, 256);
  const hk = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('nirapod-pair6-v1'), info: enc.encode(`${pubP}|${pubC}`) },
    hk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** 4-digit number shown on both phones; it matches only if both see the same two public keys. */
export async function pairVerifyNumber(pubP: string, pubC: string): Promise<string> {
  const h = new Uint8Array(await subtle().digest('SHA-256', enc.encode(`nirapod-pair6-verify|${pubP}|${pubC}`)));
  return String(new DataView(h.buffer).getUint32(0) % 10_000).padStart(4, '0');
}

const PAIR_AD = enc.encode('nirapod-pair6-invite');

export interface Invite {
  f: string;
  k: string;
}

/** Parent: seals the invite for the child whose public key arrived (only that phone can open it). */
export async function sealInviteFor(mine: PairKeys, pubC: string, invite: Invite): Promise<Sealed> {
  const iv = randomBytes(12);
  const k = await pairAgreedKey(mine, pubC, mine.pub, pubC);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: PAIR_AD }, k, enc.encode(JSON.stringify(invite)));
  return { v: FAMILY_CRYPTO_VERSION, iv: b64url(iv), ct: b64url(ct) };
}

/** Child: opens the invite with its own key pair and the parent's public key. */
export async function openInviteFrom(mine: PairKeys, pubP: string, item: Sealed): Promise<Invite> {
  const k = await pairAgreedKey(mine, pubP, pubP, mine.pub);
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64url(item.iv), additionalData: PAIR_AD }, k, fromB64url(item.ct));
  const inv = JSON.parse(dec.decode(pt)) as Invite;
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(inv.k)) || !/^[A-Za-z0-9_-]{22}$/.test(String(inv.f))) throw new Error('bad invite');
  return { f: inv.f, k: inv.k };
}

// ---------- join link ----------

/** …/family/join#k=<key>&f=<familyId>: the fragment is never sent to the server. */
export function joinLink(origin: string, locale: string, invite: Invite): string {
  return `${origin}/${locale}/family/join#k=${invite.k}&f=${invite.f}`;
}

export function parseJoinFragment(hash: string): Invite | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const k = p.get('k');
  const f = p.get('f');
  if (!k || !f || !/^[A-Za-z0-9_-]{43}$/.test(k) || !/^[A-Za-z0-9_-]{22}$/.test(f)) return null;
  return { k, f };
}
