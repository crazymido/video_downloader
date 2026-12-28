/* Draws build/icon.png (1024x1024) programmatically: a dark rounded square
 * with a violet gradient panel, a white download arrow, and film-strip
 * perforations. Rendered at 4x and box-filtered down for smooth edges.
 *
 * Usage: node scripts/make-icon.js
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_SIZE = 1024;
const SS = 4; // Supersampling factor
const W = OUT_SIZE * SS;

const buf = new Uint8Array(W * W * 4); // RGBA, straight alpha

// ------------------------------------------------------------------ drawing

function blendPixel(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= W || y >= W || a <= 0) return;
  const i = (y * W + x) * 4;
  const da = buf[i + 3] / 255;
  const sa = a;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  buf[i] = Math.round((r * sa + buf[i] * da * (1 - sa)) / oa);
  buf[i + 1] = Math.round((g * sa + buf[i + 1] * da * (1 - sa)) / oa);
  buf[i + 2] = Math.round((b * sa + buf[i + 2] * da * (1 - sa)) / oa);
  buf[i + 3] = Math.round(oa * 255);
}

function insideRoundedRect(px, py, x, y, w, h, r) {
  if (px < x || py < y || px >= x + w || py >= y + h) return false;
  const rx = Math.max(x + r, Math.min(px, x + w - r));
  const ry = Math.max(y + r, Math.min(py, y + h - r));
  const dx = px - rx;
  const dy = py - ry;
  return dx * dx + dy * dy <= r * r;
}

function fillRoundedRect(x, y, w, h, r, color, alpha = 1) {
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      if (insideRoundedRect(px, py, x, y, w, h, r)) {
        blendPixel(px, py, color[0], color[1], color[2], alpha);
      }
    }
  }
}

function fillTriangle(p0, p1, p2, color, alpha = 1) {
  const minX = Math.floor(Math.min(p0[0], p1[0], p2[0]));
  const maxX = Math.ceil(Math.max(p0[0], p1[0], p2[0]));
  const minY = Math.floor(Math.min(p0[1], p1[1], p2[1]));
  const maxY = Math.ceil(Math.max(p0[1], p1[1], p2[1]));
  const edge = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let py = minY; py < maxY; py++) {
    for (let px = minX; px < maxX; px++) {
      const p = [px + 0.5, py + 0.5];
      const d1 = edge(p0, p1, p);
      const d2 = edge(p1, p2, p);
      const d3 = edge(p2, p0, p);
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(hasNeg && hasPos)) blendPixel(px, py, color[0], color[1], color[2], alpha);
    }
  }
}

function fillGradientRoundedRect(x, y, w, h, r, from, to) {
  for (let py = y; py < y + h; py++) {
    for (let px = x; px < x + w; px++) {
      if (!insideRoundedRect(px, py, x, y, w, h, r)) continue;
      const t = ((px - x) / w + (py - y) / h) / 2;
      blendPixel(
        px,
        py,
        Math.round(from[0] + (to[0] - from[0]) * t),
        Math.round(from[1] + (to[1] - from[1]) * t),
        Math.round(from[2] + (to[2] - from[2]) * t),
        1
      );
    }
  }
}

// ------------------------------------------------------------------- design

const s = (v) => Math.round(v * SS);

function draw() {
  // Outer dark rounded square (transparent outside the corners).
  fillRoundedRect(0, 0, W, W, s(210), [16, 19, 24]);

  // Violet gradient panel.
  fillGradientRoundedRect(s(144), s(144), s(736), s(736), s(140), [109, 140, 255], [139, 92, 246]);

  // Film-strip perforations in the dark margin (left + right columns).
  const holeW = 48;
  const holeH = 84;
  const gap = 130;
  const startY = (1024 - (4 * gap + holeH)) / 2;
  for (let i = 0; i < 5; i++) {
    const hy = startY + i * gap;
    fillRoundedRect(s(48), s(hy), s(holeW), s(holeH), s(16), [52, 59, 71]);
    fillRoundedRect(s(1024 - 48 - holeW), s(hy), s(holeW), s(holeH), s(16), [52, 59, 71]);
  }

  // White download arrow (shaft + head + tray bar).
  const white = [255, 255, 255];
  fillRoundedRect(s(464), s(227), s(96), s(300), s(18), white); // shaft
  fillTriangle([s(352), s(507)], [s(672), s(507)], [s(512), s(701)], white); // head
  fillRoundedRect(s(336), s(741), s(352), s(56), s(28), white); // tray
}

// ------------------------------------------------------------ downsample+png

function downsample() {
  const out = new Uint8Array(OUT_SIZE * OUT_SIZE * 4);
  for (let y = 0; y < OUT_SIZE; y++) {
    for (let x = 0; x < OUT_SIZE; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * W + (x * SS + sx)) * 4;
          const pa = buf[i + 3];
          r += buf[i] * pa;
          g += buf[i + 1] * pa;
          b += buf[i + 2] * pa;
          a += pa;
        }
      }
      const o = (y * OUT_SIZE + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round(a / (SS * SS));
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(pixels, size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    Buffer.from(pixels.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

// --------------------------------------------------------------------- main

draw();
const pixels = downsample();
const outPath = path.join(__dirname, '..', 'build', 'icon.png');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, encodePng(pixels, OUT_SIZE));
console.log(`Wrote ${outPath} (${OUT_SIZE}x${OUT_SIZE})`);
