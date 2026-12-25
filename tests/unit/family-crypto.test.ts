import { describe, expect, it } from 'vitest';
import {
  b64url,
  fromB64url,
  joinLink,
  newDeviceKeyPair,
  newFamilyKey,
  formatPairDigits,
  newPairDigits,
  newPairKeys,
  open,
  openInviteFrom,
  openWithAny,
  pairDigitsLookup,
  pairVerifyNumber,
  parseJoinFragment,
  parsePairDigits,
  randomId,
  seal,
  sealInviteFor,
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

  it('6-digit code: uniform digits, Bangla and English digits accepted, shown as "123 456"', async () => {
    for (let i = 0; i < 50; i++) expect(newPairDigits()).toMatch(/^\d{6}$/);
    expect(parsePairDigits('123 456')).toBe('123456');
    expect(parsePairDigits(' ১২৩-৪৫৬ ')).toBe('123456');
    expect(parsePairDigits('১২৩456')).toBe('123456');
    expect(parsePairDigits('12345')).toBeNull();
    expect(parsePairDigits('12a456')).toBeNull();
    expect(formatPairDigits('123456')).toBe('123 456');
    expect(formatPairDigits('123456', 'bn')).toBe('১২৩ ৪৫৬');
    const lookup = await pairDigitsLookup('123456');
    expect(lookup).toMatch(/^[0-9a-f]{64}$/);
    expect(lookup).not.toContain('123456');
  });

  it('6-digit code: the invite is sealed with an ECDH key — the digits alone cannot open it', async () => {
    const P = await newPairKeys();
    const C = await newPairKeys();
    const inv = { f: F, k: newFamilyKey() };
    const sealed = await sealInviteFor(P, C.pub, inv);
    expect(await openInviteFrom(C, P.pub, sealed)).toEqual(inv);
    // Someone who knows the code but not the child's private key (e.g. the relay or an eavesdropper) cannot open it.
    const M = await newPairKeys();
    await expect(openInviteFrom(M, P.pub, sealed)).rejects.toThrow();
    // Both phones compute the same 4-digit verification number; a man in the middle gives a different one.
    const v = await pairVerifyNumber(P.pub, C.pub);
    expect(v).toMatch(/^\d{4}$/);
    expect(await pairVerifyNumber(P.pub, C.pub)).toBe(v);
    expect(await pairVerifyNumber(P.pub, M.pub)).not.toBe(v);
  });
});
