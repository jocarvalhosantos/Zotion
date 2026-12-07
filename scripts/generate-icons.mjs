// Gera os ícones PNG do PWA (192, 512 e maskable 512) reproduzindo o favicon.svg:
// retângulo arredondado #142330 com o "Z" #D5EEA4. Sem dependências: zlib do Node.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // filtro none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw, { level: 9 })), pngChunk("IEND", Buffer.alloc(0))]);
}

// Polígono do "Z" do favicon (viewBox 64).
const Z_POLYGON = [[17, 17], [48, 17], [48, 24], [26, 41], [49, 41], [49, 48], [15, 48], [15, 41], [37, 24], [17, 24]];

function inPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inRoundedRect(x, y, size, radius) {
  if (x < 0 || y < 0 || x >= size || y >= size) return false;
  const corners = [
    [radius, radius], [size - radius, radius], [radius, size - radius], [size - radius, size - radius],
  ];
  for (const [cx, cy] of corners) {
    const dx = cx - x;
    const dy = cy - y;
    if (Math.abs(dx) > radius && Math.sign(x - cx) === Math.sign(dx) && Math.abs(dy) > radius && Math.sign(y - cy) === Math.sign(dy)) {
      if (dx * dx + dy * dy > radius * radius) return false;
    }
  }
  return true;
}

const BG = [0x14, 0x23, 0x30, 255];
const Z = [0xd5, 0xee, 0xa4, 255];

function renderIcon(size, maskable = false) {
  const ss = 3; // supersampling 3x3
  const scale = 64 / (maskable ? 44 : 64); // maskable: glifo menor, fundo em área total
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let bgHits = 0;
      let zHits = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const px = (x + (sx + 0.5) / ss) * (64 / size);
          const py = (y + (sy + 0.5) / ss) * (64 / size);
          const inBg = maskable ? true : inRoundedRect(px, py, 64, 15);
          if (!inBg) continue;
          bgHits += 1;
          // Glifo centralizado em (32,32), reduzido pelo fator scale quando maskable.
          const zcx = (px - 32) / scale + 32;
          const zcy = (py - 32) / scale + 32;
          if (inPolygon(zcx, zcy, Z_POLYGON)) zHits += 1;
        }
      }
      const total = ss * ss;
      const bgAlpha = bgHits / total;
      const zAlpha = zHits / total;
      const offset = (y * size + x) * 4;
      const r = (Z[0] * zAlpha + BG[0] * (1 - zAlpha)) * bgAlpha;
      const g = (Z[1] * zAlpha + BG[1] * (1 - zAlpha)) * bgAlpha;
      const b = (Z[2] * zAlpha + BG[2] * (1 - zAlpha)) * bgAlpha;
      rgba[offset] = Math.round(r);
      rgba[offset + 1] = Math.round(g);
      rgba[offset + 2] = Math.round(b);
      rgba[offset + 3] = Math.round(255 * bgAlpha);
    }
  }
  return encodePng(size, rgba);
}

mkdirSync(join(root, "public", "icons"), { recursive: true });
writeFileSync(join(root, "public", "icons", "icon-192.png"), renderIcon(192));
writeFileSync(join(root, "public", "icons", "icon-512.png"), renderIcon(512));
writeFileSync(join(root, "public", "icons", "icon-maskable-512.png"), renderIcon(512, true));
console.log("Ícones PWA gerados em public/icons/");
