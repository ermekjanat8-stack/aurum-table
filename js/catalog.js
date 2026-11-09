import { CONFIG } from './config.js';
import { getFirebase } from './firebase-config.js';

export const DIETS = ['vegan', 'vegetarian', 'halal', 'glutenFree', 'lactoseFree'];
export const ALLERGENS = [
  'gluten',
  'nuts',
  'peanuts',
  'milk',
  'eggs',
  'fish',
  'shellfish',
  'soy',
  'sesame',
];
export const SECTIONS = ['appetizers', 'mains', 'desserts', 'tasting'];
export const CUISINES = [
  'european',
  'japanese',
  'plant',
  'kazakh',
  'french',
  'italian',
  'steppe',
  'persian',
  'bistro',
];
export const isDishAvailable = (dish) =>
  dish.available &&
  Number.isInteger(dish.dailyLimit) &&
  Number.isInteger(dish.soldToday) &&
  dish.soldToday < dish.dailyLimit;
export const messageKey = (prefix, code) => `${prefix}${code[0].toUpperCase()}${code.slice(1)}`;
export const normalizeSearch = (value) =>
  String(value)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('ru')
    .replaceAll('ё', 'е')
    .trim();
export function currentSeason(date = new Date(), manualSeason = 'auto') {
  if (['winter', 'spring', 'summer', 'autumn'].includes(manualSeason)) return manualSeason;
  const month = Number(
    new Intl.DateTimeFormat('en', { month: 'numeric', timeZone: CONFIG.timeZone }).format(date),
  );
  return ['winter', 'spring', 'summer', 'autumn'][Math.floor((month % 12) / 3)];
}

function textMatches(value, query) {
  return normalizeSearch(value).includes(query);
}

export function filterCatalog(catalog, filters = {}) {
  const query = normalizeSearch(filters.q || '');
  const excluded = filters.allergens || [];
  const dietary = filters.diet || '';
  const matchingDishes = catalog.dishes.filter(
    (dish) =>
      isDishAvailable(dish) &&
      (!dietary || dish.dietary?.includes(dietary)) &&
      !excluded.some((allergen) => dish.allergens?.includes(allergen)),
  );
  const results = catalog.restaurants
    .filter((restaurant) => {
      if (filters.stars && restaurant.stars !== Number(filters.stars)) return false;
      if (filters.cuisine && restaurant.cuisine !== filters.cuisine) return false;
      if (filters.price && restaurant.priceLevel !== Number(filters.price)) return false;
      if (filters.delivery && restaurant.deliveryMinutes > Number(filters.delivery)) return false;
      if (filters.reservations && !restaurant.acceptsReservations) return false;
      if (filters.chefHome && !restaurant.acceptsChefHome) return false;
      const restaurantMatches = !query || textMatches(restaurant.name, query);
      const dishes = matchingDishes.filter(
        (dish) =>
          dish.restaurantId === restaurant.id &&
          (restaurantMatches ||
            textMatches(`${dish.name} ${dish.ingredients?.join(' ') || ''}`, query)),
      );
      return dishes.length > 0;
    })
    .map((restaurant) => {
      const restaurantMatches = !query || textMatches(restaurant.name, query);
      return {
        ...restaurant,
        matches: matchingDishes.filter(
          (dish) =>
            dish.restaurantId === restaurant.id &&
            (restaurantMatches ||
              textMatches(`${dish.name} ${dish.ingredients?.join(' ') || ''}`, query)),
        ),
      };
    });
  const sorters = {
    stars: (a, b) => b.stars - a.stars,
    rating: (a, b) => b.rating - a.rating,
    delivery: (a, b) => a.deliveryMinutes - b.deliveryMinutes,
  };
  return results.sort(
    (a, b) =>
      (sorters[filters.sort] || sorters.stars)(a, b) ||
      a.order - b.order ||
      a.id.localeCompare(b.id),
  );
}

export function searchSuggestions(catalog, value) {
  const query = normalizeSearch(value);
  if (query.length < 2) return [];
  return [
    ...catalog.restaurants
      .filter((restaurant) => textMatches(restaurant.name, query))
      .map(({ id, name }) => ({ id, name, type: 'restaurant' })),
    ...catalog.dishes
      .filter(
        (dish) =>
          isDishAvailable(dish) &&
          textMatches(`${dish.name} ${dish.ingredients?.join(' ') || ''}`, query),
      )
      .map(({ id, name, restaurantId }) => ({ id, name, restaurantId, type: 'dish' })),
  ].slice(0, 7);
}

