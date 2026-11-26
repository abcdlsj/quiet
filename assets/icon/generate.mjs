/**
 * Builds the quiet app icon SVGs and renders all desktop Tauri platform icon assets.
 *
 * Shared family language with kip, hark, and zoet:
 *   - macOS body: 824x824 superellipse (n=5) on a 1024 canvas, 100 px safe margin
 *   - one monochrome glyph on obsidian #141416, nothing else on the plate
 *   - golden-ratio (phi) proportions, -8 deg counter-clockwise cant, top-left lighting
 *   - machined warm-silver metal variant for > 32 px, flat #FAF9F6 at 32 px, solid at 16 px
 *
 * Glyph: a single paper page with a folded top-right corner — the one atomic
 * object in quiet — composed of two machined slabs (sheet body + upturned fold)
 * separated by a crisp crease. At 16 px it simplifies to an upright solid
 * corner-notched sheet so the silhouette stays crisp on the pixel grid.
 *
 * Usage:
 *   node assets/icon/generate.mjs             # generate SVGs + render all platform icons
 *   node assets/icon/generate.mjs --svg-only  # regenerate source SVGs only
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ---- Tunables -------------------------------------------------------------
const C = 512; // canvas center
const PLATE_A = 412; // superellipse half-size => 100 px safe margin
const PLATE_N = 5;
const PLATE_FILL = "#141416";
const PAPER = "#FAF9F6";
const PHI = (1 + Math.sqrt(5)) / 2;

const PAGE_H = 496; // page height on the 1024 canvas
const PAGE_W = 368; // editorial portrait page width (~3:4, breathing room inside plate)
const FOLD_SIZE = Math.round(PAGE_H / (PHI * PHI) - 31); // 158 px turned corner leg
const GAP_LARGE = 42; // crisp obsidian fold crease for > 32 px metal icon
const GAP_FLAT = 52; // wider crease for 24/32 px flat icon so the gap stays legible
const TILT_DEG = -8; // counter-clockwise cant, matching hark and zoet
const OPTICAL_X = 6; // slight up-right shift to balance missing top-right mass
const OPTICAL_Y = -4;

const FILLET_OUTER = 24; // uniform circular corner fillet radius on outer page corners
const FILLET_FLAP = 20; // circular corner fillet radius on the folded corner triangle
const FILLET_INNER = 16; // circular fillet radius on the sheet's inner L-pocket corner

// 16 px solid variant: upright, slightly bolder scale and deeper chamfer for pixel clarity
const SMALL_W = Math.round(PAGE_W * 1.06);
const SMALL_H = Math.round(PAGE_H * 1.04);
const SMALL_CHAMFER = 196;
const SMALL_FILLET = 20;
// ---------------------------------------------------------------------------

const iconDir = dirname(fileURLToPath(import.meta.url));
const distDir = join(iconDir, "dist");
const svgOnly = process.argv.includes("--svg-only");

const fmt = (n) => n.toFixed(2);
const pt = ([x, y]) => `${fmt(x)} ${fmt(y)}`;

/** macOS body: 824x824 superellipse (n=5) centered on the canvas, 100 px safe margin. */
function squircle(steps = 720, digits = 2) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const x = C + PLATE_A * Math.sign(ct) * Math.abs(ct) ** (2 / PLATE_N);
    const y = C + PLATE_A * Math.sign(st) * Math.abs(st) ** (2 / PLATE_N);
    pts.push(`${x.toFixed(digits)} ${y.toFixed(digits)}`);
  }
  return `M${pts.join("L")}Z`;
}

/** Rotates polygon vertices clockwise in SVG Y-down coordinates around (cx, cy). */
function rotatePoints(pts, deg, cx = C, cy = C) {
  const rad = (deg * Math.PI) / 180;
  const cs = Math.cos(rad);
  const sn = Math.sin(rad);
  return pts.map(([x, y]) => [
    cx + (x - cx) * cs - (y - cy) * sn,
    cy + (x - cx) * sn + (y - cy) * cs,
  ]);
}

/**
 * Rounds every corner (convex or concave) of a clockwise polygon with true
 * circular SVG elliptical arcs, clamping safely on short edges.
 */
