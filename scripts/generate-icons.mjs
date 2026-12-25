// Draws the Travella wordmark circles (orange, teal, purple) on cobalt-deep and writes PNG icons.
// Deterministic and offline: no dependencies, only Node's zlib. Run: node scripts/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const BG = [0x1a, 0x39, 0xa3];
const CIRCLES = [
  { cx: 10, color: [0xf0, 0x8a, 0x24] },
  { cx: 17, color: [0x12, 0xa3, 0x9a] },
  { cx: 24, color: [0x8b, 0x4f, 0xb8] },
]; // wordmark space: 34 x 20, radius 9, centers at y = 10

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** size: pixels; scale: how many pixels per wordmark unit (smaller leaves a safe margin for maskable icons). */
function render(size, scale) {
  const SS = 4; // supersampling for smooth edges
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const ox = size / 2 - 17 * scale;
  const oy = size / 2 - 10 * scale;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = (x + (sx + 0.5) / SS - ox) / scale;
          const py = (y + (sy + 0.5) / SS - oy) / scale;
          let col = BG;
          // Later circles sit on top, as in the wordmark.
          for (const c of CIRCLES) if ((px - c.cx) ** 2 + (py - 10) ** 2 <= 81) col = c.color;
          r += col[0]; g += col[1]; b += col[2];
        }
      }
      const n = SS * SS;
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = Math.round(r / n); raw[i + 1] = Math.round(g / n); raw[i + 2] = Math.round(b / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("public/icons", { recursive: true });
// "any" icons: the mark fills about 80% of the width. Maskable: everything stays inside the central 80% safe zone.
writeFileSync("public/icons/icon-192.png", render(192, 192 * 0.8 / 34));
writeFileSync("public/icons/icon-512.png", render(512, 512 * 0.8 / 34));
writeFileSync("public/icons/icon-maskable-512.png", render(512, 512 * 0.6 / 34));
writeFileSync("src/app/apple-icon.png", render(180, 180 * 0.8 / 34));
console.log("icons written");
