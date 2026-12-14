# notebooks/

Kaggle training notebooks (`.ipynb`) that export the ONNX models in `public/models/`. See `KAGGLE.md` for the
step-by-step Kaggle workflow.

## Data sources

**Check every licence on the dataset page before committing any of its files.** Never commit data whose licence
does not allow redistribution. Licence column: fill in after checking.

| Use | Dataset | Link | Licence |
|---|---|---|---|
| **Food images (in use: `food_seg.ipynb`)** | PUST Cafeteria Food Image Dataset, v2 (YOLO-seg ready) | https://data.mendeley.com/datasets/fn6yhzjz83/2 · DOI [10.17632/fn6yhzjz83.2](https://doi.org/10.17632/fn6yhzjz83.2) | **TODO: read the licence on the Mendeley page** (not reachable from the build environment) |
| Food images | FoodBD (67 classes, polygons) | https://doi.org/10.17632/xh3ghf3jbg.2 | TODO: verify |
| Food nutrition | FoodNetBD (in repo: `data/raw/nutrition/FoodNetBD.csv`; used by the Diabetes Companion via `config/food-class-map.csv`) | https://data.mendeley.com/datasets/23f7yxnvy7/1 | CC BY 4.0 — attribution required |
| **Skin (in use: `skin_scabies.ipynb`)** | SkinDiseaseBD | https://data.mendeley.com/datasets/9ggd3shdr7 | **UNVERIFIED** — Mendeley not reachable from the build environment; read the Licence field before publishing |
| **Skin (in use: `skin_scabies.ipynb`)** | Benchmark Image Dataset for Scabies Detection | https://data.mendeley.com/datasets/6scrcbtzbx/1 · https://data.mendeley.com/datasets/mg6sb9b8x4/1 | **UNVERIFIED** — the page says use for academic and research purposes under a stated licence; read it before publishing |
| **Skin (in use: `skin_scabies.ipynb`)** | SkinDisNet | https://data.mendeley.com/datasets/yj3md44hxg/2 | **UNVERIFIED** — read the Licence field before publishing |
| **Medicines (in use)** | medicinedb — Bangladesh medicine database (SQLite/CSV/JSON) | https://github.com/WSAyan/medicinedb (pinned commit `a3863e9`) | **MIT**, © 2021 Wahid Sadique Ayan |
| Medicines (alternative, not used) | Assorted Medicine Dataset of Bangladesh | https://github.com/ahmedshahriar/bd-medicine-scraper | TODO: verify |
| Handwriting (optional) | Doctor's Handwritten Prescription BD (Kaggle: mamun1113) | Kaggle | TODO: verify |

Notes: use only the **Original** folder of the scabies benchmark (augmented copies leak between train and test);
split SkinDisNet by patient.

## Medicine reference data (medicinedb)

- **Source:** https://github.com/WSAyan/medicinedb, commit `a3863e9a1864ef7eb65a7a2b9d392ded171c62c0` (last commit 2021-09-29).
- **Licence:** MIT, Copyright (c) 2021 Wahid Sadique Ayan. The repository's licence covers the database files.
  The repo does not say where the underlying medicine information was originally collected from.
- **Age:** the repo README (2021) says the data was then "almost 4 years old". Prices are therefore approximate and
  likely lower than today's; the app says so wherever a price is shown.
