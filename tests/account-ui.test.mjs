import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { createCartStore } from '../js/cart.js';
import { dietaryWarnings } from '../js/account-model.js';
import { restaurants, dishes } from '../seed/seed-data.js';
import { DEFAULT_ORDERING } from '../js/order-model.js';
const tick = () => new Promise((resolve) => setImmediate(resolve));
const profile = () => ({
  uid: 'owner',
  name: 'Гость',
  phone: '+77012345678',
  role: 'customer',
  bonusPoints: 120,
  membershipTier: 'none',
  favorites: [],
  addresses: [],
  dietaryRestrictions: [],
});
const user = {
  uid: 'owner',
  email: 'guest@example.test',
  providerData: [{ providerId: 'password' }],
};
async function mount(page = 'account') {
  const dom = new JSDOM(await readFile(new URL(`../${page}.html`, import.meta.url), 'utf8'), {
    url: `http://localhost:5560/${page}.html`,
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
    'MutationObserver',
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
      for (const [name, value] of originals) {
        if (value) Object.defineProperty(globalThis, name, value);
        else delete globalThis[name];
      }
    },
  };
}
const submit = (context, form) =>
  form.dispatchEvent(new context.dom.window.Event('submit', { bubbles: true, cancelable: true }));
const button = (root, text) =>
  [...root.querySelectorAll('button')].find((value) => value.textContent === text);

test('Избранное отражает профиль в новых карточках и игнорирует запоздалый результат после выхода', async () => {
  const context = await mount();
  try {
    const { initFavorites } = await import('../js/favorites-ui.js');
    let observe,
      finish,
      calls = 0;
    initFavorites({
      auth: {
        observe(next) {
          observe = next;
          next({ user, profile: profile() });
          return () => {};
        },
      },
      service: {
        toggleFavorite: () => {
          calls++;
          return new Promise((resolve) => {
            finish = resolve;
          });
        },
      },
    });
    const favorite = context.document.createElement('button');
    favorite.dataset.favoriteKey = 'dish:noir-wagyu';
    const second = context.document.createElement('button');
    second.dataset.favoriteKey = 'dish:kintsugi-eel';
    context.document.body.append(favorite, second);
    await tick();
    assert.equal(favorite.getAttribute('aria-pressed'), 'false');
    favorite.click();
    assert.equal(second.disabled, true);
    second.click();
    assert.equal(calls, 1);
    observe({ user: null, profile: null });
    finish({ ...profile(), favorites: ['dish:noir-wagyu'] });
    await tick();
    assert.equal(favorite.getAttribute('aria-pressed'), 'false');
    assert.equal(favorite.textContent, 'В избранное');
  } finally {
    context.cleanup();
  }
});

