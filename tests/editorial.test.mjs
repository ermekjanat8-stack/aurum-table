import assert from 'node:assert/strict';
import test from 'node:test';
import { currentSeason } from '../js/catalog.js';
import { newRecord, normalizeCatalogRecord } from '../js/admin/catalog-model.js';
import {
  articles,
  seedDocuments,
  chefs,
  dishes,
  restaurants,
  reviews,
  wines,
} from '../seed/seed-data.js';

test('Сезон можно переопределить вручную, автоматический выбор учитывает время Алматы', () => {
  const date = new Date('2026-07-01T12:00:00Z');
  assert.equal(currentSeason(date), 'summer');
  assert.equal(currentSeason(date, 'winter'), 'winter');
  assert.equal(currentSeason(date, 'auto'), 'summer');
});

test('Публикации имеют slug, ограниченный текст и валидный статус', () => {
  const record = normalizeCatalogRecord('articles', 'slow-evening', {
    ...newRecord('articles'),
    title: 'Медленный вечер',
    excerpt: 'Короткая подводка.',
    body: '<p>Текст этой заметки достаточно длинный для редакторской проверки.</p>',
    author: 'Редакция',
    publishedAt: new Date('2026-10-01T10:00:00Z'),
    status: 'published',
  });
  assert.equal(record.slug, 'slow-evening');
  assert.equal(record.status, 'published');
  assert.throws(() => normalizeCatalogRecord('articles', 'Wrong Slug', record));
  assert.throws(() =>
    normalizeCatalogRecord('articles', 'slow-evening', { ...record, status: 'public' }),
  );
});

test('Демо seed содержит 4 длинные опубликованные статьи и связанное фирменное блюдо у каждого шефа', () => {
  assert.equal(articles.length, 4);
  assert.equal(restaurants.length, 9);
  assert.equal(dishes.length, 72);
  assert.equal(chefs.length, 9);
  assert.ok(
    restaurants.every(
      (restaurant) => dishes.filter((dish) => dish.restaurantId === restaurant.id).length === 8,
    ),
  );
  assert.ok(
    restaurants.every((restaurant) => {
      const [minimum, maximum] =
        restaurant.stars === 3
          ? [12000, 45000]
          : restaurant.stars === 2
            ? [8000, 28000]
            : [4500, 15000];
      return dishes
        .filter((dish) => dish.restaurantId === restaurant.id)
        .every((dish) => dish.price >= minimum && dish.price <= maximum);
    }),
  );
  assert.equal(reviews.length, 6);
  assert.equal(wines.filter((wine) => wine.type !== 'nonAlcoholicPairing').length, 9);
  assert.equal(wines.filter((wine) => wine.type === 'nonAlcoholicPairing').length, 4);
  assert.ok(
    restaurants.every((restaurant) =>
      dishes
        .filter((dish) => dish.restaurantId === restaurant.id)
        .every((dish) => dish.pairingWineIds.every((id) => wines.some((wine) => wine.id === id))),
    ),
  );
  assert.deepEqual(
    ['FIRST10', 'SARYARQA15', 'SILK20'],
    seedDocuments()
      .filter((item) => item.path.startsWith('promos/'))
      .map((item) => item.path.split('/')[1])
      .sort(),
  );
  assert.equal(seedDocuments().length, 154);
  assert.ok(
    articles.every(
      (article) =>
        article.status === 'published' &&
        article.slug === article.id &&
        article.body
          .replace(/<[^>]+>/gu, ' ')
          .trim()
          .split(' ')
          .filter(Boolean).length >= 600,
    ),
  );
  assert.ok(
    chefs.every((chef) =>
      chef.signatureDishIds.some((id) => dishes.some((dish) => dish.id === id)),
    ),
  );
  assert.equal(seedDocuments().filter((item) => item.path.startsWith('articles/')).length, 4);
  assert.ok(seedDocuments().length <= 400);
});
