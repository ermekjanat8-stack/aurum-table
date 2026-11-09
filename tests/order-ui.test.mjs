import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { DEFAULT_ORDERING, localDay } from '../js/order-model.js';
import { restaurants, dishes } from '../seed/seed-data.js';

async function mount(page, search = '') {
  const dom = new JSDOM(await readFile(new URL(`../${page}.html`, import.meta.url), 'utf8'), {
    url: `http://127.0.0.1:5560/${page}.html${search}`,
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
  return {
    dom,
    document: dom.window.document,
    cleanup() {
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      dom.window.close();
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    },
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const session = {
  user: { uid: 'owner' },
  profile: { name: 'Гость', phone: '+77012345678', bonusPoints: 0 },
};
function storeFixture() {
  return {
    snapshot: () => ({
      uid: 'owner',
      status: 'synced',
      items: [{ dishId: 'noir-wagyu', optionIndex: -1, quantity: 1, note: '' }],
      selected: ['noir-wagyu:-1'],
    }),
    subscribe(callback) {
      callback();
      return () => {};
    },
    acceptOrder() {},
  };
}

test('Оформление блокирует повторную отправку и поля, сохраняет один intent при повторе после ошибки', async () => {
  const context = await mount('checkout');
  try {
    const { initCheckout } = await import('../js/checkout-page.js');
    const requests = [];
    let fail;
    initCheckout({
      store: storeFixture(),
      auth: {
        observe(next) {
          next(session);
          return () => {};
        },
      },
      repository: { load: async () => ({ restaurants, dishes }) },
      service: {
        policy: async () => DEFAULT_ORDERING,
        createOrder: async (request) => {
          requests.push(request);
          return new Promise((_, reject) => {
            fail = reject;
          });
        },
      },
    });
    await tick();
    const form = context.document.querySelector('.checkout-form');
    assert.ok(form);
    for (const [name, value] of Object.entries({
      street: 'Демо улица',
      house: '1',
      lat: '43.2389',
      lng: '76.945',
      deliveryMode: 'slot',
      date: localDay(Date.now() + 86400000),
      time: '14:00',
    }))
      form.elements[name].value = value;
    form.elements.deliveryMode.dispatchEvent(new context.dom.window.Event('change'));
    const submit = () =>
      form.dispatchEvent(
        new context.dom.window.Event('submit', { bubbles: true, cancelable: true }),
      );
    submit();
    submit();
    assert.equal(requests.length, 1);
    assert.equal(form.elements.street.disabled, true);
    fail(new Error('Network'));
    await tick();
    assert.equal(form.elements.street.disabled, false);
    submit();
    assert.equal(requests.length, 2);
    assert.equal(requests[0].id, requests[1].id);
    assert.equal(requests[0].expectedTotal, 44500);
    fail(new Error('Network'));
    await tick();
    assert.ok(context.document.querySelector('[role="alert"]').textContent.length);
  } finally {
    context.cleanup();
  }
});

test('Выход из аккаунта убирает адрес из оформления, недоступная карта оставляет ручные координаты', async () => {
  const context = await mount('checkout');
  try {
    const { initCheckout } = await import('../js/checkout-page.js');
    let observe;
    initCheckout({
      store: storeFixture(),
      auth: {
        observe(next) {
          observe = next;
          next(session);
          return () => {};
        },
      },
      repository: { load: async () => ({ restaurants, dishes }) },
      service: { policy: async () => DEFAULT_ORDERING },
    });
    await tick();
    context.document.querySelector('[name="street"]').value = 'Личный адрес';
    const mapButton = [...context.document.querySelectorAll('button')].find((button) =>
      button.textContent.includes('Показать карту'),
    );
    mapButton.click();
    context.document
      .querySelector('script[src*="leaflet"]')
      .dispatchEvent(new context.dom.window.Event('error'));
    await tick();
    assert.equal(mapButton.disabled, false);
    assert.ok(context.document.querySelector('[name="lat"]'));
    observe({ user: null, profile: null });
    assert.equal(context.document.querySelector('[name="street"]'), null);
    assert.ok(context.document.querySelector('a[href="/login.html?next=checkout"]'));
  } finally {
    context.cleanup();
  }
});

test('Отслеживание слушает один заказ, безопасно выводит сообщения и освобождает подписку при выходе', async () => {
  const context = await mount('order-tracking', '?id=11111111-1111-4111-8111-111111111111');
  try {
    const { initTracking } = await import('../js/tracking-page.js');
    let observe,
      update,
      disconnected,
      stops = 0,
      watches = 0;
    initTracking({
      auth: {
        observe(next) {
          observe = next;
          next(session);
          return () => {};
        },
      },
      service: {
        policy: async () => DEFAULT_ORDERING,
        watchOrder(_id, next, failure) {
          watches++;
          update = next;
          disconnected = failure;
          return () => {
            stops++;
          };
        },
        messages: async () => ({
          items: [{ id: 'one', senderType: 'staff', text: '<img src=x onerror=alert(1)>' }],
          hasMore: false,
        }),
      },
    });
    const value = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Гость',
      phone: '+77012345678',
      address: { street: 'Демо улица', house: '1', coords: DEFAULT_ORDERING.center },
      status: 'new',
      deliveryMode: 'asap',
      etaMinutes: 55,
      paymentStatus: 'unpaid',
      items: [{ name: 'Блюдо', quantity: 1, note: '', restaurantId: 'aurum-noir' }],
      groups: [{ name: 'Aurum Noir', restaurantId: 'aurum-noir' }],
      subtotal: 42000,
      deliveryFee: 2500,
      discount: 0,
      extras: 0,
      tip: 0,
      total: 44500,
    };
    update(value);
    await tick();
    assert.equal(watches, 1);
    assert.equal(context.document.querySelector('.support-messages img'), null);
    assert.match(context.document.querySelector('.support-messages').textContent, /<img/);
    update({ ...value, status: 'preparing' });
    assert.equal(context.document.querySelector('[aria-current="step"]').textContent, 'Готовится');
    update({ ...value, status: 'cancelled', cancelReason: '<img src=x onerror=alert(1)>' });
    assert.match(
      context.document.querySelector('[data-tracking-root]').textContent,
      /Причина отмены: <img/,
    );
    assert.equal(context.document.querySelector('[data-tracking-root] img'), null);
    update({ ...value, status: 'delivered', bonusAwarded: 445 });
    assert.match(
      context.document.querySelector('[data-tracking-root]').textContent,
      /начислено баллов: 445/,
    );
    disconnected(new Error('Permission denied'));
    assert.equal(context.document.querySelector('.order-number'), null);
    assert.equal(context.document.querySelector('.support-messages'), null);
    assert.equal(context.document.querySelector('.delivery-map-wrapper'), null);
    observe({ user: null, profile: null });
    assert.equal(stops, 1);
    assert.equal(context.document.querySelector('.order-number'), null);
    assert.equal(context.document.querySelector('.support-messages'), null);
  } finally {
    context.cleanup();
  }
});
