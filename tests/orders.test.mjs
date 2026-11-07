import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  collection,
  getDocs,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import { newClient, projectId, firestoreHost } from './emulator-helpers.mjs';
import { seedEmulator } from '../scripts/seed-emulator.mjs';
import { restaurants, dishes } from '../seed/seed-data.js';
import { createDatabase } from '../js/db.js';
import { createOrderService } from '../js/orders.js';
import {
  calculateOrder,
  DEFAULT_ORDERING,
  localDay,
  splitOrderPayload,
} from '../js/order-model.js';

let client, service, environment, uid;
function writeOrder(id, data, alcoholAllowed = false) {
  const parts = splitOrderPayload(data, { alcoholEnabled: alcoholAllowed });
  const batch = writeBatch(client.db);
  batch.set(doc(client.db, 'orders', id), parts.core);
  batch.set(doc(client.db, 'orders', id, 'details', 'private'), parts.details);
  return batch.commit();
}
const lines = [
  { dishId: 'noir-wagyu', optionIndex: 0, quantity: 3, note: 'Соус отдельно' },
  { dishId: 'kintsugi-eel', optionIndex: -1, quantity: 1, note: '' },
];
const input = () => ({
  name: 'Гость Заказа',
  phone: '+77012345678',
  street: 'Демо проспект',
  house: '10',
  apartment: '2',
  entrance: '1',
  floor: '2',
  comment: 'Тестовый заказ',
  lat: '43.2389',
  lng: '76.945',
  deliveryMode: 'slot',
  date: localDay(Date.now() + 86400000),
  time: '14:00',
  occasion: 'none',
  greetingCard: '',
  candle: false,
  tip: '0',
  paymentMethod: 'cash',
  ageConfirmed: false,
  bonusRequested: 0,
});
const quote = (selected = lines, options = {}) =>
  calculateOrder(selected, { restaurants, dishes }, DEFAULT_ORDERING, options);
function payload(selected = [lines[0]]) {
  const values = input(),
    calculated = quote(selected);
  return {
    ...calculated,
    userId: uid,
    restaurantId: calculated.groups.length === 1 ? calculated.restaurantIds[0] : '',
    name: values.name,
    phone: values.phone,
    address: {
      street: values.street,
      house: values.house,
      apartment: values.apartment,
      entrance: values.entrance,
      floor: values.floor,
      comment: values.comment,
      coords: { lat: 43.2389, lng: 76.945 },
    },
    deliveryMode: 'slot',
    deliveryAt: Timestamp.fromDate(new Date(`${values.date}T14:00:00+05:00`)),
    occasion: 'none',
    greetingCard: '',
    candle: false,
    ageConfirmed: false,
    bonusRequested: 0,
    bonusUsed: 0,
    giftCardUsed: 0,
    paymentMethod: 'cash',
    paymentStatus: 'unpaid',
    status: 'new',
    courierId: null,
    courierCoords: null,
    createdAt: serverTimestamp(),
    promoCode: '',
    requestFingerprint: '0'.repeat(64),
  };
}
before(async () => {
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
  const [host, port] = firestoreHost.split(':');
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { host, port: Number(port) },
  });
  client = await newClient('ordering-client');
  const credentials = await client.authSdk.createUserWithEmailAndPassword(
    client.auth,
    'ordering@example.test',
    'Long test password 123!',
  );
  uid = credentials.user.uid;
  await createDatabase(async () => client).ensureUserProfile(credentials.user, {
    name: 'Гость Заказа',
    phone: '+77012345678',
    consent: true,
  });
  service = createOrderService(async () => client);
});
after(async () => {
  const coverage = await fetch(
    `http://${firestoreHost}/emulator/v1/projects/${projectId}:ruleCoverage`,
  );
  if (coverage.ok)
    await writeFile(
      new URL('../.firebase/order-coverage.json', import.meta.url),
      await coverage.text(),
    );
  await client?.cleanup();
  await environment?.cleanup();
});

test('Две позиции без скидки проходят прямой SDK и транзакцию', async () => {
  await writeOrder(randomUUID(), payload(lines));
  const result = await service.createOrder({
    id: randomUUID(),
    lines,
    input: input(),
    expectedTotal: quote().total,
  });
  assert.equal(result.total, 159500);
});

