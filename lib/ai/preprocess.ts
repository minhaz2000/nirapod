/**
 * Image preprocessing for the on-device classifiers: stretch-resize the whole photo to the model's input size (no
 * crop), RGB, scale to 0–1, normalise with the model's mean / std, HWC → CHW float32 (NCHW with N = 1).
 * The pure part (rgbaToChw) is shared with the food model and unit-tested; the canvas part only resizes.
 */
import { rgbaToChw } from './yolo-seg';

export { rgbaToChw };

/** Draws the photo stretched to size × size and returns its RGBA pixels (browser only). */
export function stretchToRgba(image: CanvasImageSource & { width: number; height: number }, size: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size).data;
}

/** Full preprocessing as described in the model's metadata: stretch → 0–1 → (x − mean) / std → CHW float32. */
export function preprocessStretch(
  image: CanvasImageSource & { width: number; height: number },
  size: number,
  mean: readonly number[],
  std: readonly number[],
): Float32Array {
  return rgbaToChw(stretchToRgba(image, size), size, [...mean], [...std]);
}
