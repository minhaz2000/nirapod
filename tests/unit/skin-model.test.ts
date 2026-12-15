/** Private Skin Screening: preprocessing, temperature + softmax, rule 5 threshold, class order, CAM, privacy. */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rgbaToChw } from '@/lib/ai/preprocess';
import { computeCam, decideSkin, parseSkinMeta, screenSkin, screenSkinPhoto, softmaxWithTemperature, type SkinMeta, type SkinSessionLike } from '@/lib/ai/skin';

const REAL = JSON.parse(readFileSync('public/models/skin.json', 'utf8'));
const META = parseSkinMeta(REAL)!;

describe('the shipped skin.json', () => {
  it('parses, with the classes in the model output order and the calibration fields', () => {
    expect(META).not.toBeNull();
    expect(META.classes).toEqual(['healthy', 'scabies', 'other_skin']);
    expect(META.inputSize).toEqual([224, 224]);
    expect(META.min_confidence).toBe(0.7);
    expect(META.temperature).toBe(0.873983);
    expect(META.cam.featureShape).toEqual([576, 7, 7]);
    expect(META.cam.weights).toHaveLength(3);
    expect(META.preprocess).toMatchObject({ resize: 'stretch', colorOrder: 'RGB', layout: 'NCHW', dtype: 'float32' });
  });

  it('missing calibration or CAM fields → not usable (the app then says "model not loaded yet")', () => {
    expect(parseSkinMeta({ ...REAL, temperature: undefined })).toBeNull();
    expect(parseSkinMeta({ ...REAL, temperature: 0 })).toBeNull();
    expect(parseSkinMeta({ ...REAL, cam: undefined })).toBeNull();
    expect(parseSkinMeta({ ...REAL, cam: { ...REAL.cam, weights: REAL.cam.weights.slice(0, 2) } })).toBeNull();
    expect(parseSkinMeta({ ...REAL, classes: ['healthy', 'cancer', 'other_skin'] })).toBeNull();
    expect(parseSkinMeta(null)).toBeNull();
  });
});

describe('preprocessing (stretch, RGB, 0–1, (x − mean) / std, NCHW)', () => {
  it('normalises each channel with the model mean / std into CHW planes', () => {
    // 2 × 2 RGBA image: pixel 0 white, pixel 1 black, pixel 2 pure red, pixel 3 mid-grey (128)
    const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 128, 128, 128, 255]);
    const out = rgbaToChw(rgba, 2, META.mean, META.std);
    expect(out).toHaveLength(12);
    const [mr, mg, mb] = META.mean;
    const [sr, sg, sb] = META.std;
    // R plane = indices 0..3, G = 4..7, B = 8..11
    expect(out[0]).toBeCloseTo((1 - mr) / sr, 5); // white R
    expect(out[1]).toBeCloseTo((0 - mr) / sr, 5); // black R
    expect(out[2]).toBeCloseTo((1 - mr) / sr, 5); // red R
    expect(out[6]).toBeCloseTo((0 - mg) / sg, 5); // red G
    expect(out[10]).toBeCloseTo((0 - mb) / sb, 5); // red B
    expect(out[3]).toBeCloseTo((128 / 255 - mr) / sr, 5);
    expect(out[11]).toBeCloseTo((128 / 255 - mb) / sb, 5);
    expect((1 - 0.485) / 0.229).toBeCloseTo(2.2489, 4); // the ImageNet numbers in skin.json
  });
});

describe('temperature + softmax', () => {
  it('divides the logits by the temperature BEFORE the softmax', () => {
    const logits = [2, 1, 0];
    const t = 2;
    const expected = [1, 0.5, 0].map(Math.exp);
    const sum = expected.reduce((a, b) => a + b, 0);
    softmaxWithTemperature(logits, t).forEach((p, i) => expect(p).toBeCloseTo(expected[i]! / sum, 10));
    // not the same as softmax(logits) / T or softmax(logits)
    expect(softmaxWithTemperature(logits, 2)[0]).not.toBeCloseTo(softmaxWithTemperature(logits, 1)[0]!, 3);
  });
  it('sums to 1 and is stable for large logits', () => {
    const p = softmaxWithTemperature([1000, 999, -1000], 1.003224);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(p.every(Number.isFinite)).toBe(true);
  });
});

