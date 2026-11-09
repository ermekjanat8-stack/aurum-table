import { copyFile, lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../js/config.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(projectRoot, 'public');
const directories = ['css', 'js', 'assets', 'admin', 'legal'];
const rootFiles = new Set(['manifest.json', 'sw.js']);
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

let siteUrl = CONFIG.siteUrl;
if (!siteUrl) {
  try {
    const firebase = JSON.parse(await readFile(resolve(projectRoot, '.firebaserc'), 'utf8'));
    const projectId = firebase.projects?.default;
    if (projectId && !projectId.startsWith('demo-')) siteUrl = `https://${projectId}.web.app`;
  } catch {
    /* Демо-окружение не имеет публичного домена. */
  }
}
let origin = '';
try {
  const parsed = new URL(siteUrl);
  if (parsed.protocol === 'https:' && parsed.hostname && parsed.pathname === '/')
    origin = parsed.origin;
} catch {
  /* Пустой/некорректный домен пропускает только sitemap. */
}
const robots = [
  'User-agent: *',
  'Allow: /',
  'Disallow: /admin/',
  'Disallow: /account.html',
  'Disallow: /cart.html',
  'Disallow: /checkout.html',
  'Disallow: /order-tracking.html',
];
if (origin) robots.push(`Sitemap: ${origin}/sitemap.xml`);
await writeFile(resolve(output, 'robots.txt'), `${robots.join('\n')}\n`, 'utf8');
if (origin) {
  const publicPaths = [
    '/',
    '/restaurants.html',
    '/restaurant.html',
    '/journal.html',
    '/article.html',
    '/chef.html',
    '/smart-pick.html',
    '/legal/privacy.html',
    '/legal/terms.html',
    '/legal/cookies.html',
    '/legal/delivery.html',
  ];
  const entries = publicPaths.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join('\n');
  await writeFile(
    resolve(output, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`,
    'utf8',
  );
}

console.log(`Hosting: ${count} public files prepared.`);
