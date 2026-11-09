import { pathToFileURL } from 'node:url';
import { CONFIG } from '../js/config.js';
import { seedStaff } from './seed-staff.mjs';
import { seedDocuments } from '../seed/seed-data.js';

export function assertSeedTarget(projectId, host) {
  if (
    !['demo-aurum-table', 'demo-aurum-table-tests'].includes(projectId) ||
    !/^127\.0\.0\.1:\d+$/.test(host)
  )
    throw new Error('Seed is restricted to loopback demo emulators');
}

function encode(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number')
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  return {
    mapValue: {
      fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)])),
    },
  };
}

export async function seedEmulator({
  projectId = CONFIG.emulators.projectId,
  host = `${CONFIG.emulators.host}:${CONFIG.emulators.firestorePort}`,
  overwrite = false,
} = {}) {
  assertSeedTarget(projectId, host);
  const root = `http://${host}/v1/projects/${projectId}/databases/(default)/documents`;
  // Специальный токен owner принимает только локальный эмулятор; облачные адреса запрещены выше.
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer owner' };
  let documents = seedDocuments();
  if (!overwrite) {
    const missing = [];
    for (let offset = 0; offset < documents.length; offset += 20) {
      const batch = documents.slice(offset, offset + 20);
      const results = await Promise.all(
        batch.map(async (item) => {
          const response = await fetch(`${root}/${item.path}`, {
            headers,
            signal: AbortSignal.timeout(10000),
          });
          if (response.status === 404) return item;
          if (!response.ok) throw new Error(`Seed migration failed: ${response.status}`);
          return null;
        }),
      );
      missing.push(...results.filter(Boolean));
    }
    documents = missing;
  }
  if (!documents.length) return { skipped: true, count: 0 };
  if (documents.length > CONFIG.catalog.seedDocumentLimit)
    throw new Error('Seed document budget exceeded');
  const response = await fetch(`${root}:commit`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      writes: documents.map(({ path, data }) => ({
        update: {
          name: `projects/${projectId}/databases/(default)/documents/${path}`,
          fields: Object.fromEntries(
            Object.entries(data).map(([key, value]) => [key, encode(value)]),
          ),
        },
      })),
    }),
  });
  if (!response.ok)
    throw new Error(`Seed commit failed: ${response.status} ${await response.text()}`);
  return { skipped: false, count: documents.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await seedEmulator({ overwrite: process.argv.includes('--overwrite') });
  console.log(
    result.skipped
      ? 'Demo catalog already exists; left unchanged.'
      : `Seed: ${result.count} demo documents written to loopback.`,
  );
  if (process.argv.includes('--serve')) {
    const staff = await seedStaff();
    console.log(
      `Local demo staff: ${staff.filter((value) => value.created).length} created, ${staff.filter((value) => !value.created).length} existing.`,
    );
    console.log(
      `Open http://${CONFIG.emulators.host}:${CONFIG.emulators.hostingPort} — Ctrl+C to stop.`,
    );
    const timer = setInterval(() => {}, 60000);
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, () => {
        clearInterval(timer);
      });
  }
}
