import assert from 'node:assert/strict';
import test from 'node:test';
import { seedDocuments, dishes, restaurants } from '../seed/seed-data.js';
import {
  EDITOR_FIELDS,
  normalizeCatalogRecord,
  newRecord,
  validateImageUrl,
} from '../js/admin/catalog-model.js';
import { createCatalogService } from '../js/admin/catalog.js';
import { compressAdminImage, uploadAdminImage, UPLOAD_LIMITS } from '../js/admin/cloudinary.js';
import messages from '../js/i18n/ru.js';
import fieldMessages from '../js/i18n/admin-fields-ru.js';

test('Редакторы совместимы со всеми документами демо и имеют русские подписи', () => {
  for (const item of seedDocuments().filter((item) => {
    const [collection] = item.path.split('/');
    return item.path !== 'settings/catalogVersion' && !['wines', 'reviews'].includes(collection);
  })) {
    const [collection, id] = item.path.split('/');
    assert.doesNotThrow(() => normalizeCatalogRecord(collection, id, item.data), item.path);
  }
  assert.equal(seedDocuments().filter((item) => item.path.startsWith('wines/')).length, 13);
  for (const fields of Object.values(EDITOR_FIELDS))
    for (const field of fields) {
      assert.ok(fieldMessages[field.labelKey], field.labelKey);
      for (const option of field.options || [])
        assert.ok(messages[option.labelKey] || fieldMessages[option.labelKey], option.labelKey);
    }
});
test('Модель отклоняет подмену типов/опций, неизвестные поля, внешние картинки и конфликтующий раздел', () => {
  const dish = dishes.find((value) => value.id === 'noir-wagyu');
  for (const patch of [
    { price: -1 },
    { price: 1.5 },
    { price: Infinity },
    { dailyLimit: 0, soldToday: 1 },
    { isSignature: 'true' },
    { allergensReviewed: false },
    { options: [{ id: 'extra', name: 'Дополнение', price: -1 }] },
    {
      options: Array.from({ length: 4 }, (_, index) => ({
        id: `x${index}`,
        name: 'Дополнение',
        price: 1,
      })),
    },
    { nutrition: { ...dish.nutrition, code: 'script' } },
    { allergens: ['unknown'] },
    { dietary: ['vegan', 'vegan'] },
    { image: 'javascript:alert(1)' },
    { imagePublicId: '../forbidden' },
    { coverPublicId: 'unexpected' },
    { role: 'admin' },
  ])
    assert.throws(() => normalizeCatalogRecord('dishes', dish.id, { ...dish, ...patch }), {
      code: 'admin/validation',
    });
  assert.throws(() =>
    normalizeCatalogRecord('categories', 'wrong', {
      restaurantId: 'aurum-noir',
      section: 'mains',
      order: 0,
    }),
  );
  assert.equal(
    normalizeCatalogRecord('categories', 'aurum-noir-mains', {
      restaurantId: 'aurum-noir',
      section: 'mains',
      order: 0,
    }).archived,
    false,
  );
  assert.equal(validateImageUrl('/assets/img/plate-1.svg'), '/assets/img/plate-1.svg');
  assert.equal(
    validateImageUrl('https://res.cloudinary.com/aurum/image/upload/v1/photo.webp', 'aurum'),
    'https://res.cloudinary.com/aurum/image/upload/v1/photo.webp',
  );
  for (const url of [
    'https://evil.test/picture.webp',
    '//res.cloudinary.com/aurum/image/upload/p.webp',
    'https://res.cloudinary.com/other/image/upload/p.webp',
    'https://res.cloudinary.com/aurum/image/upload/p.svg',
    'https://res.cloudinary.com/aurum/image/upload/p.webp?track=1',
    '/assets/img/../secret.png',
  ])
    assert.throws(() => validateImageUrl(url, 'aurum'));
});

