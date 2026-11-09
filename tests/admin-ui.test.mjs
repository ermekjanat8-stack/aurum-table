import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { restaurants, dishes } from '../seed/seed-data.js';
import { DEFAULT_ORDERING } from '../js/order-model.js';
const tick = () => new Promise((resolve) => setImmediate(resolve));
const user = { uid: 'staff' },
  profile = (role = 'admin') => ({
    uid: 'staff',
    role,
    blocked: false,
    name: 'Сотрудник',
    restaurantId: 'aurum-noir',
  });
const page = (items = []) => ({ items, cursor: null, hasMore: false });
async function mount() {
  const dom = new JSDOM(await readFile(new URL('../admin/index.html', import.meta.url), 'utf8'), {
    url: 'http://localhost:5560/admin/index.html',
    pretendToBeVisual: true,
  });
  const originals = new Map();
  for (const name of [
    'window',
    'document',
    'HTMLElement',
    'HTMLDialogElement',
    'FormData',
    'location',
    'history',
    'localStorage',
    'sessionStorage',
  ]) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      value: dom.window[name],
      configurable: true,
      writable: true,
    });
  }
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new dom.window.Event('close'));
  };
  return {
    dom,
    document: dom.window.document,
    cleanup() {
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      dom.window.close();
      for (const [name, value] of originals) {
        if (value) Object.defineProperty(globalThis, name, value);
        else delete globalThis[name];
      }
    },
  };
}
const click = (root, text) => {
  const button = [...root.querySelectorAll('button')].find((item) => item.textContent === text);
  assert.ok(button, `Missing button ${text}`);
  button.click();
  return button;
};
const navigate = async (context, key) => {
  context.document.querySelector(`.admin-sidebar a[href="?section=${key}"]`).click();
  await tick();
};
const submit = (context, form) =>
  form.dispatchEvent(new context.dom.window.Event('submit', { bubbles: true, cancelable: true }));
const basicService = () => ({
  dashboard: async () => ({ items: [], totals: {} }),
  list: async () => page(),
  watchActive: (_filters, next) => {
    next(page());
    return () => {};
  },
});
const basicCatalog = () => ({ list: async () => page(), get: async () => DEFAULT_ORDERING });

