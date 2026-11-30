import sharp from 'sharp';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

// SVG is the source of truth; PNG and ICO variants are built deterministically.
const mark = await readFile('assets/octopus-mark.svg', 'utf8');
const icon = mark.replace('<defs>', '<rect x="3" y="3" width="250" height="250" rx="58" fill="#1b1529"/><defs>');
await writeFile('assets/octopus.svg', icon);
await mkdir('apps/desktop/renderer/public', { recursive: true });
await writeFile('apps/desktop/renderer/public/octopus.svg', icon);
await writeFile('apps/desktop/renderer/public/octopus-mark.svg', mark);
await sharp(Buffer.from(icon)).resize(512, 512).png().toFile('assets/octopus.png');
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map(size => sharp(Buffer.from(icon)).resize(size, size).png().toBuffer()));
const header = Buffer.alloc(6 + sizes.length * 16); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, index) => { const at = 6 + index * 16; header[at] = size === 256 ? 0 : size; header[at + 1] = header[at]; header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6); header.writeUInt32LE(images[index].length, at + 8); header.writeUInt32LE(offset, at + 12); offset += images[index].length; });
await writeFile('assets/octopus.ico', Buffer.concat([header, ...images]));
console.log('Ícones Octopus gerados: SVG, PNG e ICO (16–256 px).');
