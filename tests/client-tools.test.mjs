import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeFavoriteKeys,
  toggleFavoriteKey,
  normalizeCompareIds,
  toggleCompareId,
  pickMatches,
  returningWishlistItems,
  wishlistSnapshot,
} from '../js/client-tools-model.js';

test('Гостевое избранное нормализуется, не дублируется и ограничено двадцатью записями', () => {
  assert.deepEqual(normalizeFavoriteKeys(['dish:a', 'dish:a', 'bad:', 'restaurant:b']), [
    'dish:a',
    'restaurant:b',
  ]);
  assert.deepEqual(toggleFavoriteKey(['dish:a'], 'dish:a'), []);
  assert.throws(
    () =>
      toggleFavoriteKey(
        Array.from({ length: 20 }, (_, index) => `dish:${index}`),
        'dish:new',
      ),
    /favorite-limit/,
  );
});

test('Сравнение хранит не более трёх разных блюд', () => {
  assert.deepEqual(normalizeCompareIds(['a', 'a', 'b', '', 'c', 'd']), ['a', 'b', 'c']);
  assert.deepEqual(toggleCompareId(['a', 'b'], 'b'), ['a']);
  assert.throws(() => toggleCompareId(['a', 'b', 'c'], 'd'), /compare-limit/);
});

test('Подбор исключает недоступные, аллергенные и неподходящие по диете блюда', () => {
  const catalog = {
    restaurants: [
      {
        id: 'r1',
        name: 'A',
        active: true,
        cuisine: 'plant',
        acceptsChefHome: true,
        acceptsReservations: false,
        stars: 2,
      },
      {
        id: 'r2',
        name: 'B',
        active: true,
        cuisine: 'european',
        acceptsChefHome: false,
        acceptsReservations: true,
        stars: 3,
      },
    ],
    dishes: [
      {
        id: 'safe',
        restaurantId: 'r1',
        available: true,
        dailyLimit: 5,
        soldToday: 0,
        price: 9000,
        dietary: ['vegan'],
        allergens: [],
        seasons: [],
        tags: [],
        isSignature: true,
      },
      {
        id: 'allergen',
        restaurantId: 'r1',
        available: true,
        dailyLimit: 5,
        soldToday: 0,
        price: 8000,
        dietary: ['vegan'],
        allergens: ['nuts'],
        seasons: [],
        tags: [],
        isSignature: false,
      },
      {
        id: 'sold-out',
        restaurantId: 'r2',
        available: true,
        dailyLimit: 1,
        soldToday: 1,
        price: 8000,
        dietary: ['vegan'],
        allergens: [],
        seasons: [],
        tags: [],
        isSignature: false,
      },
    ],
  };
  const result = pickMatches(catalog, {
    budget: 15000,
    diet: 'vegan',
    allergens: ['nuts'],
    format: 'chefHome',
  });
  assert.deepEqual(
    result.dishes.map((dish) => dish.id),
    ['safe'],
  );
  assert.deepEqual(
    result.restaurants.map((restaurant) => restaurant.id),
    ['r1'],
  );
});

test('Сигналы списка желаний появляются только при возвращении доступности или сезона', () => {
  const dish = { id: 'dish-a', available: true, dailyLimit: 4, soldToday: 0, seasons: ['winter'] };
  const old = [{ id: 'dish-a', available: true, remaining: 0, seasonal: false }];
  assert.deepEqual(returningWishlistItems(old, [dish], 'winter'), [
    { type: 'dish_available', entityId: 'dish-a' },
    { type: 'dish_seasonal', entityId: 'dish-a' },
  ]);
  assert.deepEqual(wishlistSnapshot([dish], 'winter'), [
    { id: 'dish-a', available: true, remaining: 4, seasonal: true },
  ]);
});