test('Админка закрыта гостю и клиенту; менеджер видит только свои разделы', async () => {
  const context = await mount();
  try {
    const { initAdminPage } = await import('../js/admin/page.js');
    let observe,
      calls = 0;
    initAdminPage({
      auth: {
        observe(next) {
          observe = next;
          next({ user: null, profile: null });
          return () => {};
        },
      },
      service: {
        watchActive(filters, next) {
          calls++;
          assert.equal(filters.restaurantId, 'aurum-noir');
          next(page());
          return () => {};
        },
      },
      catalog: basicCatalog(),
    });
    assert.ok(context.document.querySelector('a[href="/login.html"]'));
    assert.equal(calls, 0);
    observe({ user, profile: profile('customer') });
    assert.match(
      context.document.querySelector('[data-admin-root]').textContent,
      /доступен сотрудникам/,
    );
    assert.equal(calls, 0);
    observe({ user, profile: profile('manager') });
    assert.equal(calls, 1);
    assert.deepEqual(
      [...context.document.querySelectorAll('.admin-sidebar a')].map((item) => item.textContent),
      ['Заказы', 'Меню', 'Категории', 'Брони'],
    );
  } finally {
    context.cleanup();
  }
});
test('Единственная подписка заказов снимается при переходе и выходе; старый ответ не раскрывает данные', async () => {
  const context = await mount();
  try {
    const { initAdminPage } = await import('../js/admin/page.js');
    let observe,
      next,
      stops = 0;
    initAdminPage({
      auth: {
        observe(callback) {
          observe = callback;
          callback({ user, profile: profile() });
          return () => {};
        },
      },
      service: {
        ...basicService(),
        watchActive(_filters, callback) {
          next = callback;
          return () => {
            stops++;
          };
        },
      },
      catalog: basicCatalog(),
    });
    await tick();
    await navigate(context, 'orders');
    next(
      page([
        {
          id: 'own',
          status: 'new',
          total: 100,
          groups: [{ name: '<img src=x onerror=alert(1)>' }],
        },
      ]),
    );
    assert.equal(context.document.querySelector('.admin-row img'), null);
    assert.match(context.document.querySelector('.admin-row').textContent, /<img/);
    await navigate(context, 'restaurants');
    assert.equal(stops, 1);
    await navigate(context, 'orders');
    observe({ user: null, profile: null });
    assert.equal(stops, 2);
    next(page([{ id: 'private-late', status: 'new', total: 200, groups: [] }]));
    assert.doesNotMatch(
      context.document.querySelector('[data-admin-root]').textContent,
      /private-late/,
    );
  } finally {
    context.cleanup();
  }
});
test('Редактор меню создаёт структурированные дополнения и передаёт защиту от перезаписи', async () => {
  const context = await mount();
  try {
    const { initAdminPage } = await import('../js/admin/page.js');
    let saved;
    initAdminPage({
      auth: {
        observe(next) {
          next({ user, profile: profile() });
          return () => {};
        },
      },
      service: basicService(),
      catalog: {
        ...basicCatalog(),
        save: async (...args) => {
          saved = args;
        },
      },
    });
    await tick();
    await navigate(context, 'dishes');
    click(context.document, 'Добавить');
    const form = context.document.querySelector('.admin-editor form');
    form.elements.recordId.value = 'new-test-dish';
    form.elements.name.value = 'Новое блюдо';
    form.elements.restaurantId.value = 'aurum-noir';
    assert.equal(form.elements.image.type, 'text');
    click(form, 'Добавить вариант');
    const row = form.querySelector('.admin-repeater-row');
    row.querySelector('input[type=text]').value = 'Трюфель';
    row.querySelector('input[type=number]').value = '2000';
    submit(context, form);
    await tick();
    assert.equal(saved[0], 'dishes');
    assert.equal(saved[1], 'new-test-dish');
    assert.equal(saved[2].options[0].name, 'Трюфель');
    assert.equal(saved[2].options[0].price, 2000);
    assert.equal(saved[3].expectedExists, false);
    assert.equal(saved[2].restaurantId, 'aurum-noir');
  } finally {
    context.cleanup();
  }
});
test('Категория получает канонический ID, поля чужого ресторана недоступны менеджеру', async () => {
  const context = await mount();
  try {
    const { initAdminPage } = await import('../js/admin/page.js');
    let saved;
    initAdminPage({
      auth: {
        observe(next) {
          next({ user, profile: profile('manager') });
          return () => {};
        },
      },
      service: basicService(),
      catalog: {
        ...basicCatalog(),
        save: async (...args) => {
          saved = args;
        },
      },
    });
    await tick();
    await navigate(context, 'categories');
    click(context.document, 'Добавить');
    const form = context.document.querySelector('.admin-editor form');
    assert.equal(form.elements.restaurantId.readOnly, true);
    form.elements.section.value = 'desserts';
    form.elements.section.dispatchEvent(new context.dom.window.Event('change'));
    assert.equal(form.elements.recordId.value, 'aurum-noir-desserts');
    submit(context, form);
    await tick();
    assert.equal(saved[1], 'aurum-noir-desserts');
  } finally {
    context.cleanup();
  }
});
test('Оплата требует отдельного подтверждения точной суммы; переписка выводится безопасно', async () => {
  const context = await mount();
  try {
    const { initAdminPage } = await import('../js/admin/page.js');
    let next,
      paid = false,
      calls = 0;
    const order = {
      id: '11111111-1111-4111-8111-111111111111',
      status: 'new',
      paymentStatus: 'unpaid',
      total: 44500,
      subtotal: 42000,
      deliveryFee: 2500,
      discount: 0,
      extras: 0,
      tip: 0,
      userId: 'customer',
      groups: [{ name: restaurants[0].name }],
      items: [{ name: dishes[0].name, quantity: 1, unitPrice: 42000, note: 'Соус отдельно' }],
      name: 'Гость',
      phone: '+77012345678',
      address: { street: 'Демо улица', house: '10', comment: '' },
    };
    initAdminPage({
      auth: {
        observe(callback) {
          callback({ user, profile: profile('operator') });
          return () => {};
        },
      },
      service: {
        ...basicService(),
        watchActive(_filters, callback) {
          next = callback;
          return () => {};
        },
        details: async () => ({ ...order, paymentStatus: paid ? 'paid' : 'unpaid' }),
        messages: async () => page([{ senderType: 'customer', text: '<script>alert(1)</script>' }]),
        confirmPayment: async (input) => {
          calls++;
          assert.equal(input.id, order.id);
          assert.equal(input.amount, 44500);
          paid = true;
        },
      },
      catalog: basicCatalog(),
    });
    next(page([order]));
    click(context.document, 'Открыть заказ');
    await tick();
    assert.equal(context.document.querySelector('.admin-support script'), null);
    assert.match(context.document.querySelector('.admin-support').textContent, /<script>/);
    const paidButton = [...context.document.querySelectorAll('button')].find(
      (item) => item.textContent === 'Подтвердить получение оплаты',
    );
    submit(context, paidButton.closest('form'));
    assert.equal(calls, 0);
    assert.ok(context.document.querySelector('dialog[open]'));
    click(context.document.querySelector('dialog'), 'Подтвердить');
    await tick();
    await tick();
    assert.equal(calls, 1);
    assert.equal(
      [...context.document.querySelectorAll('button')].some(
        (item) => item.textContent === 'Подтвердить получение оплаты',
      ),
      false,
    );
  } finally {
    context.cleanup();
  }
});
test('Справочник курьеров сохраняет только рабочие данные существующей учётной записи после подтверждения', async () => {
  const context = await mount();
  try {
    const { initAdminPage } = await import('../js/admin/page.js');
    let saved;
    initAdminPage({
      auth: {
        observe(next) {
          next({ user, profile: profile() });
          return () => {};
        },
      },
      service: {
        ...basicService(),
        saveCourier: async (value) => {
          saved = value;
        },
      },
      catalog: basicCatalog(),
    });
    await tick();
    await navigate(context, 'couriers');
    click(context.document, 'Добавить');
    const form = context.document.querySelector('.admin-editor form');
    form.elements.uid.value = 'courier-uid';
    form.elements.name.value = 'Курьер Демо';
    form.elements.phone.value = '+77012345678';
    submit(context, form);
    assert.equal(saved, undefined);
    click(context.document.querySelector('dialog'), 'Подтвердить');
    await tick();
    assert.deepEqual(saved, {
      uid: 'courier-uid',
      name: 'Курьер Демо',
      phone: '+77012345678',
      active: true,
    });
  } finally {
    context.cleanup();
  }
});

test('Закрытие страницы очищает приватные представления, CSV защищает формулы и кавычки', async () => {
  const context = await mount();
  try {
    const { initAdminPage, csvText } = await import('../js/admin/page.js');
    initAdminPage({
      auth: {
        observe(next) {
          next({ user, profile: profile() });
          return () => {};
        },
      },
      service: basicService(),
      catalog: basicCatalog(),
    });
    await tick();
    assert.ok(context.document.querySelector('.admin-sidebar'));
    context.dom.window.dispatchEvent(new context.dom.window.Event('pagehide'));
    assert.equal(context.document.querySelector('[data-admin-root]').children.length, 0);
    const csv = csvText(
      [{ name: '=HYPERLINK("x")', phone: '+77012345678' }],
      [
        { key: 'name', label: 'Имя' },
        { key: 'phone', label: 'Телефон' },
      ],
    );
    assert.ok(csv.startsWith('\uFEFF'));
    assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
    assert.match(csv, /"'\+77012345678"/);
  } finally {
    context.cleanup();
  }
});
