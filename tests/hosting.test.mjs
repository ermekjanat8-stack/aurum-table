import assert from 'node:assert/strict';
import test from 'node:test';
import messages from '../js/i18n/ru.js';

// Только loopback: этот набор никогда не выполняет запросы к production.
const origin = process.env.TEST_HOSTING_ORIGIN || 'http://127.0.0.1:15000';
if (new URL(origin).hostname !== '127.0.0.1')
  throw new Error('Tests require a loopback Hosting Emulator');

test('Hosting отдаёт стартовую страницу и ES-модули', async () => {
  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /type="module" src="\/js\/app.js"/);
  for (const path of [
    '/js/app.js',
    '/design.html',
    '/js/ui.js',
    '/js/three-bg.js',
    '/css/tokens.css',
    '/css/components.css',
    '/assets/fonts/jost-cyrillic-300-normal.woff2',
    '/js/config.js',
    '/js/i18n/ru.js',
    '/css/base.css',
    '/manifest.json',
    '/sw.js',
    '/offline.html',
    '/legal/privacy.html',
    '/legal/terms.html',
    '/legal/cookies.html',
    '/legal/delivery.html',
    '/css/legal.css',
    '/js/platform.js',
    '/js/i18n/kk.js',
    '/js/i18n/en.js',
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

test('Robots.txt закрывает приватные разделы, а demo-хост не публикует sitemap с вымышленным доменом', async () => {
  const robots = await fetch(`${origin}/robots.txt`);
  assert.equal(robots.status, 200);
  const rules = await robots.text();
  assert.match(rules, /Disallow: \/admin\//);
  assert.match(rules, /Disallow: \/account\.html/);
  assert.doesNotMatch(rules, /Sitemap:/);
  assert.equal((await fetch(`${origin}/sitemap.xml`)).status, 404);
});

test('Локальные ссылки HTML, CSS и ES-модулей не ведут к отсутствующим ресурсам', async () => {
  const pending = [
    '/',
    '/design.html',
    '/404.html',
    '/login.html',
    '/register.html',
    '/reset-password.html',
    '/restaurants.html',
    '/restaurant.html',
    '/cart.html',
    '/checkout.html',
    '/order-tracking.html',
    '/account.html',
    '/admin/index.html',
    '/reserve.html',
    '/gold-club.html',
    '/gift-cards.html',
    '/journal.html',
    '/article.html',
    '/chef.html',
    '/compare.html',
    '/wishlist.html',
    '/smart-pick.html',
    '/offline.html',
    '/legal/privacy.html',
    '/legal/terms.html',
    '/legal/cookies.html',
    '/legal/delivery.html',
  ];
  const checked = new Set();
  while (pending.length) {
    const path = pending.pop();
    if (checked.has(path)) continue;
    checked.add(path);
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, path === '/404.html' ? 404 : 200, path);
    const type = response.headers.get('content-type') || '';
    if (!/html|css|javascript/.test(type)) continue;
    const source = await response.text();
    const references = type.includes('html')
      ? [...source.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1])
      : type.includes('css')
        ? [...source.matchAll(/url\(['"]?([^)'"\s]+)/g)].map((match) => match[1])
        : [...source.matchAll(/(?:from\s*|import\s*\()(['"])([^'"]+)\1/g)].map((match) => match[2]);
    for (const reference of references) {
      if (reference.startsWith('#')) continue;
      const url = new URL(reference, `${origin}${path}`);
      if (url.origin === origin) pending.push(url.pathname);
    }
  }
  assert.ok(checked.size >= 25, `Checked ${checked.size} resources`);
});

test('Тексты, подписи контролов и alt в HTML имеют русские переводы', async () => {
  for (const path of [
    '/',
    '/design.html',
    '/404.html',
    '/login.html',
    '/register.html',
    '/reset-password.html',
    '/restaurants.html',
    '/restaurant.html',
    '/cart.html',
    '/checkout.html',
    '/order-tracking.html',
    '/account.html',
    '/admin/index.html',
    '/reserve.html',
    '/gold-club.html',
    '/gift-cards.html',
    '/journal.html',
    '/article.html',
    '/chef.html',
    '/compare.html',
    '/wishlist.html',
    '/smart-pick.html',
    '/legal/privacy.html',
    '/legal/terms.html',
    '/legal/cookies.html',
    '/legal/delivery.html',
  ]) {
    const source = await (await fetch(`${origin}${path}`)).text();
    for (const [, key] of source.matchAll(/data-i18n(?:-label|-alt)?="([^"]+)"/g)) {
      assert.equal(typeof messages[key], 'string', `${path}: ${key}`);
      assert.ok(messages[key].trim().length, `${path}: empty ${key}`);
    }
  }
});
