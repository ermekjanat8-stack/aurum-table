import { pathToFileURL } from 'node:url';
import { CONFIG } from '../js/config.js';
import { seedDocuments } from '../seed/seed-data.js';

export function assertSeedTarget(projectId, host) {
  if (
    !['demo-aurum-table', 'demo-aurum-table-tests'].includes(projectId) ||
    !/^127\.0\.0\.1:\d+$/.test(host)
  )
    throw new Error('Seed is restricted to loopback demo emulators');
}

function encode(value) {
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
  if (!overwrite) {
    const existing = await fetch(`${root}/settings/catalogVersion`, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (existing.ok) return { skipped: true, count: 0 };
    if (existing.status !== 404) throw new Error(`Seed version check failed: ${existing.status}`);
  }
  const documents = seedDocuments();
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