test('Кабинет требует входа, блокирует двойное сохранение и очищает личные данные при выходе', async () => {
  const context = await mount();
  try {
    const { initAccountPage } = await import('../js/account-page.js');
    let observe,
      resolve,
      calls = 0;
    initAccountPage({
      auth: {
        observe(next) {
          observe = next;
          next({ user: null, profile: null });
          return () => {};
        },
      },
      service: {
        saveProfile: async () => {
          calls++;
          return new Promise((done) => {
            resolve = done;
          });
        },
      },
    });
    assert.ok(context.document.querySelector('a[href="/login.html?next=account"]'));
    observe({ user, profile: profile() });
    const form = context.document.querySelector('#accountProfile form');
    form.elements.name.value = 'Новое Имя';
    submit(context, form);
    submit(context, form);
    assert.equal(calls, 1);
    assert.equal(form.elements.name.disabled, true);
    observe({ user: null, profile: null });
    resolve({ ...profile(), name: 'Чужое запоздалое имя' });
    await tick();
    assert.equal(context.document.querySelector('[name="name"]'), null);
    assert.doesNotMatch(
      context.document.querySelector('[data-account-root]').textContent,
      /запоздалое/,
    );
    observe({ user, profile: profile() });
    assert.ok(context.document.querySelector('[name="name"]'));
    context.dom.window.dispatchEvent(new context.dom.window.Event('pagehide'));
    assert.equal(context.document.querySelector('[name="name"]'), null);
  } finally {
    context.cleanup();
  }
});
test('Адрес сохраняется и редактируется с тем же ID; ошибка карты оставляет ручной ввод', async () => {
  const context = await mount();
  try {
    const { initAccountPage } = await import('../js/account-page.js');
    let saved;
    const value = profile();
    initAccountPage({
      auth: {
        observe(next) {
          next({ user, profile: value });
          return () => {};
        },
      },
      service: {
        policy: async () => DEFAULT_ORDERING,
        saveAddress: async (input) => {
          saved = input;
          return { ...value, addresses: [input] };
        },
      },
    });
    button(context.document, 'Добавить адрес').click();
    await tick();
    button(context.document.querySelector('.account-address-map'), 'Показать карту').click();
    context.document
      .querySelector('script[src*="leaflet"]')
      .dispatchEvent(new context.dom.window.Event('error'));
    await tick();
    let form = context.document.querySelector('.account-address-form');
    for (const [key, val] of Object.entries({
      label: 'Дом',
      street: 'Демо улица',
      house: '10',
      lat: '43.2389',
      lng: '76.945',
    }))
      form.elements[key].value = val;
    submit(context, form);
    await tick();
    assert.equal(saved.coords.lat, '43.2389');
    const id = saved.id;
    assert.match(context.document.querySelector('.account-address').textContent, /По умолчанию/);
    button(context.document, 'Редактировать').click();
    await tick();
    form = context.document.querySelector('.account-address-form');
    form.elements.label.value = 'Новый дом';
    submit(context, form);
    await tick();
    assert.equal(saved.id, id);
    assert.equal(context.document.querySelectorAll('.account-address').length, 1);
    assert.match(context.document.querySelector('.account-address').textContent, /Новый дом/);
  } finally {
    context.cleanup();
  }
});