describe('rule 5: not sure below min_confidence; class order from skin.json', () => {
  const m = { classes: META.classes, min_confidence: META.min_confidence };
  it('labels at exactly min_confidence (0.7 in the shipped skin.json), not sure just below it', () => {
    expect(decideSkin([0.1, 0.7, 0.2], m)).toMatchObject({ kind: 'label', label: 'scabies', confidence: 0.7 });
    expect(decideSkin([0.1, 0.6999, 0.2001], m)).toEqual({ kind: 'not_sure', confidence: 0.6999 });
    // 0.65 would have been labelled at the old 0.6 threshold; at 0.7 it must be "not sure".
    expect(decideSkin([0.1, 0.65, 0.25], m)).toEqual({ kind: 'not_sure', confidence: 0.65 });
  });
  it('the label comes from the index in "classes"', () => {
    expect(decideSkin([0.9, 0.05, 0.05], m)).toMatchObject({ label: 'healthy', index: 0 });
    expect(decideSkin([0.05, 0.9, 0.05], m)).toMatchObject({ label: 'scabies', index: 1 });
    expect(decideSkin([0.05, 0.05, 0.9], m)).toMatchObject({ label: 'other_skin', index: 2 });
    // a different class order in the metadata changes the label for the same output position
    expect(decideSkin([0.05, 0.9, 0.05], { classes: ['scabies', 'healthy', 'other_skin'], min_confidence: META.min_confidence })).toMatchObject({ label: 'healthy' });
  });
  it('NaN is never shown as a label', () => {
    expect(decideSkin([NaN, NaN, NaN], m).kind).toBe('not_sure');
  });
});

describe('CAM (notebooks/README.md formula)', () => {
  it('recomputes relu(Σ_k w[k]·F[k] + b) normalised to 0–1 from fixed fake features', () => {
    // K = 2 channels, 2 × 2 map. F0 = [1, 2; 3, 4], F1 = [4, 3; 2, 1]; w = [1, -0.5], b = -1
    const features = new Float32Array([1, 2, 3, 4, 4, 3, 2, 1]);
    const cam = computeCam(features, [2, 2, 2], [1, -0.5], -1);
    // raw = F0 - 0.5·F1 - 1 = [1-2-1, 2-1.5-1, 3-1-1, 4-0.5-1] = [-2, -0.5, 1, 2.5] → relu [0, 0, 1, 2.5] → /2.5
    expect(Array.from(cam)).toEqual([0, 0, 0.4, 1].map((v) => Math.fround(v)));
  });
  it('all-negative maps stay zero (no division by zero)', () => {
    expect(Array.from(computeCam(new Float32Array([1, 1, 1, 1]), [1, 2, 2], [-1], 0))).toEqual([0, 0, 0, 0]);
  });
  it('rejects features of the wrong size', () => {
    expect(() => computeCam(new Float32Array(3), [1, 2, 2], [1], 0)).toThrow();
  });
});

/** A fake ONNX session: returns fixed logits and a feature map; records the feed. */
function fakeSession(logits: number[], features?: Float32Array): SkinSessionLike & { feeds: Record<string, unknown>[] } {
  const feeds: Record<string, unknown>[] = [];
  return {
    feeds,
    async run(feed) {
      feeds.push(feed);
      return {
        logits: { data: new Float32Array(logits), dims: [1, logits.length] },
        features: { data: features ?? new Float32Array(576 * 49).fill(0.1), dims: [1, 576, 7, 7] },
      };
    },
  };
}
const tensor = (data: Float32Array, dims: number[]) => ({ data, dims });
const INPUT = new Float32Array(3 * 224 * 224);

