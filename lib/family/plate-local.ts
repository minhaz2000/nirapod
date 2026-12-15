'use client';
/** Browser side of plate sharing: the optional photo is redrawn at most 640 px and re-encoded as a small JPEG. */
import { PLATE_PHOTO_MAX_PX } from '@/config/family';
import { fitWithin, isPlatePhoto } from './plate';

/**
 * Downscales the plate photo (longest side ≤ 640 px) to a JPEG data URL, lowering quality until it fits the size
 * limit. Re-drawing also drops all photo metadata (EXIF, location). Returns null if it cannot be made small enough.
 */
export function platePhotoFrom(source: CanvasImageSource & { width: number; height: number }): string | null {
  const { w, h } = fitWithin(source.width, source.height, PLATE_PHOTO_MAX_PX);
  if (!w || !h) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);
  for (const q of [0.8, 0.65, 0.5, 0.35]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (isPlatePhoto(url)) return url;
  }
  return null;
}
