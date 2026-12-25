/**
 * Real Bangladeshi strips (tests/fixtures/packs/real): the on-phone OCR text of each photo, captured once
 * (tests/fixtures/packs/real/ocr/*.txt), drives the rules below without running tesseract.
 */
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { banglaBrandHits, identifyPack, latinisePackText } from '@/lib/medicine/identify';
import { productsByBrandKey } from '@/lib/medicine/repo';
import { embossedExpiryInText, parseExpiryCode } from '@/lib/ocr/emboss';
import { readPack, looksLikePrintedSide, readingFromVision, evidenceFromReading } from '@/lib/ocr/pack';
import { checkMissingBatch, expiryStatus, findSuspiciousSigns } from '@/lib/rules/medicine';

const ocr = (name: string) => readFileSync(`tests/fixtures/packs/real/ocr/${name}.txt`, 'utf8');
const BLISTERS = ['capsule-strip-back-no-name-1', 'capsule-strip-back-no-name-2', 'square-tablet-strip-back-no-name'];
const PRINTED = ['candifast-sb-itraconazole-65mg', 'paridon-10-domperidone-10mg', 'maxpro-20-esomeprazole-20mg'];

describe('embossed expiry code: E + MMYY', () => {
  it.each([
    ['P150625E0728', 7, 2028],
    ['5H02404E0728', 7, 2028],
    ['260813 E0228', 2, 2028],
    ['E0629', 6, 2029],
    ['e 09 27', 9, 2027],
    ['0927', 9, 2027],
    ['EO7Z8', 7, 2028], // look-alike letters in a typed code
  ])('%s → %i/%i', (code, month, year) => {
    expect(parseExpiryCode(code)?.date).toEqual({ month, year });
  });

  it.each(['E1328', 'E0019', 'E0799', 'SHU2404FOF2853', 'HHU2404L0128S', '', 'Exp 07'])('%s is refused', (code) => {
    expect(parseExpiryCode(code)).toBeNull();
  });

  it('finds a clean code in OCR text but not words or printed labels', () => {
    expect(embossedExpiryInText('SQUARE\n5H02404E0728\n')?.code).toBe('E0728');
    expect(embossedExpiryInText('batch 260813 E0228')?.date).toEqual({ month: 2, year: 2028 });
    expect(embossedExpiryInText('TABLE0728 ONE0728')).toBeNull();
    expect(embossedExpiryInText('Exp 0728')).toBeNull();
  });

  it('a possible expiry gets the usual expiry check', () => {
    const today = new Date('2026-12-26T10:00:00+06:00');
    expect(expiryStatus({ exp: parseExpiryCode('E0728')!.date }, today).status).toBe('ok');
    expect(expiryStatus({ exp: parseExpiryCode('E0127')!.date }, today).status).toBe('expiresSoon');
    expect(expiryStatus({ exp: parseExpiryCode('E1126')!.date }, today).status).toBe('expired');
  });

  it('readPack marks an embossed date as possible (expCode), a printed one not', () => {
    expect(readPack('Napa\n5H02404E0728').dates).toEqual({ exp: { month: 7, year: 2028 }, expCode: 'E0728' });
    expect(readPack('Napa\nEXP 07/2028').dates.expCode).toBeUndefined();
  });

  it('the AI embossed_code is used only when it fits the rule', () => {
    const base = { brand: '', generic: '', strength: '', dosage_form: '', manufacturer: '', expiry_date: '', manufacturing_date: '', batch_number: '', dar_number: '', visible_text: 'SQUARE' };
    expect(readingFromVision({ ...base, embossed_code: 'P150625E0728' }).dates).toEqual({ exp: { month: 7, year: 2028 }, expCode: 'E0728' });
    expect(readingFromVision({ ...base, embossed_code: 'SHU2404FOF2853' }).dates.exp).toBeUndefined();
    // A printed, labelled expiry wins over the code.
    expect(readingFromVision({ ...base, expiry_date: 'EXP 03/2027', embossed_code: 'E0728' }).dates).toEqual({ exp: { month: 3, year: 2027 } });
  });
});

