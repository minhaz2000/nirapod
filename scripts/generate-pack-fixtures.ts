/**
 * Renders photo-like medicine-pack test images (tests/fixtures/packs/*.jpg) for the on-device OCR tests:
 * a phone photo (perspective, uneven light, noise, JPEG), a small internet thumbnail, a dim rotated photo with the
 * two-line "MFG. DATE  EXP. DATE" layout, and a blurred photo. The packs are drawn here (no real artwork is copied);
 * brand, generic, strength and maker match the medicine database.
 * Run: npx tsx scripts/generate-pack-fixtures.ts
 */
import { chromium } from '@playwright/test';
import sharp from 'sharp';

interface Fixture {
  file: string;
  html: string;
  /** Final width in px (the photo is resized down to this). */
  width: number;
  blur?: number;
  quality: number;
  rotate?: number;
}

const BOX = (inner: string, style = '') =>
  `<div style="background:#fbfbf6;border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.45);overflow:hidden;${style}">${inner}</div>`;

const napa = BOX(
  `<div style="height:34px;background:#1565c0"></div>
   <div style="padding:34px 50px 40px">
     <div style="display:flex;align-items:flex-end;gap:28px">
       <div style="font-size:150px;font-weight:900;color:#c62828;line-height:.95;letter-spacing:1px">Napa</div>
       <div style="font-size:56px;font-weight:700;color:#c62828;font-family:'Noto Sans Bengali',sans-serif;padding-bottom:14px">নাপা</div>
     </div>
     <div style="font-size:46px;font-weight:700;margin-top:18px">Paracetamol BP 500 mg</div>
     <div style="font-size:40px;font-weight:600;color:#1565c0">Tablet</div>
     <div style="font-size:30px;margin-top:22px;color:#333">10 x 10 Tablets</div>
     <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:26px">
       <div style="font-size:34px;font-weight:700;color:#1565c0">Beximco Pharmaceuticals Ltd.</div>
     </div>
     <div style="margin-top:24px;font:600 32px 'Courier New',monospace;color:#222;line-height:1.35">
       Batch No. : 5124<br>MFG : 05/2025<br>EXP : 04/2028<br>MRP Tk. 12.00 per strip
     </div>
   </div>`,
  'width:980px',
);

const seclo = BOX(
  `<div style="display:flex">
     <div style="width:38px;background:#6a1b9a"></div>
     <div style="padding:26px 40px">
       <div style="font-size:120px;font-weight:900;color:#6a1b9a;line-height:1">Seclo<span style="font-size:70px"> 20</span></div>
       <div style="font-size:42px;font-weight:700;margin-top:12px">Omeprazole 20 mg Capsule</div>
       <div style="font-size:30px;color:#444;margin-top:8px">Delayed release capsule</div>
       <div style="font-size:36px;font-weight:800;margin-top:22px;color:#00695c">SQUARE Pharmaceuticals Ltd.</div>
       <div style="font:700 34px Arial,sans-serif;margin-top:16px">Mfg: MAY 2025 &nbsp; Exp: APR 2028</div>
     </div>
   </div>`,
  'width:1000px',
);

const comet = BOX(
  `<div style="height:30px;background:#2e7d32"></div>
   <div style="padding:30px 46px 36px">
     <div style="font-size:130px;font-weight:900;color:#2e7d32;line-height:1">Comet<span style="font-size:72px"> 500</span></div>
     <div style="font-size:42px;font-weight:700;margin-top:14px">Metformin Hydrochloride BP 500 mg</div>
     <div style="font-size:40px;font-weight:600;color:#2e7d32">Tablet</div>
     <div style="font-size:34px;font-weight:800;margin-top:20px;color:#00695c">Square Pharmaceuticals Ltd.</div>
     <table style="margin-top:22px;font:700 32px Arial,sans-serif;border-collapse:collapse">
       <tr><td style="padding-right:48px">Batch No.</td><td style="padding-right:48px">MFG. DATE</td><td>EXP. DATE</td></tr>
       <tr><td style="padding-right:48px">C2506</td><td style="padding-right:48px">06/2025</td><td>05/2027</td></tr>
     </table>
   </div>`,
  'width:1000px',
);

const scene = (box: string, transform: string, light: string, bg: string) => `
  <html><head><style>body{margin:0}</style></head><body>
  <div style="width:1600px;height:1200px;position:relative;overflow:hidden;background:${bg};display:grid;place-items:center;perspective:1800px">
    <div style="transform:${transform};transform-style:preserve-3d">${box}</div>
    <div style="position:absolute;inset:0;background:${light};pointer-events:none"></div>
  </div></body></html>`;

const WOOD = 'repeating-linear-gradient(87deg,#7b5a3c 0 18px,#6f5034 18px 31px,#866343 31px 52px)';
const CLOTH = 'radial-gradient(circle at 30% 30%,#c9c3b8,#8f897f)';

const FIXTURES: Fixture[] = [
  {
    file: 'napa-phone.jpg',
    html: scene(napa, 'rotateX(14deg) rotateY(-12deg) rotateZ(-4deg)', 'linear-gradient(120deg,rgba(255,250,230,.18),rgba(0,0,0,.28))', WOOD),
    width: 1600,
    blur: 0.7,
    quality: 72,
  },
  {
    file: 'seclo-web.jpg',
    html: scene(seclo, 'rotateZ(2deg) scale(1.3)', 'none', '#ffffff'),
    width: 400,
    quality: 60,
  },
  {
    file: 'metformin-phone.jpg',
    html: scene(comet, 'rotateY(10deg) rotateZ(7deg)', 'linear-gradient(200deg,rgba(0,0,0,.05),rgba(0,0,0,.38))', CLOTH),
    width: 1280,
    blur: 0.6,
    quality: 70,
  },
  {
    file: 'napa-blurry.jpg',
    html: scene(napa, 'rotateZ(-6deg) scale(.8)', 'linear-gradient(120deg,rgba(0,0,0,.05),rgba(0,0,0,.3))', WOOD),
    width: 1200,
    blur: 9,
    quality: 70,
  },
];

/** Adds sensor-like noise so the images are not perfectly clean renders. */
async function addNoise(img: Buffer, amount: number): Promise<Buffer> {
  const { data, info } = await sharp(img).raw().toBuffer({ resolveWithObject: true });
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, data[i]! + rand() * amount));
  return sharp(data, { raw: info }).png().toBuffer();
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 1 });
  for (const f of FIXTURES) {
    await page.setContent(f.html);
    await page.evaluate(() => document.fonts.ready);
    let img = await page.screenshot({ type: 'png' });
    img = await addNoise(img, 18);
    let s = sharp(img).resize({ width: f.width });
    if (f.blur) s = s.blur(f.blur);
    await s.jpeg({ quality: f.quality, mozjpeg: true }).toFile(`tests/fixtures/packs/${f.file}`);
  }
  await browser.close();
  console.log(`wrote ${FIXTURES.map((f) => f.file).join(', ')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
