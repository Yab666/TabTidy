import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { resolve } from 'node:path';

const OUT_DIR = resolve(process.cwd(), 'public/icons');
mkdirSync(OUT_DIR, { recursive: true });

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedRectSDF(px, py, x, y, w, h, r) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const dx = Math.abs(px - cx) - (w / 2 - r);
  const dy = Math.abs(py - cy) - (h / 2 - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function blend(dst, idx, r, g, b, a) {
  if (a <= 0) return;
  const srcA = Math.min(1, Math.max(0, a));
  const dstA = dst[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  dst[idx] = Math.round((r * srcA + dst[idx] * dstA * (1 - srcA)) / outA);
  dst[idx + 1] = Math.round((g * srcA + dst[idx + 1] * dstA * (1 - srcA)) / outA);
  dst[idx + 2] = Math.round((b * srcA + dst[idx + 2] * dstA * (1 - srcA)) / outA);
  dst[idx + 3] = Math.round(outA * 255);
}

function coverage(sdf, pxScale) {
  const edge = 0.75 * pxScale;
  return Math.min(1, Math.max(0, (edge - sdf) / (2 * edge)));
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = 128 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) * scale;
      const py = (y + 0.5) * scale;
      const idx = (y * size + x) * 4;

      // macOS blue squircle background
      const bgCov = coverage(roundedRectSDF(px, py, 8, 8, 112, 112, 28), scale);
      if (bgCov > 0) {
        const t = Math.min(1, Math.max(0, (px * 0.45 + py * 0.55 - 12) / 110));
        const r = Math.round(59 + (29 - 59) * t);
        const g = Math.round(130 + (78 - 130) * t);
        const b = Math.round(246 + (216 - 246) * t);
        blend(buf, idx, r, g, b, bgCov);
      }

      // Back translucent stacked tab
      const backCov = coverage(roundedRectSDF(px, py, 28, 28, 72, 20, 9), scale);
      if (backCov > 0) {
        blend(buf, idx, 255, 255, 255, backCov * 0.36);
      }

      // Front glass card
      const cardCov = coverage(roundedRectSDF(px, py, 24, 42, 80, 58, 14), scale);
      if (cardCov > 0) {
        const t = Math.min(1, Math.max(0, (py - 42) / 58));
        blend(buf, idx, Math.round(255 - 18 * t), Math.round(255 - 11 * t), 255, cardCov * 0.94);
      }

      // Two subtle dots + clean content bars (visible cleanly at >= 32px)
      if (size >= 24) {
        const d1 = Math.hypot(px - 38, py - 56) - 4.2;
        const d2 = Math.hypot(px - 51, py - 56) - 4.2;
        blend(buf, idx, 59, 130, 246, coverage(d1, scale));
        blend(buf, idx, 147, 197, 253, coverage(d2, scale));

        const bar1 = coverage(roundedRectSDF(px, py, 34, 68, 60, 8, 4), scale);
        const bar2 = coverage(roundedRectSDF(px, py, 34, 81, 40, 8, 4), scale);
        blend(buf, idx, 30, 58, 138, bar1 * 0.18);
        blend(buf, idx, 30, 58, 138, bar2 * 0.12);
      }
    }
  }

  return encodePNG(size, size, buf);
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(resolve(OUT_DIR, `icon-${size}.png`), renderIcon(size));
}

console.log('Generated TabTidy extension icons (16, 32, 48, 128).');