function fixture(role = 'admin') {
  let clock = 1000;
  const records = new Map([
      ['users/actor', { role, blocked: false, restaurantId: 'aurum-noir' }],
      ['settings/catalogVersion', { version: 'old' }],
      ...restaurants.map(({ id, ...data }) => [`restaurants/${id}`, data]),
      ...dishes.map(({ id, ...data }) => [`dishes/${id}`, data]),
    ]),
    commits = [];
  const snapshot = (path) => ({
    id: path.split('/').at(-1),
    exists: () => records.has(path),
    data: () => records.get(path),
  });
  const context = {
    auth: { currentUser: { uid: 'actor' } },
    db: {},
    dbSdk: {
      doc: (_db, ...parts) => parts.join('/'),
      getDocFromServer: async (path) => snapshot(path),
      serverTimestamp: () => {
        const value = ++clock;
        return { toMillis: () => value };
      },
      runTransaction: async (_db, callback) => {
        const writes = [];
        const result = await callback({
          get: async (path) => snapshot(path),
          set: (path, data) => writes.push([path, data]),
        });
        for (const [path, data] of writes) records.set(path, data);
        commits.push(writes);
        return result;
      },
    },
  };
  return { records, commits, service: createCatalogService(async () => context) };
}
test('Сохранение атомарно связывает документ, аудит и версию; устаревший редактор не перезаписывает цену', async () => {
  const { service, records, commits } = fixture();
  const dish = dishes.find((value) => value.id === 'noir-wagyu');
  const saved = await service.save(
    'dishes',
    dish.id,
    { ...dish, price: 45000 },
    { expectedUpdatedAt: null, expectedVersion: 'old' },
  );
  const operations = commits[0];
  assert.equal(operations.length, 3);
  const stamp = records.get('settings/catalogVersion');
  assert.equal(stamp.version, saved.lastOperationId);
  const audit = records.get(`auditLog/${saved.lastOperationId}`);
  assert.equal(audit.target, `dishes/${dish.id}`);
  assert.equal(audit.actorId, 'actor');
  assert.equal(audit.action, 'catalog.save');
  await assert.rejects(
    service.save('dishes', dish.id, { ...dish, price: 46000 }, { expectedUpdatedAt: null }),
    { code: 'admin/conflict' },
  );
  assert.equal(records.get(`dishes/${dish.id}`).price, 45000);
  const archived = await service.archive('dishes', dish.id, { expectedUpdatedAt: saved.updatedAt });
  assert.equal(archived.available, false);
  assert.equal(records.get(`auditLog/${archived.lastOperationId}`).action, 'catalog.archive');
});
test('Менеджер не меняет чужое меню, родителя и счётчик порций; повтор seed не пишет аудит', async () => {
  const { service, commits } = fixture('manager');
  const own = dishes.find((value) => value.restaurantId === 'aurum-noir'),
    foreign = dishes.find((value) => value.restaurantId === 'kintsugi-atelier');
  await assert.rejects(service.save('dishes', foreign.id, foreign), { code: 'admin/forbidden' });
  await assert.rejects(service.save('dishes', own.id, { ...own, soldToday: 1 }), {
    code: 'admin/forbidden',
  });
  await assert.rejects(service.save('restaurants', 'aurum-noir', restaurants[0]), {
    code: 'admin/forbidden',
  });
  const skipped = await service.save('dishes', own.id, own, { createOnly: true });
  assert.equal(skipped.skipped, true);
  assert.equal(commits.at(-1).length, 0);
  const admin = fixture().service;
  await assert.rejects(admin.save('dishes', own.id, { ...own, restaurantId: 'kintsugi-atelier' }), {
    code: 'admin/forbidden',
  });
  const customer = fixture('customer').service;
  await assert.rejects(customer.get('dishes', own.id), { code: 'admin/forbidden' });
});

