/**
 * Family Plan end-to-end encryption (WebCrypto only; works in browsers and Node 20+).
 *
 * - Family key: random 256-bit AES-GCM key created on the parent's phone. It travels only in the URL fragment of the
 *   join link (never sent to the server) or, for the 6-word fallback, encrypted with a key derived from the words.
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

// ---------- 6-word fallback pairing code ----------

/** 256 short, easy words (8 bits each): 6 words = 48 bits, used once within 10 minutes. */
export const PAIR_WORDS = (
  'apple arrow baby badge bag ball banana band bank barn basket bat bean bear bed bee bell belt bench bird boat bone ' +
  'book boot bottle bowl box boy bread brick bridge brush bus butter cake camel camp candle cap car card carpet cart ' +
  'cat chair chalk cheese chess chick child cloud coat coin comb corn cow crab crow cup curry desk dish dog doll door ' +
  'dove drum duck eagle egg engine eye fan farm feather fence field fig fish flag flower flute fog fork fox frog ' +
  'garden gate gift glass globe goat gold grape grass guitar hat hawk heart hill honey horn horse house ice ink ' +
  'iron jacket jam jar jeep juice kettle key kite knife lake lamp leaf lemon letter lily lime lion lock mango map ' +
  'market mat melon milk mirror moon motor mouse mug nest net note nut oak ocean oil onion orange owl paddy page ' +
  'paint palm pan paper park parrot path peach pear pen pencil pepper piano pillow pin pipe plate plum pond pot ' +
  'potato pumpkin queen rabbit radio rain ring river road robot rock roof rope rose salt sand saree scarf school ' +
  'seed shell ship shirt shoe silver sink sky sloth snail snake soap sock sofa spoon star stone storm sugar sun ' +
  'swan table tea tent tiger tile toast tomato tooth towel tower toy train tree truck tulip turtle umbrella van ' +
  'vase violin wall watch water wave whale wheat wheel window wolf wood yak yard yarn zebra anchor axe bow canoe ' +
  'cherry clock cookie crown dragon hammer island ladder magnet needle'
).split(' ');

export function newPairCode(): string[] {
  return Array.from(randomBytes(6), (b) => PAIR_WORDS[b]!);
}

/** Normalises typed words (any case, extra spaces, commas or dashes). Returns null unless all 6 are known words. */
export function parsePairCode(text: string): string[] | null {
  const words = text.toLowerCase().split(/[\s,.-]+/).filter(Boolean);
  return words.length === 6 && words.every((w) => PAIR_WORDS.includes(w)) ? words : null;
}

/** Where the encrypted invite is stored on the relay: a hash of the words (the words themselves never leave the phone). */
export const pairLookup = (words: string[]) => sha256Hex(`nirapod-pair-lookup|${words.join(' ')}`);

async function pairKey(words: string[]): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', enc.encode(words.join(' ')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('nirapod-pair-v1'), iterations: 200_000 },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface Invite {
  f: string;
  k: string;
}

export async function sealInvite(words: string[], invite: Invite): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, await pairKey(words), enc.encode(JSON.stringify(invite)));
  return { v: FAMILY_CRYPTO_VERSION, iv: b64url(iv), ct: b64url(ct) };
}

export async function openInvite(words: string[], item: Sealed): Promise<Invite> {
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64url(item.iv) }, await pairKey(words), fromB64url(item.ct));
  return JSON.parse(dec.decode(pt)) as Invite;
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
