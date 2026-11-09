import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { restaurants, dishes, chefs } from '../seed/seed-data.js';
import { CONFIG } from '../js/config.js';

async function mount(
  page,
  search = '',
  repository = { load: async () => ({ restaurants, dishes, chefs }) },
) {
  const dom = new JSDOM(await readFile(new URL(`../${page}.html`, import.meta.url), 'utf8'), {
    url: `http://127.0.0.1:${CONFIG.emulators.hostingPort}/${page}.html${search}`,
    pretendToBeVisual: true,
  });
  const properties = new Map();
  for (const key of [
    'window',
    'document',
    'HTMLElement',
    'HTMLDialogElement',
    'FormData',
    'location',
    'history',
    'localStorage',
    'navigator',
  ]) {
    properties.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value: dom.window[key],
      configurable: true,
      writable: true,
    });
  }
  properties.set('matchMedia', Object.getOwnPropertyDescriptor(globalThis, 'matchMedia'));
  globalThis.matchMedia = () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new dom.window.Event('close'));
  };
  const { applyTranslations } = await import('../js/i18n.js');
  const { initModals } = await import('../js/modal.js');
  const { initCatalogPage } = await import('../js/catalog-page.js');
  applyTranslations();
  initModals();
  const ready = initCatalogPage(repository);
  return {
    dom,
    document: dom.window.document,
    ready,
    cleanup() {
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      dom.window.close();
      for (const [key, descriptor] of properties) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

test('Каталог восстанавливает фильтры URL, обновляет результаты и подсказки с клавиатуры, сбрасывает выбор', async () => {
  const context = await mount('restaurants', '?stars=2');
  try {
    await context.ready;
    const document = context.document;
    assert.equal(document.querySelectorAll('.restaurant-card').length, 4);
    assert.match(document.querySelector('.restaurant-card h3').textContent, /Kintsugi/);
    document.querySelector('form').reset();
    assert.equal(document.querySelectorAll('.restaurant-card').length, 6);
    await flush();
    assert.equal(document.querySelectorAll('.restaurant-card').length, 6);
    const input = document.querySelector('[role="combobox"]');
    input.value = 'вагю';
    input.dispatchEvent(new context.dom.window.Event('input', { bubbles: true }));
    assert.equal(document.querySelectorAll('.restaurant-card').length, 1);
    assert.equal(input.getAttribute('aria-expanded'), 'true');
    assert.ok(new URL(context.dom.window.location.href).searchParams.get('q') === 'вагю');
    input.dispatchEvent(
      new context.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    assert.equal(input.getAttribute('aria-activedescendant'), 'suggestion-0');
    input.dispatchEvent(
      new context.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    input.value = 'ничего подобного';
    input.dispatchEvent(new context.dom.window.Event('input', { bubbles: true }));
    assert.equal(document.querySelectorAll('.restaurant-card').length, 0);
    document.querySelector('.catalog-state button').click();
    await flush();
    assert.equal(document.querySelectorAll('.restaurant-card').length, 6);
  } finally {
    context.cleanup();
  }
});

test('Deep link открывает блюдо, безопасно выводит текст и пересчитывает дополнения; закрытие сохраняет ресторан', async () => {
  const unsafeDish = { ...dishes[2], name: '<img src=x onerror=alert(1)>' };
  const context = await mount('restaurant', '?id=aurum-noir&dish=noir-wagyu', {
    load: async () => ({
      restaurants,
      dishes: dishes.map((dish) => (dish.id === unsafeDish.id ? unsafeDish : dish)),
      chefs,
    }),
  });
  try {
    await context.ready;
    const document = context.document;
    const dialog = document.querySelector('dialog');
    assert.equal(dialog.open, true);
    assert.equal(document.activeElement.id, 'dish-title');
    assert.equal(document.querySelector('#dish-title').textContent, unsafeDish.name);
    assert.equal(document.querySelector('#dish-title img'), null);
    const before = document.querySelector('.dish-total').textContent;
    const option = dialog.querySelector('input[data-price="2000"]');
    option.checked = true;
    option.dispatchEvent(new context.dom.window.Event('change'));
    assert.notEqual(document.querySelector('.dish-total').textContent, before);
    assert.match(document.querySelector('.dish-total').textContent, /44/);
    dialog.querySelector('[data-close-dialog]').click();
    assert.equal(dialog.open, false);
    assert.equal(context.dom.window.location.search, '?id=aurum-noir');
    const trigger = document.querySelector('.dish-cover');
    trigger.click();
    assert.equal(dialog.open, true);
    assert.ok(context.dom.window.location.search.includes('dish='));
    context.dom.window.history.back();
    await flush();
    assert.equal(dialog.open, false);
    assert.equal(document.activeElement, trigger);
  } finally {
    context.cleanup();
  }
});

test('Скелетон снимается после ответа; ошибка имеет рабочий повтор, неизвестный ресторан — ссылку назад', async () => {
  let finish;
  const waiting = new Promise((resolve) => {
    finish = resolve;
  });
  let calls = 0;
  const context = await mount('restaurants', '', {
    load: async () => {
      calls++;
      if (calls === 1) {
        await waiting;
        throw new Error('Offline');
      }
      return { restaurants, dishes, chefs };
    },
  });
  try {
    assert.equal(
      context.document.querySelector('[data-catalog-root]').getAttribute('aria-busy'),
      'true',
    );
    finish();
    await context.ready;
    assert.ok(context.document.querySelector('.catalog-state button'));
    context.document.querySelector('.catalog-state button').click();
    await flush();
    assert.equal(context.document.querySelectorAll('.restaurant-card').length, 6);
    assert.equal(
      context.document.querySelector('[data-catalog-root]').hasAttribute('aria-busy'),
      false,
    );
  } finally {
    context.cleanup();
  }
  const missing = await mount('restaurant', '?id=missing');
  try {
    await missing.ready;
    assert.equal(
      missing.document.querySelector('.catalog-state a').getAttribute('href'),
      '/restaurants.html',
    );
  } finally {
    missing.cleanup();
  }
});

test('Видео не загружается при reduced motion; на desktop загружается только в видимой карточке по наведению и освобождается', async () => {
  const context = await mount('restaurants');
  try {
    await context.ready;
    const { attachVideoCover } = await import('../js/catalog-media.js');
    const container = context.document.createElement('a');
    context.document.body.append(container);
    assert.equal(container.querySelector('video'), null);
    attachVideoCover(container, '/assets/video/cover.webm');
    assert.equal(container.querySelector('video'), null);
    globalThis.matchMedia = (query) => ({
      matches: query.includes('900'),
      addEventListener() {},
      removeEventListener() {},
    });
    let observerCallback;
    context.dom.window.IntersectionObserver = class {
      constructor(callback) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    };
    Object.defineProperty(context.document, 'hasFocus', { value: () => true });
    let plays = 0,
      pauses = 0;
    context.dom.window.HTMLMediaElement.prototype.play = function () {
      plays++;
      return Promise.resolve();
    };
    context.dom.window.HTMLMediaElement.prototype.pause = function () {
      pauses++;
    };
    context.dom.window.HTMLMediaElement.prototype.load = function () {};
    const dispose = attachVideoCover(container, '/assets/video/cover.webm');
    const video = container.querySelector('video');
    assert.ok(video);
    assert.equal(video.getAttribute('src'), null);
    observerCallback([{ isIntersecting: true }]);
    assert.equal(video.getAttribute('src'), null);
    container.dispatchEvent(new context.dom.window.Event('pointerenter'));
    assert.equal(video.getAttribute('src'), '/assets/video/cover.webm');
    assert.equal(plays, 1);
    observerCallback([{ isIntersecting: false }]);
    assert.ok(pauses > 0);
    dispose();
    assert.equal(container.querySelector('video'), null);
  } finally {
    context.cleanup();
  }
});
