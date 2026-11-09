import assert from 'node:assert/strict';
import test from 'node:test';
import { currentSeason } from '../js/catalog.js';
import { newRecord, normalizeCatalogRecord } from '../js/admin/catalog-model.js';
import { articles, seedDocuments, chefs, dishes } from '../seed/seed-data.js';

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

test('Демо seed содержит 3 опубликованные статьи и связанное фирменное блюдо у каждого шефа', () => {
  assert.equal(articles.length, 3);
  assert.ok(
    articles.every((article) => article.status === 'published' && article.slug === article.id),
  );
  assert.ok(
    chefs.every((chef) =>
      chef.signatureDishIds.some((id) => dishes.some((dish) => dish.id === id)),
    ),
  );
  assert.equal(seedDocuments().filter((item) => item.path.startsWith('articles/')).length, 3);
  assert.ok(seedDocuments().length <= 400);
});
