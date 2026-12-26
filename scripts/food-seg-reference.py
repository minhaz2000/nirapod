"""Reference detections of public/models/food_seg.onnx on the sample plates, for tests/e2e/plates.spec.ts.

Runs the model with onnxruntime (CPU) and decodes it with a NumPy port of lib/ai/yolo-seg.ts (letterbox pad 114,
candidate score 0.25, class-wise NMS 0.7, mask threshold 0.5 inside the box, area as a share of the original photo).
Usage: python3 scripts/food-seg-reference.py  → writes tests/fixtures/food-seg-plates-v2.json
"""
import json
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent.parent
META = json.loads((ROOT / 'public/models/food_seg.json').read_text())
CLASSES = META['classes']
SIZE = META['inputSize'][0]
NC = len(CLASSES)


def letterbox(img):
    h, w = img.shape[:2]
    scale = min(SIZE / w, SIZE / h)
    nw, nh = round(w * scale), round(h * scale)
    px, py = (SIZE - nw) // 2, (SIZE - nh) // 2
    out = np.full((SIZE, SIZE, 3), 114, np.uint8)
    out[py:py + nh, px:px + nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    return out, scale, px, py


def iou(a, b):
    w = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    h = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = w * h
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0


def detect(path, sess):
    bgr = cv2.imread(str(path))
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    H, W = rgb.shape[:2]
    lb, scale, px, py = letterbox(rgb)
    x = (lb.astype(np.float32) / 255).transpose(2, 0, 1)[None]
    out0, out1 = sess.run(None, {META.get('inputName', 'images'): x})
    out0, protos = out0[0], out1[0]                      # (52, 8400), (32, 160, 160)
    scores = out0[4:4 + NC]
    best, score = scores.argmax(0), scores.max(0)
    cands = []
    for a in np.where(score >= 0.25)[0]:
        cx, cy, w, h = out0[:4, a]
        cands.append(dict(box=[cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], c=int(best[a]), s=float(score[a]), k=out0[4 + NC:, a]))
    cands.sort(key=lambda d: -d['s'])
    kept = []
    for d in cands:
        if any(k['c'] == d['c'] and iou(k['box'], d['box']) > 0.7 for k in kept):
            continue
        kept.append(d)
    mh, mw = protos.shape[1:]
    ys = ((np.arange(H) + 0.5) * scale + py)
    xs = ((np.arange(W) + 0.5) * scale + px)
    dets = []
    for d in kept:
        b = d['box']
        g = np.zeros((mh, mw), np.float32)
        x1, y1 = max(0, int(np.floor(b[0] * mw / SIZE))), max(0, int(np.floor(b[1] * mh / SIZE)))
        x2, y2 = min(mw, int(np.ceil(b[2] * mw / SIZE))), min(mh, int(np.ceil(b[3] * mh / SIZE)))
        g[y1:y2, x1:x2] = 1 / (1 + np.exp(-np.tensordot(d['k'], protos[:, y1:y2, x1:x2], 1)))
        my, mx = ys * mh / SIZE - 0.5, xs * mw / SIZE - 0.5
        y0 = np.clip(np.floor(my), 0, mh - 1).astype(int); y1b = np.minimum(mh - 1, y0 + 1); fy = np.clip(my - y0, 0, 1)
        x0 = np.clip(np.floor(mx), 0, mw - 1).astype(int); x1b = np.minimum(mw - 1, x0 + 1); fx = np.clip(mx - x0, 0, 1)
        v = (g[y0][:, x0] * np.outer(1 - fy, 1 - fx) + g[y0][:, x1b] * np.outer(1 - fy, fx)
             + g[y1b][:, x0] * np.outer(fy, 1 - fx) + g[y1b][:, x1b] * np.outer(fy, fx))
        inside = np.outer((ys >= b[1]) & (ys <= b[3]), (xs >= b[0]) & (xs <= b[2]))
        area = int(((v > 0.5) & inside).sum())
        if area == 0:
            continue
        f = lambda val, pad, mx_: float(min(mx_, max(0, (val - pad) / scale)))
        dets.append(dict(label=CLASSES[d['c']], score=round(d['s'], 3), area=round(area / (W * H), 4),
                         box=[round(f(b[0], px, W)), round(f(b[1], py, H)), round(f(b[2], px, W)), round(f(b[3], py, H))]))
    return dets


if __name__ == '__main__':
    sess = ort.InferenceSession(str(ROOT / 'public/models/food_seg.onnx'), providers=['CPUExecutionProvider'])
    plates = {p: {'reference': detect(ROOT / 'public/samples' / p, sess)} for p in ('plate-1.jpg', 'plate-2.jpg')}
    out = {'model': f"food_seg.onnx v{META['version']}", 'generator': 'scripts/food-seg-reference.py (onnxruntime CPU)', 'plates': plates}
    (ROOT / 'tests/fixtures/food-seg-plates-v2.json').write_text(json.dumps(out, indent=1) + '\n')
    for p, v in plates.items():
        print(p, [(d['label'], d['score']) for d in v['reference']])