function filletedPolygon(pts, outerRadius, innerRadius = outerRadius) {
  const n = pts.length;
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const unit = (from, to) => {
    const d = dist(from, to);
    return [(to[0] - from[0]) / d, (to[1] - from[1]) / d, d];
  };

  const corners = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i + n - 1) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const [u1x, u1y, d1] = unit(curr, prev);
    const [u2x, u2y, d2] = unit(curr, next);
    const cosTheta = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y));
    const halfTheta = Math.acos(cosTheta) / 2;
    const tanHalf = Math.tan(halfTheta);
    // In SVG Y-down coordinates for a clockwise polygon, cross < 0 is convex and cross > 0 is concave.
    const cross = u1x * u2y - u1y * u2x;
    const targetR = cross > 0 ? innerRadius : outerRadius;
    const maxTangent = Math.min(d1, d2) * 0.44;
    const tangent = Math.min(targetR / tanHalf, maxTangent);
    const actualR = tangent * tanHalf;
    const sweep = cross < 0 ? 1 : 0;
    corners.push({
      p1: [curr[0] + u1x * tangent, curr[1] + u1y * tangent],
      p2: [curr[0] + u2x * tangent, curr[1] + u2y * tangent],
      r: actualR,
      sweep,
    });
  }

  let d = `M${pt(corners[0].p1)}`;
  for (let i = 0; i < n; i++) {
    const c = corners[i];
    const next = corners[(i + 1) % n];
    d += `A${fmt(c.r)} ${fmt(c.r)} 0 0 ${c.sweep} ${pt(c.p2)}L${pt(next.p1)}`;
  }
  return `${d}Z`;
}

function buildFoldedPage(gap, innerRadius) {
  const cx = C + OPTICAL_X;
  const cy = C + OPTICAL_Y;
  const x0 = cx - PAGE_W / 2;
  const x1 = cx + PAGE_W / 2;
  const y0 = cy - PAGE_H / 2;
  const y1 = cy + PAGE_H / 2;

  const sheetPts = rotatePoints(
    [
      [x0, y0],
      [x1 - FOLD_SIZE - gap, y0],
      [x1 - FOLD_SIZE - gap, y0 + FOLD_SIZE + gap],
      [x1, y0 + FOLD_SIZE + gap],
      [x1, y1],
      [x0, y1],
    ],
    TILT_DEG,
    cx,
    cy,
  );

  const flapPts = rotatePoints(
    [
      [x1 - FOLD_SIZE, y0],
      [x1, y0 + FOLD_SIZE],
      [x1 - FOLD_SIZE, y0 + FOLD_SIZE],
    ],
    TILT_DEG,
    cx,
    cy,
  );

  return {
    sheet: filletedPolygon(sheetPts, FILLET_OUTER, innerRadius),
    flap: filletedPolygon(flapPts, FILLET_FLAP),
  };
}

function buildSmallPage() {
  const x0 = C - SMALL_W / 2;
  const x1 = C + SMALL_W / 2;
  const y0 = C - SMALL_H / 2;
  const y1 = C + SMALL_H / 2;
  const pts = [
    [x0, y0],
    [x1 - SMALL_CHAMFER, y0],
    [x1, y0 + SMALL_CHAMFER],
    [x1, y1],
    [x0, y1],
  ];
  return filletedPolygon(pts, SMALL_FILLET);
}

const SQ = squircle(720, 2);
const wrapSvg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <!-- Generated by assets/icon/generate.mjs; edit the script, not this file. -->
  <path d="${SQ}" fill="${PLATE_FILL}"/>
