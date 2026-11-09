import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { CONFIG } from '../js/config.js';
import { CONSENT_VERSION } from '../js/firebase-config.js';

export const DEMO_STAFF_PASSWORD = 'Aurum-local-demo-2026!';
export const DEMO_STAFF = [
  { email: 'admin@aurum.example.test', name: 'Администратор Демо', role: 'admin' },
  {
    email: 'manager@aurum.example.test',
    name: 'Менеджер Демо',
    role: 'manager',
    restaurantId: 'aurum-noir',
  },
  { email: 'operator@aurum.example.test', name: 'Оператор Демо', role: 'operator' },
  { email: 'courier@aurum.example.test', name: 'Курьер Демо', role: 'courier' },
];
export function assertStaffTarget(projectId, authHost, firestoreHost) {
  if (
    projectId !== 'demo-aurum-table' ||
    ![authHost, firestoreHost].every((host) => /^127\.0\.0\.1:\d+$/.test(host))
  )
    throw new Error('Staff bootstrap requires the fixed loopback dev demo');
}
function encode(value) {
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  return {
    mapValue: {
      fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)])),
    },
  };
}
export async function seedStaff({
  fetcher = fetch,
  projectId = CONFIG.emulators.projectId,
  authHost = `${CONFIG.emulators.host}:${CONFIG.emulators.authPort}`,
  firestoreHost = `${CONFIG.emulators.host}:${CONFIG.emulators.firestorePort}`,
} = {}) {
  assertStaffTarget(projectId, authHost, firestoreHost);
  const results = [];
  for (const staff of DEMO_STAFF) {
    const authRoot = `http://${authHost}/identitytoolkit.googleapis.com/v1`;
    const credentials = {
      email: staff.email,
      password: DEMO_STAFF_PASSWORD,
      returnSecureToken: true,
    };
    const request = (action) =>
      fetcher(`${authRoot}/accounts:${action}?key=demo-api-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
        signal: AbortSignal.timeout(10000),
      });
    let response = await request('signUp');
    if (!response.ok) {
      const failure = await response.json();
      if (failure.error?.message !== 'EMAIL_EXISTS')
        throw new Error(`Demo Auth failed: ${response.status}`);
      response = await request('signInWithPassword');
      if (!response.ok)
        throw new Error('Existing demo account uses different credentials; no account was changed');
    }
    const { localId: uid } = await response.json();
    if (!/^[\w-]{1,128}$/.test(uid)) throw new Error('Invalid demo UID');
    const root = `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents`;
    // Эмуляторный owner не является облачным credential; адреса проверены до запроса.
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer owner' };
    const directory = async (active = true) => {
      if (staff.role !== 'courier') return;
      const path = `${root}/staffDirectory/${uid}`;
      const current = await fetcher(path, { headers, signal: AbortSignal.timeout(10000) });
      if (current.ok) return;
      if (current.status !== 404) throw new Error('Cannot inspect local courier directory');
      const data = {
        uid,
        name: staff.name,
        phone: '+70000000000',
        active,
        lastOperationId: randomUUID(),
        updatedAt: new Date(),
      };
      const result = await fetcher(`${root}:commit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: `projects/${projectId}/databases/(default)/documents/staffDirectory/${uid}`,
                fields: Object.fromEntries(
                  Object.entries(data).map(([key, value]) => [key, encode(value)]),
                ),
              },
              currentDocument: { exists: false },
            },
          ],
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!result.ok) throw new Error('Cannot create local courier directory');
    };
    const existing = await fetcher(`${root}/users/${uid}`, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (existing.ok) {
      const value = await existing.json();
      if (
        value.fields?.demoStaff?.booleanValue !== true ||
        value.fields?.role?.stringValue !== staff.role
      )
        throw new Error('Refusing to overwrite an existing profile');
      await directory(value.fields?.blocked?.booleanValue !== true);
      results.push({ email: staff.email, created: false });
      continue;
    }
    if (existing.status !== 404) throw new Error(`Demo profile read failed: ${existing.status}`);
    const now = new Date(),
      data = {
        uid,
        ...staff,
        phone: '+70000000000',
        bonusPoints: 0,
        membershipTier: 'none',
        blocked: false,
        lang: 'ru',
        addresses: [],
        favorites: [],
        dietaryRestrictions: [],
        createdAt: now,
        updatedAt: now,
        consent: { version: CONSENT_VERSION, acceptedAt: now },
        demoStaff: true,
      };
    const saved = await fetcher(`${root}:commit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: `projects/${projectId}/databases/(default)/documents/users/${uid}`,
              fields: Object.fromEntries(
                Object.entries(data).map(([key, value]) => [key, encode(value)]),
              ),
            },
            currentDocument: { exists: false },
          },
        ],
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!saved.ok) throw new Error(`Demo profile write failed: ${saved.status}`);
    await directory();
    results.push({ email: staff.email, created: true });
  }
  return results;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await seedStaff();
  console.log(
    `Local demo staff: ${result.filter((value) => value.created).length} created, ${result.filter((value) => !value.created).length} existing. See README for local-only credentials.`,
  );
}
