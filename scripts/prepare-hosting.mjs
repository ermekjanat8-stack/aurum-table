import { copyFile, lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(projectRoot, 'public');
const directories = ['css', 'js', 'assets', 'admin', 'legal'];
const rootFiles = new Set(['manifest.json', 'sw.js', 'sitemap.xml', 'robots.txt']);
const extensions = new Set([
  '.html',
  '.css',
  '.js',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.avif',
  '.ico',
  '.woff',
  '.woff2',
  '.webm',
  '.mp4',
  '.mp3',
  '.ogg',
  '.wav',
]);

// Удалять разрешено только сгенерированную папку непосредственно в корне проекта.
if (dirname(output) !== resolve(projectRoot) || basename(output) !== 'public') {
  throw new Error('Unsafe Hosting output directory');
}

try {
  if ((await lstat(output)).isSymbolicLink()) {
    throw new Error('Hosting output must not be a symbolic link');
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
let count = 0;

async function copyPublicDirectory(source, target) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isSymbolicLink()) throw new Error(`Symbolic link is not publishable: ${entry.name}`);
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) {
      await copyPublicDirectory(from, to);
    } else if (
      entry.isFile() &&
      (extensions.has(extname(entry.name).toLowerCase()) ||
        (source === join(projectRoot, 'assets', 'fonts') && entry.name.endsWith('-LICENSE.txt')) ||
        (source === join(projectRoot, 'assets', 'vendor', 'leaflet') &&
          entry.name === 'LICENSE.txt'))
    ) {
      await mkdir(dirname(to), { recursive: true });
      await copyFile(from, to);
      count += 1;
    }
  }
}

for (const entry of await readdir(projectRoot, { withFileTypes: true })) {
  if (entry.isFile() && (entry.name.endsWith('.html') || rootFiles.has(entry.name))) {
    await copyFile(join(projectRoot, entry.name), join(output, entry.name));
    count += 1;
  } else if (directories.includes(entry.name)) {
    if (!entry.isDirectory()) throw new Error(`Expected public directory: ${entry.name}`);
    await copyPublicDirectory(join(projectRoot, entry.name), join(output, entry.name));
  }
}

console.log(`Hosting: ${count} public files prepared.`);
