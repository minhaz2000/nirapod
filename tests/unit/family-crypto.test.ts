import { describe, expect, it } from 'vitest';
import {
  b64url,
  fromB64url,
  joinLink,
  newDeviceKeyPair,
  newFamilyKey,
  newPairCode,
  open,
  openInvite,
  openWithAny,
  PAIR_WORDS,
  pairLookup,
  parseJoinFragment,
  parsePairCode,
  randomId,
  seal,
  sealInvite,
  unwrapFamilyKey,
  wrapFamilyKey,
} from '@/lib/family/crypto';

const F = randomId();

describe('family crypto (AES-GCM, WebCrypto)', () => {
  it('round-trips an item and uses a fresh 96-bit IV every time', async () => {
    const k = newFamilyKey();
    expect(fromB64url(k)).toHaveLength(32);
    const a = await seal(k, F, 'checkin', { at: 123 });
    const b = await seal(k, F, 'checkin', { at: 123 });
    expect(fromB64url(a.iv)).toHaveLength(12);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
    expect(await open(k, F, 'checkin', a)).toEqual({ at: 123 });
  });

  it('rejects tampering: changed ciphertext, IV, type, family, version or key', async () => {
    const k = newFamilyKey();
    const s = await seal(k, F, 'alert', { event: 'emergency_999' });
    const ct = fromB64url(s.ct);
    ct[0] = ct[0]! ^ 1;
    await expect(open(k, F, 'alert', { ...s, ct: b64url(ct) })).rejects.toThrow();
    const iv = fromB64url(s.iv);
    iv[3] = iv[3]! ^ 1;
    await expect(open(k, F, 'alert', { ...s, iv: b64url(iv) })).rejects.toThrow();
    await expect(open(k, F, 'checkin', s)).rejects.toThrow(); // associated data: type
    await expect(open(k, randomId(), 'alert', s)).rejects.toThrow(); // associated data: family
    await expect(open(k, F, 'alert', { ...s, v: 2 })).rejects.toThrow(); // version
    await expect(open(newFamilyKey(), F, 'alert', s)).rejects.toThrow();
  });

  it('openWithAny tries older keys (items sent just before a rotation)', async () => {
    const oldK = newFamilyKey();
    const newK = newFamilyKey();
    const s = await seal(oldK, F, 'checkin', { at: 1 });
    expect(await openWithAny([newK, oldK], F, 'checkin', s)).toEqual({ at: 1 });
    await expect(openWithAny([newK], F, 'checkin', s)).rejects.toThrow();
  });

  it('key rotation: only the intended device can unwrap the new key', async () => {
    const child = await newDeviceKeyPair();
    const other = await newDeviceKeyPair();
    const next = newFamilyKey();
    const w = await wrapFamilyKey(next, child.publicJwk, F);
    expect(JSON.stringify(w)).not.toContain(next);
    expect(await unwrapFamilyKey(w, child.privateJwk, F)).toBe(next);
    await expect(unwrapFamilyKey(w, other.privateJwk, F)).rejects.toThrow();
    await expect(unwrapFamilyKey(w, child.privateJwk, randomId())).rejects.toThrow();
  });

  it('join link carries the key only in the fragment', () => {
    const inv = { f: F, k: newFamilyKey() };
    const link = joinLink('https://nirapod.app', 'bn', inv);
    const u = new URL(link);
    expect(u.pathname).toBe('/bn/family/join');
    expect(u.search).toBe('');
    expect(u.hash).toContain(inv.k);
    expect(parseJoinFragment(u.hash)).toEqual(inv);
    expect(parseJoinFragment('#k=short&f=x')).toBeNull();
  });

  it('6-word code: 256 unique words, parsing is forgiving, the invite opens only with the right words', async () => {
    expect(PAIR_WORDS).toHaveLength(256);
    expect(new Set(PAIR_WORDS).size).toBe(256);
    const words = newPairCode();
    expect(words).toHaveLength(6);
    expect(parsePairCode(`  ${words.join(', ').toUpperCase()} `)).toEqual(words);
    expect(parsePairCode('apple banana')).toBeNull();
    expect(parsePairCode('apple banana cat dog egg zzzz')).toBeNull();
    const lookup = await pairLookup(words);
    expect(lookup).toMatch(/^[0-9a-f]{64}$/);
    expect(lookup).not.toContain(words[0]);
    const inv = { f: F, k: newFamilyKey() };
    const sealed = await sealInvite(words, inv);
    expect(await openInvite(words, sealed)).toEqual(inv);
    const wrong = [...words.slice(0, 5), words[5] === 'apple' ? 'arrow' : 'apple'];
    await expect(openInvite(wrong, sealed)).rejects.toThrow();
  });
});
