import { access, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { restaurants, dishes, chefs } from '../seed/seed-data.js';
import { localMediaUrl } from '../js/catalog-media.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const references = new Set([
  ...restaurants.map((item) => item.cover),
  ...dishes.map((item) => item.image),
  ...chefs.map((item) => item.photo),
]);
let localCount = 0;
let cloudinaryCount = 0;
for (const reference of references) {
  if (!localMediaUrl(reference)) throw new Error(`Unapproved image source: ${reference}`);
  if (reference.startsWith('https://res.cloudinary.com/')) {
    cloudinaryCount += 1;
    continue;
  }
  localCount += 1;
  const filename = resolve(root, `.${reference}`);
  if (!filename.startsWith(`${resolve(root, 'assets')}${sep}`))
    throw new Error('Unsafe asset path');
  await access(filename);
  if (reference.endsWith('.svg') && !String(await readFile(filename)).includes('<svg'))
    throw new Error(`Invalid SVG: ${reference}`);
}
console.log(
  `Media: ${localCount} local illustrations verified, ${cloudinaryCount} approved Cloudinary URLs; runtime image errors fall back locally.`,
);