describe('screenSkin (model outputs → result)', () => {
  it('possible scabies with a heatmap computed from the scabies weights', async () => {
    const features = new Float32Array(576 * 49).map((_, i) => ((i * 7919) % 97) / 97);
    const r = await screenSkin(INPUT, fakeSession([0, 4, 0], features), META, tensor);
    expect(r.kind).toBe('label');
    if (r.kind !== 'label') return;
    expect(r.label).toBe('scabies');
    expect(r.camSize).toEqual([7, 7]);
    const expected = computeCam(features, [576, 7, 7], META.cam.weights[1]!, META.cam.bias[1]!);
    expect(Array.from(r.cam!)).toEqual(Array.from(expected));
  });
  it('healthy and other skin results carry no heatmap', async () => {
    const h = await screenSkin(INPUT, fakeSession([5, 0, 0]), META, tensor);
    expect(h).toMatchObject({ kind: 'label', label: 'healthy', cam: null });
    const o = await screenSkin(INPUT, fakeSession([0, 0, 5]), META, tensor);
    expect(o).toMatchObject({ kind: 'label', label: 'other_skin', cam: null });
  });
  it('close probabilities → not sure, with no label (rule 5)', async () => {
    const r = await screenSkin(INPUT, fakeSession([0.1, 0.2, 0.15]), META, tensor);
    expect(r.kind).toBe('not_sure');
    expect(r).not.toHaveProperty('label');
  });
  it('feeds the input under the name and shape from skin.json', async () => {
    const s = fakeSession([0, 0, 5]);
    await screenSkin(INPUT, s, META, tensor);
    expect(Object.keys(s.feeds[0]!)).toEqual(['input']);
    expect((s.feeds[0]!.input as { dims: number[] }).dims).toEqual([1, 3, 224, 224]);
  });
  it('missing outputs → "model not loaded", never a crash', async () => {
    const bad: SkinSessionLike = { run: async () => ({}) };
    expect((await screenSkin(INPUT, bad, META, tensor)).kind).toBe('model_not_loaded');
  });
  it('bad metadata → "model not loaded" without touching the model', async () => {
    const run = vi.fn();
    const r = await screenSkinPhoto({ width: 10, height: 10 } as unknown as ImageBitmap, { run }, { ...REAL, cam: undefined });
    expect(r.kind).toBe('model_not_loaded');
    expect(run).not.toHaveBeenCalled();
  });
});

describe('rule 9: the skin path makes no network request', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('screenSkin runs with fetch, XMLHttpRequest and sendBeacon all trapped', async () => {
    const trap = vi.fn(() => {
      throw new Error('network call from the skin code path');
    });
    vi.stubGlobal('fetch', trap);
    vi.stubGlobal('XMLHttpRequest', trap);
    vi.stubGlobal('navigator', { sendBeacon: trap });
    const r = await screenSkin(INPUT, fakeSession([0, 4, 0]), META as SkinMeta, tensor);
    expect(r.kind).toBe('label');
    expect(trap).not.toHaveBeenCalled();
  });
});

describe('e2e reference numbers belong to the shipped model', () => {
  const ref = JSON.parse(readFileSync('tests/fixtures/skin/reference.json', 'utf8'));
  it('reference.json was made from this exact skin.onnx and skin.json (rerun scripts/skin-reference.py after a model change)', async () => {
    const { createHash } = await import('node:crypto');
    expect(ref.model.sha256).toBe(createHash('sha256').update(readFileSync('public/models/skin.onnx')).digest('hex'));
    expect(ref.model.min_confidence).toBe(REAL.min_confidence);
    expect(ref.model.temperature).toBe(REAL.temperature);
    expect(ref.model.version).toBe(REAL.version);
  });
  it('the fixtures cover a label, a clear not-sure and a near-threshold not-sure', () => {
    expect(ref.images['synthetic-scabies.png'].decision).toBe('scabies');
    expect(ref.images['synthetic-not-sure.png'].decision).toBe('not_sure');
    const near = ref.images['synthetic-near-threshold.png'];
    expect(near.decision).toBe('not_sure');
    expect(near.topProb).toBeGreaterThanOrEqual(0.6);
    expect(near.topProb).toBeLessThan(REAL.min_confidence);
  });
});
