/**
 * Private Skin Screening: healthy / possible scabies / possible other skin condition, on the phone only.
 * The photo never leaves the device: this module makes no network request and stores nothing (rule 9).
 *
 * As described in public/models/skin.json (see notebooks/README.md):
 *  - input: the photo stretched to 224 × 224, RGB, 0–1, (x − mean) / std, NCHW float32;
 *  - outputs: "logits" [1, C] and "features" [1, K, 7, 7];
 *  - probabilities: softmax(logits / temperature), classes in the order of "classes";
 *  - below "min_confidence" no label is shown — "Not sure — please see a doctor" (rule 5);
 *  - heatmap (CAM): cam_c[i,j] = relu(Σ_k weights[c][k]·features[k,i,j] + bias[c]), normalised to 0–1.
 * A missing or broken model gives { kind: 'model_not_loaded' }; nothing here throws to the UI.
 */
import type { ModelMeta } from './session';

export interface SkinMeta extends ModelMeta {
  temperature: number;
  inputName: string;
  outputs: { logits: string; features: string };
  cam: { featureShape: [number, number, number]; weights: number[][]; bias: number[] };
  preprocess?: { resize: string; colorOrder: string; scale: string; layout: string; dtype: string };
}

export type SkinLabel = 'healthy' | 'scabies' | 'other_skin';

export type SkinOutcome =
  | { kind: 'label'; label: SkinLabel; confidence: number; probs: number[]; cam: Float32Array | null; camSize: [number, number] | null }
  | { kind: 'not_sure'; confidence: number; probs: number[] }
  | { kind: 'model_not_loaded'; reason: string };

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Validates the skin-specific metadata fields; null if anything needed for a safe result is missing. */
export function parseSkinMeta(meta: unknown): SkinMeta | null {
  const m = meta as Partial<SkinMeta> | null;
  if (!m || !Array.isArray(m.classes) || !m.classes.length) return null;
  if (!isNum(m.temperature) || m.temperature <= 0) return null;
  if (!isNum(m.min_confidence) || m.min_confidence <= 0 || m.min_confidence >= 1) return null;
  if (!Array.isArray(m.inputSize) || m.inputSize.length !== 2 || !m.inputSize.every(isNum)) return null;
  if (!Array.isArray(m.mean) || m.mean.length !== 3 || !Array.isArray(m.std) || m.std.length !== 3) return null;
  if (!m.classes.every((c) => c === 'healthy' || c === 'scabies' || c === 'other_skin')) return null;
  const cam = m.cam;
  if (!cam || !Array.isArray(cam.featureShape) || cam.featureShape.length !== 3) return null;
  const [k] = cam.featureShape;
  if (!Array.isArray(cam.weights) || cam.weights.length !== m.classes.length || !cam.weights.every((w) => Array.isArray(w) && w.length === k)) return null;
  if (!Array.isArray(cam.bias) || cam.bias.length !== m.classes.length) return null;
  return {
    ...(m as SkinMeta),
    inputName: typeof m.inputName === 'string' ? m.inputName : 'input',
    outputs: { logits: m.outputs?.logits ?? 'logits', features: m.outputs?.features ?? 'features' },
  };
}

/** softmax(logits / temperature), numerically stable. The temperature is applied BEFORE the softmax. */
export function softmaxWithTemperature(logits: ArrayLike<number>, temperature: number): number[] {
  const z = Array.from(logits, (v) => v / temperature);
  const max = Math.max(...z);
  const e = z.map((v) => Math.exp(v - max));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}

/** Top class (in the order of meta.classes) or "not sure" below min_confidence (rule 5). */
export function decideSkin(probs: number[], meta: Pick<SkinMeta, 'classes' | 'min_confidence'>): { kind: 'label'; label: SkinLabel; index: number; confidence: number } | { kind: 'not_sure'; confidence: number } {
  let index = 0;
  for (let i = 1; i < probs.length; i++) if (probs[i]! > probs[index]!) index = i;
  const confidence = probs[index]!;
  if (!(confidence >= meta.min_confidence)) return { kind: 'not_sure', confidence };
  return { kind: 'label', label: meta.classes[index] as SkinLabel, index, confidence };
}