describe('blister side vs printed side (real photos)', () => {
  it.each(BLISTERS)('%s: nothing printed was read → blister side', (name) => {
    expect(looksLikePrintedSide(ocr(name))).toBe(false);
  });
  it.each(PRINTED)('%s: printed side', (name) => {
    expect(looksLikePrintedSide(ocr(name))).toBe(true);
  });
  it('Bangla-only strength or pack words count as printed', () => {
    expect(looksLikePrintedSide('ম্যাক্সপ্রো ২০ মি.গ্রা.')).toBe(true);
    expect(looksLikePrintedSide('রেনাটা লিমিটেড ট্যাবলেট')).toBe(true);
    expect(looksLikePrintedSide('SQUARE SQUARE')).toBe(false);
  });
});

describe('identify the printed side against the medicine database (real OCR text)', () => {
  const db = new Database('data/build/medicines.sqlite', { readonly: true });
  const id = (name: string) => identifyPack(db, evidenceFromReading(readPack(ocr(name))), (k) => productsByBrandKey(db, k));

  it.each([
    ['candifast-sb-itraconazole-65mg', 'Candifast SB', 'Itraconazole', '65mg', 'Capsule', 'Everest'],
    ['paridon-10-domperidone-10mg', 'Paridon', 'Domperidone', '10mg', 'Tablet', 'Drug International'],
    ['maxpro-20-esomeprazole-20mg', 'Maxpro', 'Esomeprazole', '20mg', 'Tablet', 'Renata'],
  ])('%s → %s (%s %s %s, %s)', (name, brand, generic, strength, form, maker) => {
    const r = id(name);
    expect(r.verdict).toBe('strong');
    expect(r.best!.product).toMatchObject({ brand, strength, form });
    expect(r.best!.product.generic).toContain(generic);
    expect(r.best!.product.manufacturer).toContain(maker);
  });

  it('Bangla brand printing is matched by sound: "ম্যাক্সপো" (OCR of ম্যাক্সপ্রো) → Maxpro', () => {
    const hits = banglaBrandHits('ম্যাক্সপো ২', { phonetic: new Map([['makspro', ['maxpro']]]) });
    expect(hits.map((h) => h.key)).toContain('maxpro');
  });

  it('Bangla strength and form are read as English', () => {
    expect(latinisePackText('ইট্রাকোনাজল ৬৫ মিগ্রা ক্যাপসুল')).toMatch(/65\s+mg\s+capsule/);
    expect(latinisePackText('১০ মি.গ্রা. ট্যাবলেট')).toMatch(/10\s+mg\s+tablet/);
  });
});

describe('missing batch number on strips', () => {
  it('not a sign when nothing about batch or dates is printed (the code is embossed)', () => {
    expect(checkMissingBatch(null, 'Paridon-10\nDomperidone BP 10 mg\nDrug International Ltd.')).toBeNull();
  });
  it('still a sign when a batch label or printed dates are there without a batch', () => {
    expect(checkMissingBatch(null, 'Napa\nBatch No.\nEXP 07/2028')).toEqual({ code: 'missingBatch' });
    expect(checkMissingBatch(null, 'Seclo 20\nMfg. Date: 06/2025 Exp. Date: 04/2028')).toEqual({ code: 'missingBatch' });
  });
  it('the real Paridon strip has no suspicious signs from the missing batch', () => {
    const r = readPack(ocr('paridon-10-domperidone-10mg'));
    const product = { brand: 'Paridon', manufacturer: 'Drug International Ltd.', unitPrice: null } as Parameters<typeof findSuspiciousSigns>[0]['product'];
    const codes = findSuspiciousSigns({ text: r.text, product, batch: r.batch, dates: r.dates, printedUnitPrice: null, today: new Date('2026-12-26') }).map((s) => s.code);
    expect(codes).not.toContain('missingBatch');
  });
});
