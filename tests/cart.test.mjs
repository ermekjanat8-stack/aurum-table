import assert from 'node:assert/strict';
import test from 'node:test';
import { createCartStore } from '../js/cart.js';
import {
  calculateOrder,
  DEFAULT_ORDERING,
  mergeLines,
  localDay,
  slotMillis,
  validSchedule,
} from '../js/order-model.js';
import { restaurants, dishes } from '../seed/seed-data.js';
const line = (dishId = 'noir-wagyu', quantity = 1) => ({
  dishId,
  optionIndex: -1,
  quantity,
  note: '',
});
const memory = () => {
  const data = new Map();
  return {
    getItem: (key) => data.get(key),
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
function backend(remote = []) {
  let saved = remote;
  return {
    get saved() {
      return saved;
    },
    context: async () => ({
      db: {},
      dbSdk: {
        doc: (_db, _collection, uid) => uid,
        getDocFromServer: async () => ({ exists: () => true, data: () => ({ items: saved }) }),
        serverTimestamp: () => 'timestamp',
        setDoc: async (_ref, data) => {
          saved = data.items;
        },
      },
    }),
  };
}

test('Корзина хранит только идентификаторы и выбор, выбирает новые позиции, ограничивает размер и работает без хранилища', () => {
  const storage = memory(),
    cart = createCartStore({ storage: () => storage });
  cart.add({ ...line(), price: 1 });
  cart.add(line('noir-crab'));
  assert.equal(cart.snapshot().selected.length, 2);
  assert.equal(cart.snapshot().items[0].price, undefined);
  cart.select('noir-wagyu:-1', false);
  cart.update('noir-crab:-1', { quantity: 2 });
  assert.equal(cart.snapshot().selected.length, 1);
  const restored = createCartStore({ storage: () => storage });
  assert.equal(restored.snapshot().items[1].quantity, 2);
  for (let index = 0; index < 6; index++) cart.add(line(`extra-${index}`));
  assert.throws(() => cart.add(line('overflow')), /cart-full/);
  const denied = createCartStore({
    storage: () => {
      throw new Error('Denied');
    },
  });
  denied.add(line());
  assert.equal(denied.snapshot().storageFailed, true);
  assert.equal(denied.snapshot().items.length, 1);
});

test('Синхронизация объединяет позиции без удвоения, очищает перенесённую гостевую корзину и не возвращает уже оформленный заказ из старого кэша', async () => {
  const storage = memory(),
    remote = backend([line('noir-wagyu', 2)]),
    cart = createCartStore({ storage: () => storage, getContext: remote.context });
  cart.add(line());
  cart.add(line('noir-crab'));
  await cart.syncSession({ user: { uid: 'owner' }, profile: {} });
  assert.equal(cart.snapshot().status, 'synced');
  assert.equal(remote.saved[0].quantity, 2);
  assert.equal(remote.saved.length, 2);
  assert.equal(storage.getItem('aurum:cart:v1:guest'), undefined);
  const emptyRemote = backend([]);
  const fresh = createCartStore({ storage: () => storage, getContext: emptyRemote.context });
  await fresh.syncSession({ user: { uid: 'owner' }, profile: {} });
  assert.equal(fresh.snapshot().items.length, 0);
  await cart.syncSession({ user: null, profile: null });
  assert.equal(cart.snapshot().uid, null);
  assert.equal(cart.snapshot().items.length, 0);
});

test('Конфликт двух полных корзин требует явного выбора, после выбора аккаунта гостевые позиции не возвращаются', async () => {
  const storage = memory(),
    remote = backend(Array.from({ length: 8 }, (_, index) => line(`remote-${index}`))),
    cart = createCartStore({ storage: () => storage, getContext: remote.context });
  for (let index = 0; index < 8; index++) cart.add(line(`guest-${index}`));
  await cart.syncSession({ user: { uid: 'owner' }, profile: {} });
  assert.equal(cart.snapshot().status, 'conflict');
  assert.equal(remote.saved[0].dishId, 'remote-0');
  cart.resolveConflict('remote');
  await tick();
  await tick();
  assert.equal(remote.saved[0].dishId, 'remote-0');
  assert.equal(storage.getItem('aurum:cart:v1:guest'), undefined);
});

test('Пересчёт использует каталог, корректно складывает доставки и не принимает устаревшую опцию, повтор блюда и неверный слот', () => {
  const result = calculateOrder(
    [line(), line('kintsugi-eel')],
    { restaurants, dishes },
    DEFAULT_ORDERING,
  );
  assert.equal(result.subtotal, 65000);
  assert.equal(result.deliveryFee, 4500);
  assert.throws(
    () =>
      calculateOrder([{ ...line(), optionIndex: 9 }], { restaurants, dishes }, DEFAULT_ORDERING),
    /unavailable/,
  );
  assert.throws(
    () =>
      calculateOrder(
        [line(), { ...line(), optionIndex: 0 }],
        { restaurants, dishes },
        DEFAULT_ORDERING,
      ),
    /selection/,
  );
  assert.deepEqual(mergeLines([line('noir-wagyu', 2)], [line()]), [line('noir-wagyu', 2)]);
  const now = Date.parse('2026-11-06T08:00:00Z');
  assert.equal(
    validSchedule(
      'slot',
      slotMillis(localDay(now + 86400000), '14:00', DEFAULT_ORDERING),
      DEFAULT_ORDERING,
      now,
    ),
    true,
  );
  assert.equal(validSchedule('slot', now - 1, DEFAULT_ORDERING, now), false);
  assert.throws(() => slotMillis('2026-02-31', '14:00', DEFAULT_ORDERING), /validation/);
});
