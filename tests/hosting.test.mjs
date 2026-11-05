import assert from 'node:assert/strict';
import test from 'node:test';

// Только loopback: этот набор никогда не выполняет запросы к production.
const origin = 'http://127.0.0.1:5000';

test('Hosting отдаёт стартовую страницу и ES-модули', async () => {
  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /type="module" src="\/js\/foundation.js"/);
  for (const path of [
    '/js/foundation.js',
    '/js/config.js',
    '/js/i18n/ru.js',
    '/css/foundation.css',
  ]) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 200, path);
    assert.ok((await response.text()).length > 0, path);
  }
});

test('Hosting присылает заголовки безопасности без inline-скриптов и eval', async () => {
  const response = await fetch(`${origin}/`);
  const csp = response.headers.get('content-security-policy');
  assert.ok(csp);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.ok(response.headers.get('permissions-policy'));
});

test('Документы проекта, настройки, тесты и зависимости недоступны по HTTP', async () => {
  for (const path of [
    '/PROMPT.md',
    '/ZERO_COST_PATCH.md',
    '/AGENTS.md',
    '/README.md',
    '/package.json',
    '/package-lock.json',
    '/firebase.json',
    '/firestore.rules',
    '/scripts/prepare-hosting.mjs',
    '/tests/hosting.test.mjs',
    '/node_modules/eslint/package.json',
  ]) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 404, path);
  }
});

test('Неизвестный адрес возвращает настоящую 404, без SPA-перенаправления', async () => {
  const response = await fetch(`${origin}/missing-page`);
  assert.equal(response.status, 404);
  assert.match(await response.text(), /data-page="404"/);
});
