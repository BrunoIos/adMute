import { mkdir, writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";

const folder = new URL("../icons/", import.meta.url);
await mkdir(folder, { recursive: true });

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type);
  const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([size, name, data, crc]);
}
function polygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function line(x, y, ax, ay, bx, by, width) {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) < width / 2;
}
function pixel(x, y) {
  const dx = Math.max(Math.abs(x - 32) - 19, 0);
  const dy = Math.max(Math.abs(y - 32) - 19, 0);
  if (Math.hypot(dx, dy) > 11) return [0, 0, 0, 0];
  if (polygon(x, y, [[14, 26], [23, 26], [32, 18], [32, 46], [23, 38], [14, 38]]) ||
      line(x, y, 40, 26, 50, 38, 3.5) || line(x, y, 50, 26, 40, 38, 3.5)) return [19, 48, 38, 255];
  return [180, 245, 212, 255];
}
for (const size of [16, 32, 48, 128]) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sum = [0, 0, 0, 0];
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const color = pixel((x + (sx + .5) / 4) * 64 / size, (y + (sy + .5) / 4) * 64 / size);
      color.forEach((channel, index) => { sum[index] += channel; });
    }
    const offset = y * (1 + size * 4) + 1 + x * 4;
    sum.forEach((channel, index) => { raw[offset + index] = Math.round(channel / 16); });
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  await writeFile(new URL(`icon${size}.png`, folder), Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))
  ]));
}
console.log("Ícones PNG gerados (16, 32, 48 e 128 px).");