/**
 * Class-activation map for one class from the feature map [K, H, W] (row-major) and that class's weights / bias:
 * relu(Σ_k w[k]·F[k,i,j] + b), divided by its maximum (all zeros stay zeros). Returns H·W values in 0–1.
 */
export function computeCam(features: ArrayLike<number>, shape: readonly [number, number, number], weights: readonly number[], bias: number): Float32Array {
  const [k, h, w] = shape;
  const plane = h * w;
  if (features.length !== k * plane) throw new Error(`features length ${features.length} ≠ ${k}×${h}×${w}`);
  const cam = new Float32Array(plane);
  for (let c = 0; c < k; c++) {
    const wc = weights[c]!;
    if (wc === 0) continue;
    const off = c * plane;
    for (let p = 0; p < plane; p++) cam[p]! += wc * features[off + p]!;
  }
  let max = 0;
  for (let p = 0; p < plane; p++) {
    const v = Math.max(0, cam[p]! + bias);
    cam[p] = v;
    if (v > max) max = v;
  }
  if (max > 0) for (let p = 0; p < plane; p++) cam[p]! /= max;
  return cam;
}

interface OrtTensorLike {
  data: unknown;
  dims: readonly number[];
}
export interface SkinSessionLike {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensorLike>>;
}
export type TensorFactory = (data: Float32Array, dims: number[]) => unknown;

/**
 * Runs the model on an already preprocessed input (CHW float32) and turns the outputs into a result. Pure apart from
 * the session call: no network, no storage. The heatmap is computed only when the shown label is scabies.
 */
export async function screenSkin(input: Float32Array, session: SkinSessionLike, meta: SkinMeta, makeTensor: TensorFactory): Promise<SkinOutcome> {
  const [h, w] = meta.inputSize;
  const out = await session.run({ [meta.inputName]: makeTensor(input, [1, 3, h, w]) });
  const logits = out[meta.outputs.logits];
  const features = out[meta.outputs.features];
  if (!logits || !features) return { kind: 'model_not_loaded', reason: 'model outputs missing' };
  const probs = softmaxWithTemperature(logits.data as Float32Array, meta.temperature);
  const d = decideSkin(probs, meta);
  if (d.kind === 'not_sure') return { kind: 'not_sure', confidence: d.confidence, probs };
  if (d.label !== 'scabies') return { kind: 'label', label: d.label, confidence: d.confidence, probs, cam: null, camSize: null };
  const shape = meta.cam.featureShape;
  const cam = computeCam(features.data as Float32Array, shape, meta.cam.weights[d.index]!, meta.cam.bias[d.index]!);
  return { kind: 'label', label: d.label, confidence: d.confidence, probs, cam, camSize: [shape[1], shape[2]] };
}

/** Browser: preprocess the photo exactly as skin.json says and screen it. Never throws. */
export async function screenSkinPhoto(image: CanvasImageSource & { width: number; height: number }, session: unknown, rawMeta: unknown): Promise<SkinOutcome> {
  const meta = parseSkinMeta(rawMeta);
  if (!meta) return { kind: 'model_not_loaded', reason: 'skin.json is missing fields (temperature, cam, …)' };
  try {
    const { preprocessStretch } = await import('./preprocess');
    const input = preprocessStretch(image, meta.inputSize[0], meta.mean, meta.std);
    const ort = await import('onnxruntime-web/wasm');
    return await screenSkin(input, session as SkinSessionLike, meta, (data, dims) => new ort.Tensor('float32', data, dims));
  } catch (err) {
    return { kind: 'model_not_loaded', reason: err instanceof Error ? err.message : String(err) };
  }
}