${body}
</svg>
`;

const large = buildFoldedPage(GAP_LARGE, FILLET_INNER);
const flat = buildFoldedPage(GAP_FLAT, Math.max(12, FILLET_INNER - 2));
const small = buildSmallPage();

const metalSvg = wrapSvg(`  <defs>
    <linearGradient id="slab-0" x1="0.15" y1="0" x2="0.85" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#B0ABA1"/></linearGradient>
    <linearGradient id="slab-1" x1="0.15" y1="0" x2="0.85" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#EFECE5"/></linearGradient>
    <filter id="lift" x="-25%" y="-25%" width="150%" height="160%">
      <feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#000" flood-opacity="0.65"/>
    </filter>
  </defs>
  <g filter="url(#lift)">
    <path d="${large.sheet}" fill="url(#slab-0)"/>
    <path d="${large.flap}" fill="url(#slab-1)"/>
  </g>`);

const flatSvg = wrapSvg(`  <path d="${flat.sheet}" fill="${PAPER}"/>
  <path d="${flat.flap}" fill="${PAPER}"/>`);

const smallSvg = wrapSvg(`  <path d="${small}" fill="${PAPER}"/>`);

mkdirSync(iconDir, { recursive: true });

const metalSvgPath = join(iconDir, "appicon.svg");
const flatSvgPath = join(iconDir, "appicon-flat.svg");
const smallSvgPath = join(iconDir, "appicon-small.svg");

writeFileSync(metalSvgPath, metalSvg);
writeFileSync(flatSvgPath, flatSvg);
writeFileSync(smallSvgPath, smallSvg);

console.log(
  "Generated SVGs: assets/icon/appicon.svg, assets/icon/appicon-flat.svg, assets/icon/appicon-small.svg",
);

if (svgOnly) {
  process.exit(0);
}

// ---- Platform icon rasterization ------------------------------------------
function svgForSize(size) {
  if (size <= 16) return smallSvgPath;
  if (size <= 32) return flatSvgPath;
  return metalSvgPath;
}

function renderPng(size) {
  const res = spawnSync("rsvg-convert", ["-w", String(size), "-h", String(size), svgForSize(size)], {
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) {
    throw new Error(
      `Failed to run rsvg-convert (${res.error.message}). Install librsvg (e.g. \`brew install librsvg\`).`,
    );
  }
  if (res.status !== 0) {
    throw new Error(`rsvg-convert failed for ${size}px: ${res.stderr.toString("utf8")}`);
  }
  return res.stdout;
}

function writeIco(outPath, sizes) {
  const images = sizes.map((size) => ({ size, data: renderPng(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 0);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.data.length;
  }

  writeFileSync(outPath, Buffer.concat([header, ...entries, ...images.map((i) => i.data)]));
}

mkdirSync(distDir, { recursive: true });

// Standard Tauri v2 desktop PNG outputs (including Windows Appx tiles)
const pngOutputs = [
  ["32x32.png", 32],
  ["64x64.png", 64],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["icon.png", 1024],
  ["StoreLogo.png", 50],
  ["Square30x30Logo.png", 30],
  ["Square44x44Logo.png", 44],
  ["Square71x71Logo.png", 71],
  ["Square89x89Logo.png", 89],
  ["Square107x107Logo.png", 107],
  ["Square142x142Logo.png", 142],
  ["Square150x150Logo.png", 150],
  ["Square284x284Logo.png", 284],
  ["Square310x310Logo.png", 310],
];

for (const [filename, size] of pngOutputs) {
  writeFileSync(join(distDir, filename), renderPng(size));
}

// Windows ICO (optical variants: 16 solid, 24/32 flat, 48-256 metal)
writeIco(join(distDir, "icon.ico"), [16, 24, 32, 48, 64, 128, 256]);

// macOS ICNS via iconutil (optical variants: 16 solid, 32 flat, 64-1024 metal)
const tmpRoot = mkdtempSync(join(tmpdir(), "quiet-icon-"));
const iconsetDir = join(tmpRoot, "icon.iconset");
mkdirSync(iconsetDir, { recursive: true });
try {
  const icnsSlots = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024],
  ];
  for (const [name, size] of icnsSlots) {
    writeFileSync(join(iconsetDir, name), renderPng(size));
  }
  const icnsOut = join(distDir, "icon.icns");
  const iconutil = spawnSync("iconutil", ["-c", "icns", iconsetDir, "-o", icnsOut]);
  if (iconutil.error || iconutil.status !== 0) {
    throw new Error(
      `Failed to generate icon.icns via iconutil (${iconutil.error?.message ?? iconutil.stderr.toString("utf8")}).`,
    );
  }
} finally {
  rmSync(tmpRoot, { recursive: true, force: true });
}

console.log("Rendered Tauri platform icons into assets/icon/dist/");
