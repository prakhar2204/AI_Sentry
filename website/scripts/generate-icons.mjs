// Rasterize the existing vector brand asset; no separate logo design.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const svg = await fs.readFile(new URL('public/brand-mark.svg', root));
await fs.writeFile(new URL('src/app/icon.svg', root), svg);
await sharp(svg).resize(180, 180).png().toFile(fileURLToPath(new URL('src/app/apple-icon.png', root)));
const sizes = [16, 32, 48, 64, 128, 256];
const frames = await Promise.all(sizes.map(size => sharp(svg).resize(size, size).png().toBuffer()));
const header = Buffer.alloc(6 + 16 * frames.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
let offset = header.length;
frames.forEach((frame, i) => {
  const pos = 6 + 16 * i;
  header[pos] = sizes[i] === 256 ? 0 : sizes[i];
  header[pos + 1] = header[pos];
  header.writeUInt16LE(1, pos + 4);
  header.writeUInt16LE(32, pos + 6);
  header.writeUInt32LE(frame.length, pos + 8);
  header.writeUInt32LE(offset, pos + 12);
  offset += frame.length;
});
await fs.writeFile(new URL('src/app/favicon.ico', root), Buffer.concat([header, ...frames]));
console.log('Generated SVG, Apple touch icon and six-size ICO from brand-mark.svg.');
