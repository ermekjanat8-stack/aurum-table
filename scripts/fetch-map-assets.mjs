import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('../assets/vendor/leaflet/', import.meta.url);
const files = [
  'leaflet.js',
  'leaflet.css',
  'images/layers.png',
  'images/layers-2x.png',
  'images/marker-icon.png',
  'images/marker-icon-2x.png',
  'images/marker-shadow.png',
];
for (const name of files) {
  const url = `https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/${name}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${response.status}: ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const pinned = {
    'leaflet.js': 'db49d009c841f5ca34a888c96511ae936fd9f5533e90d8b2c4d57596f4e5641a',
    'leaflet.css': 'a7837102824184820dfa198d1ebcd109ff6d0ff9a2672a074b9a1b4d147d04c6',
  };
  if (pinned[name] && createHash('sha256').update(bytes).digest('hex') !== pinned[name])
    throw new Error(`Unexpected Leaflet checksum: ${name}`);
  const target = new URL(name, root);
  await mkdir(new URL('./', target), { recursive: true });
  await writeFile(target, bytes);
  console.log(`${name}: SHA-256 ${createHash('sha256').update(bytes).digest('hex')}`);
}
const license = await fetch('https://raw.githubusercontent.com/Leaflet/Leaflet/v1.9.4/LICENSE', {
  signal: AbortSignal.timeout(30000),
});
if (!license.ok) throw new Error('Leaflet license unavailable');
await writeFile(new URL('LICENSE.txt', root), await license.text());
