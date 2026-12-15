/**
 * Pack-scan fixes: dates in header rows and noisy OCR, batch numbers on the next line, low-confidence brand lines,
 * the careful second OCR pass, the local threshold, and identification from what the phone actually read on the
 * photo-like fixtures (tests/fixtures/packs). Bangladeshi examples: Napa (paracetamol), Seclo (omeprazole),
 * Comet (metformin).
 */
import Database from 'better-sqlite3';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { identifyPack, type PackEvidence } from '@/lib/medicine/identify';
import { formKey, nameKey, strengthKey } from '@/lib/medicine/normalise';
import { productsByBrandKey } from '@/lib/medicine/repo';
import { MEDICINE_INDEXES, MEDICINE_SCHEMA } from '@/lib/medicine/schema';
import { parseBatch } from '@/lib/ocr/batch';
import { parsePackDates } from '@/lib/ocr/expiry';
import { adaptiveThreshold } from '@/lib/ocr/image';
import { brandCandidates, evidenceFromReading, needsCarefulPass, readPackPasses } from '@/lib/ocr/pack';
import { generateWithFallback } from '@/lib/server/gemini';

vi.mock('server-only', () => ({}));

describe('expiry: common Bangladeshi pack formats', () => {
  it.each([
    ['EXP 04/2028', undefined, { year: 2028, month: 4 }],
    ['EXP: APR 2028', undefined, { year: 2028, month: 4 }],
    ['Exp. Date 04-28', undefined, { year: 2028, month: 4 }],
    ['Exp: APR-28', undefined, { year: 2028, month: 4 }],
    ['MFG 05/2025 EXP 04/2028', { year: 2025, month: 5 }, { year: 2028, month: 4 }],
    ['Mfg: MAY 2025   Exp: APR 2028', { year: 2025, month: 5 }, { year: 2028, month: 4 }],
    ['MFD: 05/25 EXP: 04/28', { year: 2025, month: 5 }, { year: 2028, month: 4 }],
    // Sparse OCR puts each label and value on its own line.
    ['MFG\n\n05/2025\n\nEXP\n\n04/2028', { year: 2025, month: 5 }, { year: 2028, month: 4 }],
    // A slash read as "|" or "1".
    ['Exp 04|2028', undefined, { year: 2028, month: 4 }],
    ['MFG 05/2025 EXP 0412028', { year: 2025, month: 5 }, { year: 2028, month: 4 }],
  ])('%j', (text, mfg, exp) => {
    expect(parsePackDates(text)).toEqual({ ...(mfg ? { mfg } : {}), exp });
  });

  it('header row "MFG. DATE  EXP. DATE" with the dates below: MFG is never taken as EXP', () => {
    // This used to give EXP = 06/2025 (the MFG column) and MFG = 05/2027.
    expect(parsePackDates('MFG. DATE EXP. DATE\n06/2025 05/2027')).toEqual({ mfg: { year: 2025, month: 6 }, exp: { year: 2027, month: 5 } });
    expect(parsePackDates('Batch No. MFG, DATE EXp, DATE\nC2506 06/2025 05/2027')).toEqual({ mfg: { year: 2025, month: 6 }, exp: { year: 2027, month: 5 } });
  });

  it('two dates each printed next to their own label are kept as printed (expiry-before-manufacture is still flagged)', () => {
    expect(parsePackDates('Mfg. Date: 06/2025   Exp. Date: 01/2024')).toEqual({ mfg: { year: 2025, month: 6 }, exp: { year: 2024, month: 1 } });
  });

  it('an unlabelled date is never taken as the expiry', () => {
    expect(parsePackDates('Napa 500 mg 04/2028')).toEqual({});
  });
});

describe('batch number on the next line', () => {
  it.each([
    ['Batch No.\n\n5124\n\nMFG\n\n05/2025', '5124'],
    ['Batch No. MFG. DATE EXP. DATE\nC2506 06/2025 05/2027', 'C2506'],
    ['Lot:\n24A12', '24A12'],
    ['Batch No.: 2405123', '2405123'],
  ])('%j → %s', (text, code) => expect(parseBatch(text)).toBe(code));

  it('a date or a word on the next line is not a batch number', () => {
    expect(parseBatch('Batch No.\n\n06/2025')).toBeNull();
    expect(parseBatch('Batch\nTablet')).toBeNull();
  });
});

describe('brand lines', () => {
  it('a big brand line read with low confidence is kept (after the confident ones), not dropped', () => {
    const lines = [
      { text: 'Comets', height: 120, confidence: 18 },
      { text: 'Metformin Hydrochloride BP 500 mg', height: 40, confidence: 90 },
    ];
    expect(brandCandidates([], '', 8, lines)).toEqual(['Metformin Hydrochloride', 'Metformin', 'Hydrochloride', 'Comets']);
  });
});

