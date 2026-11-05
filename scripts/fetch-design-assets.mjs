import { mkdir, writeFile } from 'node:fs/promises';

const destination = new URL('../assets/fonts/', import.meta.url);
await mkdir(destination, { recursive: true });
const packages = [
  { name: 'cormorant-garamond', styles: ['400-normal', '400-italic'] },
  { name: 'jost', styles: ['300-normal'] },
];
for (const { name, styles } of packages) {
  const base = `https://cdn.jsdelivr.net/npm/@fontsource/${name}@5.3.0/`;
  const paths = [
    'LICENSE',
    ...styles.flatMap((style) =>
      ['cyrillic', 'latin'].map((subset) => `files/${name}-${subset}-${style}.woff2`),
    ),
  ];
  await Promise.all(
    paths.map(async (path) => {
      const response = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`Asset ${path}: HTTP ${response.status}`);
      const content = new Uint8Array(await response.arrayBuffer());
      const filename = path === 'LICENSE' ? `${name}-LICENSE.txt` : path.slice(6);
      if (filename.endsWith('.woff2') && new TextDecoder().decode(content.slice(0, 4)) !== 'wOF2') {
        throw new Error(`Invalid WOFF2 asset: ${filename}`);
      }
      await writeFile(new URL(filename, destination), content);
      console.log(`Saved ${filename} (${content.length} bytes)`);
    }),
  );
}
const three = await fetch('https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.module.js', {
  signal: AbortSignal.timeout(20000),
});
if (!three.ok) throw new Error(`Three.js CDN: HTTP ${three.status}`);
console.log(`Three.js r128 CDN verified (${(await three.text()).length} characters)`);