- **Files used:** `csv/brands.csv`, `csv/companies.csv`, `csv/therapitics.csv`, `csv/therapitics_generics.csv`,
  and the `generic` table of `medicine.db`. `csv/generics.csv` is **not** used: its long free-text columns contain
  unquoted commas, so columns shift (e.g. Omeprazole's "indication" reads " prolonged use").
- **Where:** `data/raw/medicines/` (git-ignored). `npm run fetch:data` downloads the pinned files; `npm run build:data`
  fetches them if missing and writes `data/build/medicines.sqlite` (also git-ignored). The Vercel build runs
  `npm run build:data` first (see `vercel.json`).

## Food segmentation (`food_seg.ipynb`)

- **Dataset:** PUST Cafeteria Food Image Dataset, Mendeley Data, version 2 (published 2026-08-28),
  DOI [10.17632/fn6yhzjz83.2](https://doi.org/10.17632/fn6yhzjz83.2). 720 meal-platter photos taken 1 Aug – 5 Sep 2025
  at the Central Cafeteria of Pabna University of Science and Technology, on two phones (Realme GT Master Edition,
  OPPO A92). Annotations ship as YOLO_detect (boxes), YOLO_seg (polygons) and COCO JSON; the notebook uses YOLO_seg.
- **Licence:** not yet confirmed — Mendeley shows it under the dataset title. Record it here before committing any
  dataset files or publishing results. The images are **not** committed to this repository; Kaggle reads them from a
  private Kaggle dataset.
- **Dataset authors' caveat:** billing, portion, calorie or dietary assessment needs additional validated external
  information. Nirapod uses the model only to recognise foods and shows a green/amber/red signal, not grams.
- **Model:** Ultralytics YOLO11n-seg (AGPL-3.0 licensed code and weights; an Enterprise licence is needed to ship it
  in a closed-source product), fine-tuned for a fixed time budget on a Kaggle T4.
- **Result (v0.1.0, trained 2026-11-18):** mask mAP50 0.867, mask mAP50-95 0.764, box mAP50 0.884 on 108 test images;
  1,512 train / 108 val images; 16 classes; `min_confidence` 0.614 (max mean mask F1 on the test split).
- **Real-photo check (2026-11-18, two top-down home photos, `public/samples/plate-1.jpg` and `plate-2.jpg`):**
  the app's TypeScript pipeline matches Ultralytics on the same model (boxes identical, scores ±0.01, mask area ±2 %),
  but the model **missed rice on both plates** (plate 1: only a 0.26 "not sure"; plate 2: nothing), **labelled dal as
  "vegetable" (0.87)**, did not find a milk drink, and merged prawn curry and greens into a weak "chola". Uncorrected,
  plate 1 would read 30 g carbs / green instead of ~83 g / red after one-tap corrections. Likely cause: the PUST photos
  are cafeteria steel trays, these are styled home plates. Next training run: add home-style plates with rice and dal
  in bowls (and drinks), then re-check with `tests/unit/food-seg-real.test.ts` and `tests/e2e/plates.spec.ts`.
- **Outputs:** `food_seg.onnx` + `food_seg.json` → `public/models/`; `metrics.json`, `per_class_ap.csv`,
  `confusion_matrix*.png`, `sample_predictions.jpg` → keep as evidence for the submission.

## Skin screening (`skin_scabies.ipynb`)

Trains the on-device classifier for **Private Skin Screening** (healthy / scabies / other skin condition) and exports
`skin.onnx` + `skin.json` for `public/models/`. **A screening aid, never a diagnosis:** the app says "possible scabies"
or "Not sure — please see a doctor"; it never tells anyone that they have a disease.

### Datasets and licences

None of the dataset files are committed. Kaggle reads them from `/kaggle/input/...` (set `DATA_PATHS` in the first
cell). The licences could **not** be read from the build environment (data.mendeley.com is not reachable there), so
the notebook carries `UNVERIFIED` placeholders in `LICENCES`, copies them into `skin.json`, and prints a warning until
you fill them in.

| Source | Mendeley record (what the record says) | Licence |
|---|---|---|
| A Benchmark Image Dataset for Scabies Detection | 6scrcbtzbx v1 (published 2026-02-18; `Original` and `Augmented` folders, each with `Scabies` and `Healthy`, 224×224 JPG); a 2.0 record is mg6sb9b8x4 | **UNVERIFIED** |
| SkinDiseaseBD | 9ggd3shdr7 (contact dermatitis, vitiligo, eczema, scabies, tinea ringworm; Faridpur Medical College; 1,612 images "after augmentation"; v3 2026-04-13) | **UNVERIFIED** |
| SkinDisNet | yj3md44hxg v2 (2025-06-26; atopic dermatitis, contact dermatitis, eczema, scabies, seborrheic dermatitis, tinea corporis; smartphone photos at Rangpur MC and Shahid Syed Nazrul Islam MC; 1,710 preprocessed + 11,970 augmented images) | **UNVERIFIED** |

### Label mapping (confirm after you see the real folder names)

The notebook keeps the whole mapping in one table cell (`LABEL_MAP`). Every row is marked **CONFIRM** because the
real folder names have not been seen yet. If any image folder matches no row, or more than one class, the scan cell
stops and lists it, so nothing is dropped or relabelled silently.

| Source | Folder | → class | Why it needs confirming |
|---|---|---|---|
| scabies benchmark | `Original` | (container) | must be the folder with the non-augmented images |
| scabies benchmark | `Scabies` / `Healthy` | scabies / healthy | real folder names |
| scabies benchmark | `Augmented` | **excluded** | augmented copies of the originals would leak into the test split |
| SkinDiseaseBD | `Scabies` | scabies | real folder name |
| SkinDiseaseBD | `Contact Dermatitis`, `Eczema`, `Vitiligo`, `Tinea Ringworm` | other_skin | real folder names; the record says "after augmentation", so check whether augmented copies are mixed in (they are grouped by file name and by pHash, but separate folders should be excluded) |
| SkinDisNet | `Preprocessed` | (container) | must be the folder with the 1,710 originals |
| SkinDisNet | `Scabies` | scabies | real folder name |
| SkinDisNet | `Atopic Dermatitis`, `Contact Dermatitis`, `Eczema`, `Seborrheic Dermatitis`, `Tinea Corporis` | other_skin | real folder names |
| SkinDisNet | `Augmented` | **excluded** | augmented copies (leakage) |
| SkinDisNet | `GROUP_METADATA` | patient id | set the metadata CSV, file column and patient column, so all photos of one patient stay in one split |

### What the notebook does

1. Scans the three sources with the label table and prints class counts per source.
2. Removes exact duplicates (SHA-1) and near duplicates (64-bit DCT pHash, Hamming ≤ 4) **across all sources before
   splitting**. Clusters with conflicting labels are dropped and listed. `near_duplicates.png` shows pairs for checking.
3. Splits 70 / 15 / 15 by group (patient id where given, else file-name stem with augmentation suffixes removed, merged
   across duplicate clusters), stratified by class. It then asserts that no group, exact duplicate or near duplicate
   crosses train / val / test.
4. Fine-tunes MobileNetV3-Small (ImageNet weights; EfficientNet-B0 optional) at 224 × 224 with ImageNet mean/std, a
   **linear head on the pooled last feature map**, class-weighted cross-entropy, and phone-photo augmentation
   (lighting, gamma, blur, rotation, JPEG re-compression, a mild skin-tone shift). It saves a checkpoint after every
   epoch and resumes from `checkpoints/last.pt`; a time budget (150 min) keeps the run under 3 hours on a T4.
5. On **validation**: fits a temperature (temperature scaling) and chooses `min_confidence` as the smallest threshold at
   which a shown "possible scabies" is ≥ 85 % precise (at least 20 shown). If none reaches it, it uses 0.99 and warns
   not to ship.
6. Exports `skin.onnx` (fp32, opset 17) with two outputs, `logits` and `features`. onnxruntime must match PyTorch on 20
   images (max abs diff printed). The int8 static (QDQ) model is kept only if it loses < 1 accuracy point on
   validation; both sizes are printed.
7. On **test, once**: per-class precision / recall / F1, confusion matrix, macro-F1, AUROC (scabies vs rest), ECE and
   a reliability plot, plus the precision / recall / "not sure" rate at `min_confidence`.
8. Grad-CAM next to the on-device CAM for 6 test images (failures first) → `cam_preview.png`.
9. Writes `skin.json` and prints a summary table for this README.

### `skin.json`: required fields and **extra fields** (for updating `lib/ai/skin.ts`)

Required (as in `public/models/README.md`): `name`, `version`, `classes` (`["healthy", "scabies", "other_skin"]`,
3 classes instead of the README example's 2), `inputSize` `[224, 224]`, `mean`, `std`, `min_confidence`.

Extra fields the app should use:

| Field | Meaning |
|---|---|
| `temperature` | divide the logits by this before softmax; `min_confidence` is defined on these calibrated probabilities |
| `inputName` | ONNX input name (`input`), shape `[N, 3, 224, 224]` float32 |
| `outputs` | `{"logits": "logits", "features": "features"}`: logits `[N, 3]` (before temperature), features `[N, C, 7, 7]` |
| `preprocess` | `resize: "stretch"` (whole photo resized to 224 × 224, no crop), RGB, scale 0–1, then `(x − mean) / std`, NCHW |
| `cam` | `featureOutput`, `featureShape` `[C, 7, 7]`, `weights` `[3][C]`, `bias` `[3]`, `formula`: `cam_c = relu(Σ_k weights[c][k]·features[k] + bias[c])`, normalised 0–1 and upsampled onto the photo |
| `arch`, `opset` | model architecture and ONNX opset (17; 18 only if `ALLOW_OPSET_18_FALLBACK` was needed) |
| `variants` | `fp32` / `int8` file name, bytes and SHA-256; `recommended` says which one to ship as `public/models/skin.onnx` |
| `min_confidence_reason` | why that threshold (validation precision, number shown, recall, coverage) |
| `metrics` | test macro-F1, AUROC, ECE, scabies precision at `min_confidence`, "not sure" rate, split sizes |
| `datasets` | source, path and **licence** of each dataset |
| `intendedUse`, `trainedAt`, `smokeTest`, `environment` | wording rule, date, whether it was a smoke run (must be `false` to ship), library versions |

### Local check (no GPU, no Kaggle)

Setting `NIRAPOD_SMOKE_TEST=1` (or `SMOKE_TEST = True`) builds three tiny synthetic datasets in the same folder layouts,
including deliberate near-duplicate copies and a patient-id CSV. It then runs every cell on CPU for 1 epoch: scan,
de-duplication, split proof, training with checkpoints, temperature, threshold, ONNX export, onnxruntime comparison,
int8, test report, CAM preview and `skin.json`. Without ImageNet weights the smoke model's heatmaps are flat, and the
cell says so. The committed notebook has `SMOKE_TEST = False`.

### Results

Not trained yet. Paste the summary table printed by the last cell here after the Kaggle run.