// What the phone read from the photo-like fixtures (first pass, then the careful pass), captured from the app.
const COMET_PASS_1 = {
  text: 'Comets\n\nMetformin Hydrochloride BP 500 mg\n\nTablet\n\nSquare Pharmaceuticals Ltd.\n\nBatch No. MFG. DATE EXP. DATE\n\n"পপ DEES ORR\n',
  lines: [
    { text: 'Comets', height: 118, confidence: 21 },
    { text: 'Metformin Hydrochloride BP 500 mg', height: 40, confidence: 88 },
    { text: 'Tablet', height: 38, confidence: 91 },
    { text: 'Square Pharmaceuticals Ltd.', height: 32, confidence: 86 },
    { text: 'Batch No. MFG. DATE EXP. DATE', height: 28, confidence: 80 },
  ],
};
const COMET_PASS_2 = {
  text: 'Comet\nMetformiy, Hydrochlopig, BP 500 mg\nTablet\nSquare Pharmaceyticy) Led.\nBatch No. MFG, DATE EXp, DATE\nC2506 06/2025 05/2027\n',
  lines: [
    { text: 'Comet', height: 116, confidence: 70 },
    { text: 'Metformiy, Hydrochlopig, BP 500 mg', height: 40, confidence: 60 },
    { text: 'Tablet', height: 38, confidence: 90 },
    { text: 'Square Pharmaceyticy) Led.', height: 32, confidence: 55 },
    { text: 'Batch No. MFG, DATE EXp, DATE', height: 28, confidence: 70 },
    { text: 'C2506 06/2025 05/2027', height: 28, confidence: 75 },
  ],
};
const NAPA_PASS = {
  text: 'Napa নাপা\n\nParacetamol BP 500 mg\n\nTablet\n\n10 x 10 Tablets\n\nBeximco Pharmaceuticals Ltd.\n\nBatch No.\n\n5124\n\nMFG\n\n05/2025\n\nEXP\n\n04/2028\n\nMRP Tk. 12.00 per strip\n',
  lines: [
    { text: 'Napa নাপা', height: 130, confidence: 90 },
    { text: 'Paracetamol BP 500 mg', height: 44, confidence: 92 },
    { text: 'Tablet', height: 40, confidence: 93 },
    { text: 'Beximco Pharmaceuticals Ltd.', height: 33, confidence: 90 },
  ],
};

describe('careful second pass', () => {
  it('is needed only when the first pass missed the expiry, the name, or read nothing useful', () => {
    expect(needsCarefulPass(readPackPasses([NAPA_PASS]))).toBe(false);
    expect(needsCarefulPass(readPackPasses([COMET_PASS_1]))).toBe(true);
  });

  it('combines both passes: dates from the pass that read them, brand lines from both', () => {
    const r = readPackPasses([COMET_PASS_1, COMET_PASS_2]);
    expect(r.dates).toEqual({ mfg: { year: 2025, month: 6 }, exp: { year: 2027, month: 5 } });
    expect(r.batch).toBe('C2506');
    expect(r.brandCandidates[0]).toBe('Comet');
    expect(r.source).toBe('ocr');
  });

  it('dates come from one pass only: an MFG of one pass is never paired with an EXP of another', () => {
    const r = readPackPasses([{ text: 'MFG 05/2025' }, { text: 'MFG 01/2020 EXP 04/2028' }]);
    expect(r.dates).toEqual({ mfg: { year: 2020, month: 1 }, exp: { year: 2028, month: 4 } });
  });
});

describe('local threshold (shadows)', () => {
  it('keeps dark text readable on both the bright and the shadowed half of a pack', () => {
    const w = 120;
    const h = 40;
    const gray = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const paper = x < 60 ? 230 : 110; // right half in shadow
        const ink = y >= 18 && y <= 21 && x % 10 < 6; // a row of "letters"
        gray[y * w + x] = ink ? paper - 70 : paper;
      }
    }
    const out = adaptiveThreshold(gray, w, h, 16);
    expect(out[19 * w + 2]).toBe(0); // ink, bright half
    expect(out[19 * w + 92]).toBe(0); // ink, shadowed half (a global threshold turns all of it black or white)
    expect(out[5 * w + 2]).toBe(255); // paper, bright half
    expect(out[5 * w + 92]).toBe(255); // paper, shadowed half
  });
});

