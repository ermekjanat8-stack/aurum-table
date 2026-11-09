import assert from 'node:assert/strict';
import test from 'node:test';
import { seedStaff, assertStaffTarget, DEMO_STAFF } from '../scripts/seed-staff.mjs';
import { assertDemoImport, seedDemo } from '../js/admin/demo.js';
import { seedDocuments } from '../js/demo-data.js';

test('Демо staff bootstrap и браузерный seed запрещают внешние проекты/хосты до запросов', async () => {
  for (const projectId of ['production', 'demo-other', 'demo-aurum-table-tests'])
    assert.throws(() => assertStaffTarget(projectId, '127.0.0.1:5561', '127.0.0.1:5562'));
  assert.throws(() => assertStaffTarget('demo-aurum-table', 'example.test:5561', '127.0.0.1:5562'));
  let requests = 0;
  await assert.rejects(
    seedStaff({
      projectId: 'production',
      fetcher: async () => {
        requests++;
      },
    }),
  );
  assert.equal(requests, 0);
  const context = { emulated: true, db: { app: { options: { projectId: 'demo-aurum-table' } } } };
  assert.doesNotThrow(() => assertDemoImport(context, 'localhost'));
  assert.throws(() => assertDemoImport(context, 'example.com'));
  assert.throws(() => assertDemoImport({ ...context, emulated: false }, 'localhost'));
});
test('Локальные demo-сотрудники создаются один раз; чужой существующий профиль не перезаписывается', async () => {
  const documents = new Map(),
    accounts = new Map();
  let writes = 0;
  const response = (status, value = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => value,
  });
  const fetcher = async (url, options = {}) => {
    if (url.includes('/accounts:')) {
      const { email } = JSON.parse(options.body),
        id = `staff-${email.split('@')[0]}`;
      if (url.includes('signUp') && accounts.has(email))
        return response(400, { error: { message: 'EMAIL_EXISTS' } });
      accounts.set(email, id);
      return response(200, { localId: id });
    }
    if (url.endsWith(':commit')) {
      for (const write of JSON.parse(options.body).writes) {
        assert.equal(write.currentDocument.exists, false);
        assert.equal(documents.has(write.update.name), false);
        documents.set(write.update.name, { fields: write.update.fields });
        writes++;
      }
      return response(200);
    }
    const key = url.slice(url.indexOf('/projects/') + 1);
    return documents.has(key) ? response(200, documents.get(key)) : response(404);
  };
  assert.equal((await seedStaff({ fetcher })).filter((item) => item.created).length, 4);
  assert.equal(writes, 5);
  assert.equal((await seedStaff({ fetcher })).filter((item) => item.created).length, 0);
  assert.equal(writes, 5);
  const key = [...documents.keys()].find((key) => key.endsWith('/users/staff-admin'));
  documents.get(key).fields.role = { stringValue: 'customer' };
  await assert.rejects(seedStaff({ fetcher }), /overwrite/);
  assert.equal(writes, 5);
  assert.equal(DEMO_STAFF.length, 4);
});
test('Браузерный seed проверяет admin и отправляет только missing-only записи без изменения существующих', async () => {
  const known = new Set(['restaurants/aurum-noir']);
  const expectedEntries = seedDocuments().filter(({ path }) => {
    const [collection] = path.split('/');
    return path !== 'settings/catalogVersion' && !['wines', 'reviews'].includes(collection);
  }).length;
  let count = 0;
  const context = {
    emulated: true,
    auth: { currentUser: { uid: 'owner' } },
    db: { app: { options: { projectId: 'demo-aurum-table' } } },
    dbSdk: {
      doc: (_db, ...parts) => parts.join('/'),
      getDocFromServer: async () => ({
        exists: () => true,
        data: () => ({ role: 'admin', blocked: false }),
      }),
    },
  };
  const service = {
    save: async (collection, id, _data, options) => {
      assert.equal(options.createOnly, true);
      const key = `${collection}/${id}`;
      if (known.has(key)) return { skipped: true };
      known.add(key);
      count++;
      return {};
    },
  };
  const first = await seedDemo({ getContext: async () => context, service, hostname: 'localhost' });
  assert.equal(first.count, expectedEntries - 1);
  assert.equal(first.skipped, 1);
  const second = await seedDemo({
    getContext: async () => context,
    service,
    hostname: 'localhost',
  });
  assert.equal(second.count, 0);
  assert.equal(second.skipped, expectedEntries);
  assert.equal(count, expectedEntries - 1);
  context.dbSdk.getDocFromServer = async () => ({
    exists: () => true,
    data: () => ({ role: 'customer' }),
  });
  await assert.rejects(
    seedDemo({ getContext: async () => context, service, hostname: 'localhost' }),
    { code: 'admin/permission' },
  );
});
