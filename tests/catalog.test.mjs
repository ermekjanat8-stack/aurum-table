import assert from 'node:assert/strict';
import test from 'node:test';
import { doc, setDoc } from 'firebase/firestore';
import { restaurants, dishes, chefs, categories, seedDocuments } from '../seed/seed-data.js';
import { seedEmulator, assertSeedTarget } from '../scripts/seed-emulator.mjs';
import {
  createCatalogRepository,
  createFirestoreCatalogSource,
  filterCatalog,
  searchSuggestions,
  currentSeason,
} from '../js/catalog.js';
import { CONFIG } from '../js/config.js';
import { newClient, projectId, firestoreHost } from './emulator-helpers.mjs';

const data = { restaurants, dishes, chefs, categories };
const memory = () => {
  const map = new Map();
  return {
    getItem: (key) => map.get(key),
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
};

test('Фильтры совпадают на одном блюде, поиск учитывает название и ингредиенты, сортировка стабильна', () => {
  const result = filterCatalog(data, {
    q: 'МИНДАЛЬ',
    diet: 'vegan',
    allergens: ['gluten'],
    sort: 'delivery',
  });
  assert.deepEqual(
    result.map((item) => item.id),
    ['nomad-garden'],
  );
  assert.equal(result[0].matches[0].id, 'garden-beet');
  assert.ok(filterCatalog(data, { stars: '2', chefHome: true }).length > 0);
  assert.deepEqual(
    filterCatalog(data, { delivery: '45', reservations: true, sort: 'delivery' }).map(
      (item) => item.id,
    ),
    ['bistro-lumiere', 'nomad-garden', 'kintsugi-atelier'],
  );
  assert.deepEqual(
    filterCatalog(data, {
      cuisine: 'plant',
      price: '1',
      diet: 'vegan',
      allergens: ['nuts', 'gluten', 'sesame'],
    })[0].matches.map((item) => item.id),
    ['garden-tomato', 'garden-pumpkin', 'garden-sorbet'],
  );
  assert.equal(searchSuggestions(data, 'wagyu').length, 0);
  assert.equal(searchSuggestions(data, 'ВАГЮ')[0].id, 'noir-wagyu');
  assert.equal(searchSuggestions(data, 'a').length, 0);
  assert.equal(currentSeason(new Date('2026-11-30T20:00:00Z')), 'winter');
});

test('Кэш проверяет версию, TTL и область проекта; не скрывает изменение версии или устаревшие данные', async () => {
  let clock = 1000,
    version = '1',
    pages = 0,
    versions = 0,
    offline = false,
    failPages = false;
  const storage = memory();
  const source = {
    scope: async () => 'demo-cache',
    version: async () => {
      versions++;
      if (offline) throw new Error('Offline');
      return version;
    },
    page: async (collection, id) => {
      pages++;
      if (failPages) throw new Error('Failed');
      return {
        items: data[collection].filter(
          (item) => collection === 'restaurants' || item.restaurantId === id,
        ),
        hasMore: false,
      };
    },
  };
  const repository = createCatalogRepository({ source, storage: () => storage, now: () => clock });
  const first = await repository.load();
  assert.equal(first.cached, false);
  const expectedPages = 1 + restaurants.length * 3;
  assert.equal(pages, expectedPages);
  await repository.load();
  assert.equal(pages, expectedPages);
  assert.equal(versions, 2);
  offline = true;
  assert.equal((await repository.load()).offline, true);
  clock += CONFIG.catalog.cacheTtlMs;
  await assert.rejects(repository.load(), /Offline/);
  offline = false;
  await repository.load();
  assert.equal(pages, expectedPages * 2);
  version = '2';
  failPages = true;
  await assert.rejects(repository.load(), /Failed/);
  offline = true;
  await assert.rejects(repository.load(), /Offline/);
  offline = false;
  failPages = false;
  await repository.load();
  assert.equal(pages, expectedPages * 3 + 1);
  source.scope = async () => 'another-project';
  await repository.load();
  assert.equal(pages, expectedPages * 4 + 1);
});

test('Запросы ограничены курсором и бюджетом; отказ localStorage не мешает каталогу', async () => {
  const calls = [];
  const source = {
    scope: async () => 'bounded',
    version: async () => '1',
    page: async (collection, id, cursor, size) => {
      calls.push({ collection, cursor, size });
      if (collection !== 'restaurants') return { items: [], hasMore: false };
      const start = Number(cursor) || 0;
      return {
        items: Array.from({ length: size }, (_, index) => ({ id: `r${start + index}` })),
        hasMore: true,
        cursor: start + size,
      };
    },
  };
  const repository = createCatalogRepository({
    source,
    maxDocuments: 26,
    storage: () => {
      throw new Error('Denied');
    },
  });
  const [result, duplicate] = await Promise.all([repository.load(), repository.load()]);
  assert.equal(result, duplicate);
  assert.equal(result.truncated, true);
  assert.equal(result.restaurants.length, 26);
  assert.deepEqual(
    calls.map(({ cursor, size }) => [cursor, size]),
    [
      [null, 24],
      [24, 2],
    ],
  );
});

test('Seed безопасен, идемпотентен и читается анонимным SDK через настоящие Rules с курсорами', async () => {
  assert.throws(() => assertSeedTarget('production', firestoreHost));
  assert.throws(() => assertSeedTarget(projectId, 'example.com:8080'));
  const seeded = await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
  assert.equal(seeded.count, seedDocuments().length);
  assert.ok(seeded.count <= 400);
  const missingDocument = `http://${firestoreHost}/v1/projects/${projectId}/databases/(default)/documents/reviews/review-noir-evening`;
  const deleted = await fetch(missingDocument, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer owner' },
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await seedEmulator({ projectId, host: firestoreHost }), {
    skipped: false,
    count: 1,
  });
  assert.equal((await seedEmulator({ projectId, host: firestoreHost })).skipped, true);
  const client = await newClient('catalog-reader');
  try {
    const source = createFirestoreCatalogSource(async () => client);
    const firstPage = await source.page('dishes', 'aurum-noir', null, 3);
    const secondPage = await source.page('dishes', 'aurum-noir', firstPage.cursor, 3);
    assert.equal(firstPage.items.length, 3);
    assert.equal(secondPage.items.length, 3);
    assert.ok(
      !secondPage.items.some((item) => firstPage.items.some((previous) => previous.id === item.id)),
    );
    const repository = createCatalogRepository({ source, storage: () => memory() });
    const catalog = await repository.load();
    assert.equal(catalog.restaurants.length, 9);
    assert.equal(catalog.dishes.length, 72);
    assert.equal(catalog.chefs.length, 9);
    assert.ok(catalog.dishes.every((dish) => dish.allergens && dish.ingredients && dish.finish));
    await assert.rejects(
      setDoc(doc(client.db, 'dishes', 'noir-wagyu'), { price: 1 }, { merge: true }),
    );
  } finally {
    await client.cleanup();
  }
});