test('История выводит XSS как текст и не возвращает данные после выхода во время загрузки', async () => {
  const context = await mount();
  try {
    const { initAccountPage } = await import('../js/account-page.js');
    let observe,
      resolve,
      first = true;
    initAccountPage({
      auth: {
        observe(next) {
          observe = next;
          next({ user, profile: profile() });
          return () => {};
        },
      },
      service: {
        orders: async () => {
          if (first) {
            first = false;
            return {
              items: [
                { id: 'first', groups: [{ name: '<img src=x onerror=alert(1)>' }], total: 1 },
              ],
              cursor: 'cursor',
              hasMore: true,
            };
          }
          return new Promise((done) => {
            resolve = done;
          });
        },
      },
    });
    button(context.document, 'Показать историю').click();
    await tick();
    assert.equal(context.document.querySelector('[data-account-root] img'), null);
    assert.match(context.document.querySelector('.account-order').textContent, /<img/);
    button(context.document, 'Ещё заказы').click();
    observe({ user: null, profile: null });
    resolve({
      items: [{ id: 'private', groups: [{ name: '<img src=x onerror=alert(1)>' }], total: 1 }],
      hasMore: false,
    });
    await tick();
    assert.equal(context.document.querySelector('.account-order'), null);
    assert.equal(context.document.querySelector('[data-account-root] img'), null);
  } finally {
    context.cleanup();
  }
});
test('Сохранённый адрес выбирается в checkout, ограничения питания видны, новый адрес очищает прежние поля', async () => {
  const context = await mount('checkout');
  try {
    const { initCheckout } = await import('../js/checkout-page.js');
    const value = {
      ...profile(),
      addresses: [
        {
          id: 'home',
          label: 'Дом',
          street: 'Демо проспект',
          house: '10',
          apartment: '2',
          entrance: '1',
          floor: '3',
          comment: 'Личный комментарий',
          coords: DEFAULT_ORDERING.center,
        },
      ],
      dietaryRestrictions: ['diet:vegan'],
    };
    const snapshot = {
      uid: 'owner',
      status: 'synced',
      items: [{ dishId: 'noir-wagyu', optionIndex: -1, quantity: 1, note: '' }],
      selected: ['noir-wagyu:-1'],
    };
    initCheckout({
      auth: {
        observe(next) {
          next({ user, profile: value });
          return () => {};
        },
      },
      store: {
        snapshot: () => snapshot,
        subscribe(next) {
          next();
          return () => {};
        },
      },
      repository: { load: async () => ({ restaurants, dishes }) },
      service: { policy: async () => DEFAULT_ORDERING },
    });
    await tick();
    const form = context.document.querySelector('form');
    assert.equal(form.elements.street.value, 'Демо проспект');
    assert.equal(form.elements.lat.value, String(DEFAULT_ORDERING.center.lat));
    assert.match(form.textContent, /проверьте ограничение/);
    form.elements.savedAddress.value = '';
    form.elements.savedAddress.dispatchEvent(new context.dom.window.Event('change'));
    assert.equal(form.elements.street.value, '');
    assert.equal(form.elements.lat.value, '');
    assert.equal(form.elements.comment.value, '');
  } finally {
    context.cleanup();
  }
});
test('Повтор добавляет корзину целиком или не меняет её при переполнении; предупреждения соответствуют профилю', () => {
  const memory = new Map(),
    store = createCartStore({
      storage: () => ({
        getItem: (key) => memory.get(key),
        setItem: (key, value) => memory.set(key, value),
      }),
    });
  const line = (id) => ({ dishId: id, optionIndex: -1, quantity: 1, note: '' });
  for (let index = 0; index < 7; index++) store.add(line(`dish-${index}`));
  assert.throws(() => store.addMany([line('extra-a'), line('extra-b')]));
  assert.equal(store.snapshot().items.length, 7);
  store.addMany([line('dish-0')]);
  assert.equal(store.snapshot().items[0].quantity, 2);
  const warnings = dietaryWarnings([line('noir-wagyu')], { restaurants, dishes }, ['diet:vegan']);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].restriction, 'diet:vegan');
});
test('Удаление требует фразу и согласие, очищает пароль, возобновляется после сбоя и завершается один раз', async () => {
  const context = await mount();
  try {
    const { initAccountPage } = await import('../js/account-page.js');
    let closed = false,
      observe,
      attempt = 0,
      deleted = 0,
      reauth = 0;
    const value = profile();
    initAccountPage({
      auth: {
        observe(next) {
          observe = next;
          next({ user, profile: value });
          return () => {};
        },
        async reauthenticate(password) {
          reauth++;
          assert.equal(password, 'temporary test password');
        },
        async deleteCurrentUser() {
          observe({ user: null, profile: null });
          deleted++;
        },
      },
      store: { forget() {} },
      service: {
        async profile() {
          return { ...value, ...(closed ? { closedAt: {}, blocked: true } : {}) };
        },
        async closeProfile() {
          closed = true;
        },
        async erasePersonalData() {
          if (attempt++ === 0) throw new Error('Disconnected');
        },
      },
    });
    let form = context.document.querySelector('.account-delete');
    submit(context, form);
    assert.equal(reauth, 0);
    const fill = () => {
      form.elements.confirmation.value = 'УДАЛИТЬ';
      form.elements.consent.checked = true;
      form.elements.password.value = 'temporary test password';
    };
    fill();
    submit(context, form);
    await tick();
    await tick();
    assert.equal(closed, true);
    assert.equal(deleted, 0);
    form = context.document.querySelector('.account-delete');
    assert.equal(form.elements.password.value, '');
    assert.match(
      context.document.querySelector('[data-account-root]').textContent,
      /Осталось завершить/,
    );
    fill();
    submit(context, form);
    submit(context, form);
    await tick();
    await tick();
    assert.equal(deleted, 1);
    observe({ user: null, profile: null });
    assert.match(
      context.document.querySelector('[data-account-root]').textContent,
      /Аккаунт удалён/,
    );
    assert.equal(context.document.querySelector('input[type="password"]'), null);
  } finally {
    context.cleanup();
  }
});