describe('identification from what the phone read', () => {
  const db = new Database(':memory:');
  beforeAll(() => {
    db.exec(MEDICINE_SCHEMA);
    db.exec(MEDICINE_INDEXES);
    const generics = ['Paracetamol', 'Omeprazole', 'Metformin Hydrochloride'];
    const gen = db.prepare('INSERT INTO generics VALUES (?, ?, ?, ?, ?, ?)');
    generics.forEach((g, i) => gen.run(i + 1, g, nameKey(g), null, null, null));
    const ins = db.prepare('INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    let id = 0;
    const add = (brand: string, generic: string, maker: string, form: string, strength: string) =>
      ins.run(++id, brand, nameKey(brand), generics.indexOf(generic) + 1, nameKey(generic), null, maker, form, formKey(form), strength, strengthKey(strength), 1, 'piece', '[]');
    add('Napa', 'Paracetamol', 'Beximco Pharmaceuticals Ltd.', 'Tablet', '500mg');
    add('Napa', 'Paracetamol', 'Beximco Pharmaceuticals Ltd.', 'Syrup', '120mg/5ml');
    add('Seclo', 'Omeprazole', 'Square Pharmaceuticals Ltd.', 'Capsule', '20mg');
    add('Comet', 'Metformin Hydrochloride', 'Square Pharmaceuticals Ltd.', 'Tablet', '500mg');
    add('Comet', 'Metformin Hydrochloride', 'Square Pharmaceuticals Ltd.', 'Tablet', '850mg');
    add('Metformin', 'Metformin Hydrochloride', 'Albion Laboratories Ltd.', 'Tablet', '500 mg/ 850 mg');
  });
  const identify = (e: PackEvidence) => identifyPack(db, e, (k) => productsByBrandKey(db, k));

  it('Comet 500 (dim, tilted photo): the brand printed largest wins over the generic name "Metformin"', () => {
    // Before the fix only the first pass existed, "Comets" was dropped, and the Albion brand "Metformin" was shown.
    const id = identify(evidenceFromReading(readPackPasses([COMET_PASS_1, COMET_PASS_2])));
    expect(id.best?.product).toMatchObject({ brand: 'Comet', strength: '500mg' });
    expect(id.verdict).not.toBe('none');
  });

  it('Napa 500 (phone photo): strong match', () => {
    const id = identify(evidenceFromReading(readPackPasses([NAPA_PASS])));
    expect(id.verdict).toBe('strong');
    expect(id.best?.product).toMatchObject({ brand: 'Napa', strength: '500mg', form: 'Tablet' });
  });
});

describe('AI pack reading: a person is waiting', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ok = (text: string) => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] }));
  const timeout = () => Promise.reject(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));

  it('with a time budget, a model that times out is skipped for the next fallback model', async () => {
    const f = vi.fn().mockImplementationOnce(timeout).mockResolvedValueOnce(ok('{}'));
    vi.stubGlobal('fetch', f);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const r = await generateWithFallback({ apiKey: 'k', model: 'main', fallbacks: ['fb-1'] }, { contents: [] }, 15_000, 'pack-read', 28_000);
    expect(r).toMatchObject({ ok: true, model: 'fb-1' });
  });

  it('without a budget a timeout is not retried (unchanged for other callers)', async () => {
    const f = vi.fn().mockImplementation(timeout);
    vi.stubGlobal('fetch', f);
    const r = await generateWithFallback({ apiKey: 'k', model: 'main', fallbacks: ['fb-1'] }, { contents: [] }, 15_000);
    expect(r).toMatchObject({ ok: false, kind: 'timeout' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('no new model is tried once the budget is spent', async () => {
    vi.useFakeTimers();
    try {
      const f = vi.fn().mockImplementation(async () => {
        vi.advanceTimersByTime(27_000);
        return new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'overloaded' } }), { status: 503 });
      });
      vi.stubGlobal('fetch', f);
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const r = await generateWithFallback({ apiKey: 'k', model: 'main', fallbacks: ['fb-1', 'fb-2'] }, { contents: [] }, 15_000, 'pack-read', 28_000);
      expect(r).toMatchObject({ ok: false, status: 503, model: 'main' });
      expect(f).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('/api/pack/read: an overloaded or slow AI answers 503 at once, so the app reads the pack on the phone', async () => {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'g-key';
    process.env.GEMINI_MODEL = 'main-model';
    try {
      vi.resetModules();
      const { POST } = await import('@/app/api/pack/read/route');
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'high demand' } }), { status: 503 })));
      const body = { image: Buffer.from('pack').toString('base64'), mediaType: 'image/jpeg' };
      const res = await POST(new Request('http://localhost/api/pack/read', { method: 'POST', body: JSON.stringify(body) }) as never);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: 'unavailable', reason: 'network' });
    } finally {
      for (const k of ['LLM_PROVIDER', 'GEMINI_API_KEY', 'GEMINI_MODEL']) delete process.env[k];
    }
  });
});
