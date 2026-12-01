import { deflateSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';

function chunk(type, data) {
  const name = Buffer.from(type), body = Buffer.concat([name, data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, body, checksum]);
}
export async function makeIcons(directory) {
  for (const size of [16, 48, 128]) {
    const pixels = Buffer.alloc((size * 4 + 1) * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const u = (x + (sx + .5) / 4) / size, v = (y + (sy + .5) / 4) / size;
        const dx = Math.max(.19 - u, 0, u - .81), dy = Math.max(.19 - v, 0, v - .81);
        const inside = dx * dx + dy * dy < .18 ** 2;
        const bookmark = u > .32 && u < .68 && v > .23 && v < .77 - .12 * (1 - Math.abs(u - .5) / .18);
        const color = bookmark ? [255, 245, 252] : [152 + v * 22, 39 + v * 24, 116 + v * 29];
        if (inside) { for (let c = 0; c < 3; c++) sum[c] += color[c]; sum[3] += 255; }
      }
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      if (sum[3]) for (let c = 0; c < 3; c++) pixels[offset + c] = Math.round(sum[c] * 255 / sum[3]);
      pixels[offset + 3] = Math.round(sum[3] / 16);
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
    const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
    await writeFile(directory + '/' + size + '.png', png);
  }
}