export function createFirestoreCatalogSource(getContext = getFirebase) {
  return {
    async scope() {
      return (await getContext()).db.app.options.projectId;
    },
    async version() {
      const { db, dbSdk } = await getContext();
      const snapshot = await dbSdk.getDocFromServer(dbSdk.doc(db, 'settings', 'catalogVersion'));
      const version = snapshot.exists() ? snapshot.data().version : null;
      if (typeof version !== 'string' && typeof version !== 'number')
        throw new Error('Missing catalog version');
      return String(version);
    },
    async page(collection, restaurantId, cursor, pageSize) {
      const { db, dbSdk } = await getContext();
      const clauses = [
        collection === 'restaurants'
          ? dbSdk.where('active', '==', true)
          : dbSdk.where('restaurantId', '==', restaurantId),
        dbSdk.orderBy(dbSdk.documentId()),
        dbSdk.limit(pageSize),
      ];
      if (cursor) clauses.push(dbSdk.startAfter(cursor));
      const snapshot = await dbSdk.getDocsFromServer(
        dbSdk.query(dbSdk.collection(db, collection), ...clauses),
      );
      return {
        items: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })),
        cursor: snapshot.docs.at(-1) || null,
        hasMore: snapshot.size === pageSize,
      };
    },
  };
}

function validCatalog(value) {
  return (
    value &&
    ['restaurants', 'dishes', 'chefs', 'categories'].every(
      (key) =>
        Array.isArray(value[key]) &&
        value[key].every((item) => item && typeof item.id === 'string'),
    )
  );
}

export function createCatalogRepository({
  source = createFirestoreCatalogSource(),
  storage = () => globalThis.localStorage,
  now = Date.now,
  maxDocuments = CONFIG.catalog.maxDocuments,
} = {}) {
  let pending;
  const invalidatedVersions = new Set();
  return {
    load() {
      if (pending) return pending;
      pending = load().finally(() => {
        pending = null;
      });
      return pending;
    },
  };
  async function load() {
    const key = `aurum:catalog:v1:${await source.scope()}`;
    let cached;
    try {
      cached = JSON.parse(storage()?.getItem(key) || 'null');
    } catch {
      /* localStorage может быть отключён. */
    }
    const age = now() - cached?.savedAt;
    const fresh =
      validCatalog(cached?.data) &&
      age >= 0 &&
      age < CONFIG.catalog.cacheTtlMs &&
      !invalidatedVersions.has(`${key}:${cached.version}`);
    let version;
    try {
      version = await source.version();
    } catch (error) {
      if (fresh) return { ...cached.data, offline: true, cached: true };
      throw error;
    }
    if (fresh && cached.version === version)
      return { ...cached.data, cached: true, offline: false };
    if (cached && cached.version !== version) {
      invalidatedVersions.add(`${key}:${cached.version}`);
      try {
        storage()?.removeItem(key);
      } catch {
        /* Отказ хранилища не возвращает старую версию в текущую сессию. */
      }
    }
    const data = { restaurants: [], dishes: [], chefs: [], categories: [], truncated: false };
    let remaining = maxDocuments;
    async function read(collection, restaurantId) {
      let cursor = null;
      do {
        if (remaining <= 0) {
          data.truncated = true;
          return;
        }
        const page = await source.page(
          collection,
          restaurantId,
          cursor,
          Math.min(CONFIG.catalog.pageSize, remaining),
        );
        data[collection].push(...page.items);
        remaining -= page.items.length;
        if (!page.hasMore) return;
        if (!page.items.length) throw new Error('Empty catalog cursor page');
        if (!page.cursor || page.cursor === cursor) throw new Error('Invalid catalog cursor');
        cursor = page.cursor;
      } while (remaining >= 0);
    }
    await read('restaurants');
    for (const restaurant of data.restaurants) {
      await read('dishes', restaurant.id);
      await read('chefs', restaurant.id);
      await read('categories', restaurant.id);
    }
    // Архив раздела скрывает его блюда во всех подборках, не меняя складские документы.
    data.dishes = data.dishes.filter((dish) => {
      const categories = data.categories.filter(
        (value) => value.restaurantId === dish.restaurantId,
      );
      return (
        !categories.length ||
        categories.some((value) => !value.archived && value.section === dish.section)
      );
    });
    data.chefs = data.chefs.filter((chef) => !chef.archived);
    data.categories = data.categories.filter((value) => !value.archived);
    for (const collection of ['restaurants', 'dishes'])
      data[collection].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    // Частичный снимок не попадает в постоянный кэш.
    if (!data.truncated) {
      try {
        storage()?.setItem(key, JSON.stringify({ version, savedAt: now(), data }));
      } catch {
        /* Кэш в localStorage необязателен. */
      }
    }
    return { ...data, cached: false, offline: false };
  }
}

export const catalogRepository = createCatalogRepository();