function imageDeps({ size = 1000, invalidOutput = false } = {}) {
  const dimensions = [],
    bitmap = {
      width: 4000,
      height: 2000,
      closed: false,
      close() {
        this.closed = true;
      },
    };
  const createCanvas = () => {
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect() {},
        drawImage() {
          dimensions.push([canvas.width, canvas.height]);
        },
      }),
      toBlob(callback, type) {
        callback(new Blob([new Uint8Array(size)], { type: invalidOutput ? 'image/png' : type }));
      },
    };
    return canvas;
  };
  return { bitmap, dimensions, decode: async () => bitmap, createCanvas };
}
test('Фото сжимается до WebP и 1600px, метаданные исходника не передаются; плохие типы и размеры отклоняются', async () => {
  const file = new File(['photo'], 'private-name.jpg', { type: 'image/jpeg' }),
    deps = imageDeps();
  const output = await compressAdminImage(file, deps);
  assert.equal(output.type, 'image/webp');
  assert.ok(output.size <= UPLOAD_LIMITS.outputBytes);
  assert.deepEqual(deps.dimensions[0], [1600, 800]);
  assert.equal(deps.bitmap.closed, true);
  await assert.rejects(
    compressAdminImage(new File(['<svg/>'], 'image.svg', { type: 'image/svg+xml' }), deps),
    { code: 'admin/upload-type' },
  );
  await assert.rejects(
    compressAdminImage({ type: 'image/png', size: UPLOAD_LIMITS.sourceBytes + 1 }, deps),
    { code: 'admin/upload-size' },
  );
  await assert.rejects(compressAdminImage(file, imageDeps({ invalidOutput: true })), {
    code: 'admin/upload-failed',
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(compressAdminImage(file, { ...deps, signal: controller.signal }), {
    code: 'admin/upload-aborted',
  });
});
test('Unsigned upload использует только файл/пресет, проверяет ответ и прогресс; реальные запросы заменены XHR-моком', async () => {
  const configuration = { cloudName: 'aurum', unsignedUploadPreset: 'unsigned_preset' },
    file = new File(['photo'], 'private-name.jpg', { type: 'image/jpeg' }),
    deps = imageDeps(),
    progress = [];
  let sent, endpoint;
  const xhrFactory = () => ({
    upload: {},
    status: 200,
    responseText: JSON.stringify({
      secure_url: 'https://res.cloudinary.com/aurum/image/upload/v1/photo.webp',
      public_id: 'folder/photo',
    }),
    open(method, url) {
      assert.equal(method, 'POST');
      endpoint = url;
    },
    send(form) {
      sent = form;
      this.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 });
      queueMicrotask(() => this.onload());
    },
    abort() {
      this.onabort();
    },
  });
  const result = await uploadAdminImage(file, {
    configuration,
    ...deps,
    xhrFactory,
    onProgress: (value) => progress.push(value),
  });
  assert.equal(endpoint, 'https://api.cloudinary.com/v1_1/aurum/image/upload');
  assert.deepEqual([...sent.keys()], ['file', 'upload_preset']);
  assert.equal(sent.get('file').name, 'image.webp');
  assert.equal(sent.get('upload_preset'), 'unsigned_preset');
  assert.deepEqual(progress, [0, 50, 100]);
  assert.equal(result.public_id, 'folder/photo');
  await assert.rejects(
    uploadAdminImage(file, {
      configuration: { cloudName: '', unsignedUploadPreset: '' },
      ...deps,
      xhrFactory,
    }),
    { code: 'admin/cloudinary-config' },
  );
  await assert.rejects(
    uploadAdminImage(file, {
      configuration,
      ...deps,
      xhrFactory: () => ({
        ...xhrFactory(),
        responseText: JSON.stringify({
          secure_url: 'https://evil.test/track.webp',
          public_id: 'x',
        }),
      }),
    }),
    { code: 'admin/upload-failed' },
  );
});
test('Создание имеет безопасные значения по умолчанию, действительные настройки и срок промокода', () => {
  const settings = normalizeCatalogRecord('settings', 'ordering', newRecord('settings'));
  assert.equal(settings.utcOffsetMinutes, 300);
  for (const patch of [
    { paymentMethods: [] },
    { paymentMethods: ['online'] },
    { openMinute: 721 },
    { zone: { south: 90, north: 80, west: 76, east: 77 } },
    { center: { lat: 0, lng: 0 } },
    { preorderDays: 100 },
  ])
    assert.throws(() => normalizeCatalogRecord('settings', 'ordering', { ...settings, ...patch }));
  assert.throws(() => normalizeCatalogRecord('promos', 'bad code', newRecord('promos')));
  assert.throws(() =>
    normalizeCatalogRecord('promos', 'FIRST10', {
      ...newRecord('promos'),
      startsAt: '2028-01-01',
      expiresAt: '2027-01-01',
    }),
  );
});
