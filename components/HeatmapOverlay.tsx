'use client';

import { useEffect, useRef } from 'react';

/** Cool → warm colour for a CAM value in 0–1 (blue, cyan, yellow, red). */
export function heatColour(v: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, v));
  const stops: Array<[number, [number, number, number]]> = [
    [0, [0, 0, 255]],
    [0.35, [0, 220, 255]],
    [0.65, [255, 230, 0]],
    [1, [230, 20, 20]],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [p1, c1] = stops[i]!;
    const [p0, c0] = stops[i - 1]!;
    if (x <= p1) {
      const f = (x - p0) / (p1 - p0);
      return [0, 1, 2].map((k) => Math.round(c0[k]! + (c1[k]! - c0[k]!) * f)) as [number, number, number];
    }
  }
  return stops.at(-1)![1];
}

interface Props {
  /** The photo (stays in memory on this phone). */
  image: ImageBitmap;
  /** CAM values 0–1, row-major [h, w]; null draws only the photo. */
  cam: Float32Array | null;
  camSize: [number, number] | null;
  show: boolean;
  alt: string;
}

/**
 * Draws the skin photo, and on top of it the on-device heatmap (class-activation map) upsampled smoothly to the photo.
 * Everything happens in a canvas on the phone; nothing is uploaded or stored.
 */
export default function HeatmapOverlay({ image, cam, camSize, show, alt }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const maxSide = 720;
    const k = Math.min(1, maxSide / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * k));
    canvas.height = Math.max(1, Math.round(image.height * k));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (!show || !cam || !camSize) return;
    const [h, w] = camSize;
    const small = document.createElement('canvas');
    small.width = w;
    small.height = h;
    const sctx = small.getContext('2d')!;
    const px = sctx.createImageData(w, h);
    for (let i = 0; i < h * w; i++) {
      const v = cam[i] ?? 0;
      const [r, g, b] = heatColour(v);
      px.data.set([r, g, b, Math.round(255 * (0.15 + 0.45 * v))], i * 4);
    }
    sctx.putImageData(px, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
  }, [image, cam, camSize, show]);
  return <canvas ref={ref} role="img" aria-label={alt} data-testid="skin-photo" data-heatmap={show && cam ? 'on' : 'off'} className="h-auto w-full rounded-xl" />;
}