test('Две позиции, два ресторана, опция и промокод проходят Rules; повтор одного intent не создаёт второй заказ и не списывает корзину повторно', async () => {
  await setDoc(doc(client.db, 'carts', uid), { items: lines, updatedAt: serverTimestamp() });
  const promo = await service.promo('FIRST10', quote().subtotal);
  const expected = quote(lines, { promo });
  const id = randomUUID();
  const request = {
    id,
    lines,
    input: input(),
    promoCode: 'FIRST10',
    expectedTotal: expected.total,
  };
  const results = await Promise.all([service.createOrder(request), service.createOrder(request)]);
  assert.equal(results[0].id, results[1].id);
  const order = (await getDoc(doc(client.db, 'orders', id))).data();
  assert.equal(order.groups.length, 2);
  assert.equal(order.items.length, 2);
  assert.equal(order.subtotal, 155000);
  assert.equal(order.discount, 10000);
  assert.equal(order.deliveryFee, 4500);
  assert.equal(order.total, 149500);
  assert.equal(order.status, 'new');
  assert.equal(order.paymentStatus, 'unpaid');
  assert.equal((await getDoc(doc(client.db, 'carts', uid))).data().items.length, 0);
  assert.equal(
    (await getDoc(doc(client.db, 'promoRedemptions', `${uid}_FIRST10`))).data().orderId,
    id,
  );
  await assert.rejects(
    service.createOrder({ ...request, input: { ...input(), tip: '1' } }),
    /intent-changed/,
  );
});

test('Два параллельных заказа с одним промокодом создают только один заказ и одно погашение', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'promos', 'RACE10'), {
      active: true,
      percent: 10,
      maxDiscount: 10000,
      minSubtotal: 20000,
      limitPerUser: 1,
      startsAt: Timestamp.fromMillis(Date.now() - 60000),
      expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
    });
  });
  const ids = [randomUUID(), randomUUID()];
  const results = await Promise.allSettled(
    ids.map((id) =>
      service.createOrder({
        id,
        lines,
        input: input(),
        promoCode: 'RACE10',
        expectedTotal: 149500,
      }),
    ),
  );
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const saved = await Promise.all(ids.map((id) => getDoc(doc(client.db, 'orders', id))));
  assert.equal(saved.filter((snapshot) => snapshot.exists()).length, 1);
});

test('Финансовая и закрытая части создаются только вместе и затем неизменяемы для клиента; третья позиция и вложенные лишние поля запрещены', async () => {
  const id = randomUUID(),
    parts = splitOrderPayload(payload(), DEFAULT_ORDERING);
  await assert.rejects(setDoc(doc(client.db, 'orders', id), parts.core));
  await assert.rejects(setDoc(doc(client.db, 'orders', id, 'details', 'private'), parts.details));
  await writeOrder(id, payload());
  await assert.rejects(
    updateDoc(doc(client.db, 'orders', id, 'details', 'private'), { phone: '+77019999999' }),
  );
  await assert.rejects(deleteDoc(doc(client.db, 'orders', id)));
  const malformed = splitOrderPayload(payload(lines), DEFAULT_ORDERING),
    target = randomUUID();
  malformed.core.items.push({ ...malformed.core.items[0], dishId: 'noir-crab' });
  let batch = writeBatch(client.db);
  batch.set(doc(client.db, 'orders', target), malformed.core);
  batch.set(doc(client.db, 'orders', target, 'details', 'private'), malformed.details);
  await assert.rejects(batch.commit());
  const extra = splitOrderPayload(payload(), DEFAULT_ORDERING),
    targetExtra = randomUUID();
  extra.core.items[0].lineTotal = 1;
  batch = writeBatch(client.db);
  batch.set(doc(client.db, 'orders', targetExtra), extra.core);
  batch.set(doc(client.db, 'orders', targetExtra, 'details', 'private'), extra.details);
  await assert.rejects(batch.commit());
});

