// Draws the Travella app icon (a taped holiday print on the green table) and writes the PNG icons and favicon.
// Colours are the ones in DESIGN.md. Deterministic and offline: no dependencies, only Node's zlib.
// Run: node scripts/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const TABLE = [0x12, 0x3d, 0x32];
const PAPER = [0xff, 0xfd, 0xf7];
const LEAF = [0x1d, 0x6a, 0x52];
const ORANGE = [0xff, 0x8a, 0x1f];
const TAPE = [0xf4, 0xd3, 0x5e];

// Shapes live in a 100 x 100 space centred on (50, 50).
const turn = (x, y, cx, cy, deg) => {
  const a = (-deg * Math.PI) / 180;
  return [(x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
};

/** The colour at a point of the drawing. */
function paint(x, y) {
  const [tx, ty] = turn(x, y, 50, 19, 5); // tape
  if (Math.abs(tx) <= 15 && Math.abs(ty) <= 6) return TAPE;
  const [u, v] = turn(x, y, 50, 52, -7); // the print
  if (Math.abs(u) <= 32 && Math.abs(v) <= 35) {
    if (Math.abs(u) > 26 || v < -29 || v > 20) return PAPER; // border, wider at the bottom
    const near = 16 - 22 * Math.max(0, 1 - Math.abs(u + 10) / 24); // two hills
    const far = 18 - 17 * Math.max(0, 1 - Math.abs(u - 13) / 22);
    if (v > Math.min(near, far)) return LEAF;
    if ((u - 11) ** 2 + (v + 15) ** 2 <= 64) return PAPER; // sun
    return ORANGE;
  }
  const [su, sv] = turn(x, y, 51, 56, -7); // the print's shadow
  if (Math.abs(su) <= 32 && Math.abs(sv) <= 35) return TABLE.map((c) => c * 0.62);
  return TABLE;
}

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

/** size: pixels; zoom: how much of the square the drawing fills (1 = as drawn); alpha: RGBA, which .ico needs. */
function render(size, zoom, alpha = false) {
  const SS = 4; // supersampling for smooth edges
  const channels = alpha ? 4 : 3;
  const row = size * channels + 1;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = 50 + (((x + (sx + 0.5) / SS) / size) * 100 - 50) / zoom;
          const py = 50 + (((y + (sy + 0.5) / SS) / size) * 100 - 50) / zoom;
          paint(px, py).forEach((c, k) => (sum[k] += c));
        }
      }
      const i = y * row + 1 + x * channels;
      sum.forEach((c, k) => (raw[i + k] = Math.round(c / (SS * SS))));
      if (alpha) raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2; // 8-bit RGB or RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** An .ico holding one PNG per size. */
function ico(sizes, zoom) {
  const images = sizes.map((size) => render(size, zoom, true));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, n) => {
    const at = 6 + 16 * n;
    header[at] = size; header[at + 1] = size;
    header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(images[n].length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += images[n].length;
  });
  return Buffer.concat([header, ...images]);
}

mkdirSync("public/icons", { recursive: true });
// Maskable: the drawing shrinks so the print stays inside the central safe circle.
writeFileSync("public/icons/icon-192.png", render(192, 1.02));
writeFileSync("public/icons/icon-512.png", render(512, 1.02));
writeFileSync("public/icons/icon-maskable-512.png", render(512, 0.82));
writeFileSync("src/app/apple-icon.png", render(180, 1));
writeFileSync("src/app/favicon.ico", ico([16, 32, 48], 1.22));
console.log("icons written");
