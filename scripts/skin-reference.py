"""
Regenerates tests/fixtures/skin/reference.json by running the REAL public/models/skin.onnx with Python onnxruntime
(never from browser output), so the e2e test can check that the in-browser model gives the same numbers.

Preprocessing follows public/models/skin.json exactly: resize (stretch) to 224x224, RGB, scale 0-1,
(x - mean) / std, NCHW float32. Probabilities: softmax(logits / temperature). CAM for the top class:
relu(sum_k w[c][k] * F[k] + b[c]), divided by its max (0 if all zero). The fixtures are synthetic drawings,
never patient photos.

--make-near-threshold draws tests/fixtures/skin/synthetic-near-threshold.png: the first image (fixed seed)
whose top probability lies in [0.60, min_confidence), i.e. one that a 0.6 threshold would label but the shipped
threshold must answer "Not sure".

Usage (needs numpy, pillow, onnxruntime):
  python scripts/skin-reference.py [--make-near-threshold]
"""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
MODEL = ROOT / "public/models/skin.onnx"
META = json.loads((ROOT / "public/models/skin.json").read_text())
FIX = ROOT / "tests/fixtures/skin"
FILES = ["synthetic-scabies.png", "synthetic-not-sure.png", "synthetic-near-threshold.png"]

session = ort.InferenceSession(str(MODEL))
mean = np.array(META["mean"], dtype=np.float32)
std = np.array(META["std"], dtype=np.float32)
W = np.array(META["cam"]["weights"], dtype=np.float32)
B = np.array(META["cam"]["bias"], dtype=np.float32)


def run(im: Image.Image):
    a = np.asarray(im.convert("RGB").resize((224, 224), Image.BILINEAR), dtype=np.float32) / 255.0
    x = ((a - mean) / std).transpose(2, 0, 1)[None].astype(np.float32)
    logits, feats = session.run([META["outputs"]["logits"], META["outputs"]["features"]], {META["inputName"]: x})
    z = logits[0].astype(np.float64) / META["temperature"]
    p = np.exp(z - z.max())
    p /= p.sum()
    return logits[0], p, feats[0]


def cam_for(feats, c):
    k, h, w = feats.shape
    cam = np.maximum((W[c][:, None] * feats.reshape(k, h * w)).sum(0) + B[c], 0)
    m = cam.max()
    return (cam / m if m > 0 else cam).reshape(h, w)


def make_near_threshold():
    lo, hi = 0.60, META["min_confidence"]
    rng = np.random.default_rng(2026)
    for i in range(5000):
        tone = rng.uniform([150, 95, 70], [235, 190, 160])
        im = Image.new("RGB", (224, 224), tuple(int(v) for v in tone))
        d = ImageDraw.Draw(im)
        kind = i % 4
        if kind >= 1:
            for _ in range(int(rng.integers(5, 80))):
                x, y, r = int(rng.integers(0, 224)), int(rng.integers(0, 224)), int(rng.integers(1, 6 + 4 * kind))
                d.ellipse([x - r, y - r, x + r, y + r], fill=tuple(int(v) for v in rng.uniform([120, 20, 20], [230, 110, 100])))
        if kind == 3:
            for _ in range(int(rng.integers(2, 10))):
                pts = [tuple(int(v) for v in rng.integers(0, 224, 2)) for _ in range(4)]
                d.line(pts, fill=(130, 60, 50), width=int(rng.integers(1, 4)))
        im = im.filter(ImageFilter.GaussianBlur(float(rng.uniform(0, 1.5))))
        _, p, _ = run(im)
        # Keep a margin from both edges so tiny browser/runtime differences cannot flip the decision.
        if lo + 0.01 <= p.max() <= hi - 0.01:
            im.save(FIX / "synthetic-near-threshold.png")
            print(f"near-threshold image: candidate {i}, top {p.max():.4f}")
            return
    sys.exit("no near-threshold candidate found")


def main():
    if "--make-near-threshold" in sys.argv:
        make_near_threshold()
    out = {
        "note": "Reference outputs of public/models/skin.onnx from Python onnxruntime (scripts/skin-reference.py) for "
        "synthetic 224x224 images (drawn shapes, not patient photos). Used by tests/e2e/skin.spec.ts.",
        "model": {
            "sha256": hashlib.sha256(MODEL.read_bytes()).hexdigest(),
            "version": META["version"],
            "min_confidence": META["min_confidence"],
            "temperature": META["temperature"],
        },
        "images": {},
    }
    for f in FILES:
        logits, p, feats = run(Image.open(FIX / f))
        c = int(p.argmax())
        top = META["classes"][c]
        out["images"][f] = {
            "logits": [round(float(v), 5) for v in logits],
            "probs": [round(float(v), 5) for v in p],
            "top": top,
            "topProb": round(float(p[c]), 5),
            "decision": top if p[c] >= META["min_confidence"] else "not_sure",
            "cam": [[round(float(v), 4) for v in row] for row in cam_for(feats, c)],
        }
    (FIX / "reference.json").write_text(json.dumps(out, indent=1) + "\n")
    for f, r in out["images"].items():
        print(f, r["probs"], r["decision"])


if __name__ == "__main__":
    main()