test('Прямые записи с подменой цены, опции, доставки, суммы, статуса, балансов, адреса и пятой позицией отвергаются', async () => {
  const mutations = [
    (value) => {
      value.items[0].unitPrice--;
      value.items[0].lineTotal--;
      value.groups[0].subtotal--;
      value.subtotal--;
      value.total--;
    },
    (value) => {
      value.items[0].optionIndex = 9;
    },
    (value) => {
      value.deliveryFee = 0;
      value.groups[0].deliveryFee = 0;
      value.total -= 2500;
    },
    (value) => {
      value.discount = 100;
      value.total -= 100;
    },
    (value) => {
      value.total = 1;
    },
    (value) => {
      value.paymentStatus = 'paid';
    },
    (value) => {
      value.status = 'preparing';
    },
    (value) => {
      value.bonusUsed = 100;
    },
    (value) => {
      value.giftCardUsed = 100;
    },
    (value) => {
      value.bonusRequested = 1;
    },
    (value) => {
      value.userId = 'foreign';
    },
    (value) => {
      value.address.coords.lat = 0;
    },
    (value) => {
      value.deliveryAt = Timestamp.fromMillis(Date.now() - 60000);
    },
    (value) => {
      value.deliveryAt = Timestamp.fromMillis(Date.now() + 15 * 86400000);
    },
    (value) => {
      value.deliveryAt = Timestamp.fromDate(new Date(`${input().date}T23:00:00+05:00`));
    },
    (value) => {
      value.items[0].quantity = 11;
    },
    (value) => {
      value.extra = 'unexpected';
    },
    (value) => {
      value.courierId = uid;
    },
    (value) => {
      value.items.push(...Array.from({ length: 4 }, () => ({ ...value.items[0] })));
    },
  ];
  for (const [index, mutate] of mutations.entries()) {
    const data = payload();
    mutate(data);
    await assert.rejects(writeOrder(randomUUID(), data), undefined, `Mutation ${index} must fail`);
  }
  const valid = payload();
  await writeOrder(randomUUID(), valid);
});

test('Промокод одноразовый на аккаунт; запрос цены из старого каталога не сохраняет заказ', async () => {
  await assert.rejects(
    service.createOrder({
      id: randomUUID(),
      lines,
      input: input(),
      promoCode: 'FIRST10',
      expectedTotal: 149500,
    }),
  );
  const id = randomUUID();
  await assert.rejects(
    service.createOrder({ id, lines: [lines[0]], input: input(), expectedTotal: 1 }),
    /price-changed/,
  );
  assert.equal((await getDoc(doc(client.db, 'orders', id))).exists(), false);
});

test('Алкоголь скрыт по настройке и требует 21+ в Rules даже при прямом SDK-запросе', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'dishes', 'noir-wagyu'), { alcohol: true });
  });
  const value = payload();
  value.items[0].alcohol = true;
  await assert.rejects(writeOrder(randomUUID(), { ...value, ageConfirmed: true }));
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'settings', 'ordering'), { alcoholEnabled: true });
  });
  await assert.rejects(writeOrder(randomUUID(), value, true));
  await writeOrder(randomUUID(), { ...value, ageConfirmed: true }, true);
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await updateDoc(doc(db, 'dishes', 'noir-wagyu'), { alcohol: false });
    await updateDoc(doc(db, 'settings', 'ordering'), { alcoholEnabled: false });
  });
});

test('Один realtime-документ доставляет изменения; чужой клиент не видит заказ и сообщения, клиент не подтверждает оплату', async () => {
  const id = randomUUID();
  await writeOrder(id, payload());
  let finish;
  const received = new Promise((resolve) => {
    finish = resolve;
  });
  const stop = service.watchOrder(
    id,
    (order) => {
      if (order?.status === 'preparing') finish(order);
    },
    (error) => {
      throw error;
    },
  );
  try {
    await environment.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orders', id), { status: 'preparing' });
    });
    const result = await Promise.race([
      received,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Listener timeout')), 10000)),
    ]);
    assert.equal(result.status, 'preparing');
    await service.sendMessage(id, '<script>не HTML</script>');
    assert.equal((await service.messages(id)).items[0].text, '<script>не HTML</script>');
    await assert.rejects(updateDoc(doc(client.db, 'orders', id), { paymentStatus: 'paid' }));
    const outsider = await newClient('ordering-outsider');
    try {
      const account = await outsider.authSdk.createUserWithEmailAndPassword(
        outsider.auth,
        'outsider@example.test',
        'Long outsider passphrase 123!',
      );
      await createDatabase(async () => outsider).ensureUserProfile(account.user, {
        name: 'Другой Гость',
        phone: '+77012223344',
        consent: true,
      });
      await assert.rejects(getDoc(doc(outsider.db, 'orders', id)));
      await assert.rejects(getDoc(doc(outsider.db, 'orders', id, 'details', 'private')));
      await assert.rejects(
        getDocs(query(collection(outsider.db, 'orders', id, 'messages'), limit(20))),
      );
    } finally {
      await outsider.cleanup();
    }
    const listed = await getDocs(
      query(collection(client.db, 'orders'), where('userId', '==', uid), limit(10)),
    );
    assert.ok(listed.size > 0);
  } finally {
    stop();
  }
});
