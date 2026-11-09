import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  updateDoc,
  setDoc,
  collection,
  getDocs,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import { newClient, projectId, firestoreHost } from './emulator-helpers.mjs';
import { createDatabase } from '../js/db.js';
import { createOrderService } from '../js/orders.js';
import { createAccountService } from '../js/account.js';
import { createAdminService } from '../js/admin/service.js';
import { createCatalogService } from '../js/admin/catalog.js';
import { dayKey } from '../js/admin/order-model.js';
import { localDay } from '../js/order-model.js';
import { seedEmulator } from '../scripts/seed-emulator.mjs';

let environment,
  customer,
  admin,
  operator,
  manager,
  courier,
  otherManager,
  adminService,
  operatorService,
  courierService,
  managerService;
let singleId, doubleId;
const clients = [];
async function account(name, role = 'customer', restaurantId) {
  const value = await newClient(`admin-core-${name}`);
  clients.push(value);
  await value.authSdk.createUserWithEmailAndPassword(
    value.auth,
    `admin-core-${name}@example.test`,
    'Admin core emulator passphrase 2026!',
  );
  await createDatabase(async () => value).ensureUserProfile(value.auth.currentUser, {
    name: `Гость ${name}`,
    phone: '+77012345678',
    consent: true,
  });
  if (role !== 'customer')
    await environment.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'users', value.auth.currentUser.uid), {
        role,
        ...(restaurantId ? { restaurantId } : {}),
      });
    });
  return value;
}
const input = () => ({
  name: 'Демо Гость',
  phone: '+77012345678',
  street: 'Демо улица',
  house: '1',
  apartment: '2',
  entrance: '1',
  floor: '3',
  comment: 'Демо',
  lat: 43.2389,
  lng: 76.945,
  deliveryMode: 'slot',
  date: localDay(Date.now() + 86400000),
  time: '14:00',
  occasion: 'none',
  greetingCard: '',
  candle: false,
  tip: 0,
  paymentMethod: 'cash',
  ageConfirmed: false,
  bonusRequested: 0,
});
async function order(two = false) {
  const id = randomUUID(),
    lines = [{ dishId: 'noir-wagyu', optionIndex: -1, quantity: 1, note: 'Отдельно' }];
  if (two) lines.push({ dishId: 'kintsugi-eel', optionIndex: -1, quantity: 1, note: '' });
  await createOrderService(async () => customer).createOrder({
    id,
    lines,
    input: input(),
    expectedTotal: two ? 69500 : 44500,
  });
  return id;
}
before(async () => {
  const [host, port] = firestoreHost.split(':');
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { host, port: Number(port) },
  });
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
  customer = await account('customer');
  admin = await account('administrator', 'admin');
  operator = await account('operator', 'operator');
  manager = await account('manager', 'manager', 'aurum-noir');
  otherManager = await account('other-manager', 'manager', 'nomad-garden');
  courier = await account('courier', 'courier');
  adminService = createAdminService(async () => admin);
  operatorService = createAdminService(async () => operator);
  courierService = createAdminService(async () => courier);
  managerService = createAdminService(async () => manager);
  await adminService.saveCourier({
    uid: courier.auth.currentUser.uid,
    name: 'Демо Курьер',
    phone: '+77012345678',
    active: true,
  });
  singleId = await order();
  doubleId = await order(true);
});
after(async () => {
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
  await Promise.all(clients.map((value) => value.cleanup()));
  await environment?.cleanup();
});

test('Роли защищают чужие рестораны, customer-профиль и глобальные агрегаты; диспетчеру доступен только справочник курьеров', async () => {
  await assert.rejects(createAdminService(async () => customer).session(), {
    code: 'admin/forbidden',
  });
  await assertFails(getDoc(doc(otherManager.db, 'orders', singleId)));
  await assertFails(getDoc(doc(manager.db, 'orders', doubleId)));
  await assertFails(getDoc(doc(courier.db, 'orders', singleId)));
  await assertFails(getDoc(doc(operator.db, 'users', customer.auth.currentUser.uid)));
  await assertFails(getDoc(doc(courier.db, 'users', customer.auth.currentUser.uid)));
  await assertFails(getDoc(doc(operator.db, 'stats', `daily_${dayKey()}`)));
  const directory = await operatorService.list({
    collection: 'users',
    filters: { role: 'courier' },
  });
  assert.equal(directory.items.length, 1);
  assert.equal(directory.items[0].uid, courier.auth.currentUser.uid);
  assert.equal(directory.items[0].addresses, undefined);
  const rows = await managerService.list({ collection: 'orders' });
  assert.ok(rows.items.every((item) => item.restaurantId === 'aurum-noir'));
  await assert.rejects(operatorService.list({ collection: 'users' }), { code: 'admin/forbidden' });
  await assertFails(getDocs(query(collection(admin.db, 'orders'), where('status', '==', 'new'))));
});
test('JSON-экспорт ограничен администратором, обслуживание использует ограниченные выборки', async () => {
  const backup = await adminService.exportDatabase();
  assert.equal(backup.truncated, false);
  assert.ok(backup.collections.orders.some((item) => item.id === singleId));
  await assert.rejects(operatorService.exportDatabase(), { code: 'admin/forbidden' });
  const result = await operatorService.runMaintenance();
  assert.equal(result.cancelled, 0);
  assert.equal(result.markedNoShow, 0);
  assert.ok(result.checked <= 100);
});

test('Журнал принимает публикации только через аудит администратора и скрывает черновики от посетителей', async () => {
  const editorial = createCatalogService(async () => admin);
  const draft = await editorial.save(
    'articles',
    'test-season-note',
    {
      title: 'Заметка о сезоне',
      excerpt: 'Короткий редакционный анонс.',
      body: '<p>Текст статьи длиннее минимального ограничения редактора.</p>',
      cover: '/assets/img/aurum-noir.svg',
      tags: ['сезон'],
      author: 'Редакция',
      readingMinutes: 3,
      publishedAt: new Date('2026-10-01T10:00:00Z'),
      status: 'draft',
    },
    { expectedExists: false },
  );
  assert.equal(
    (await getDoc(doc(admin.db, 'articles', 'test-season-note'))).data().status,
    'draft',
  );
  await assertFails(getDoc(doc(customer.db, 'articles', 'test-season-note')));
  await assert.rejects(
    createCatalogService(async () => manager).save('articles', 'blocked-note', draft),
    { code: 'admin/forbidden' },
  );
  await editorial.save(
    'articles',
    'test-season-note',
    { ...draft, status: 'published' },
    { expectedExists: true, expectedUpdatedAt: draft.updatedAt },
  );
  assert.equal(
    (await getDoc(doc(customer.db, 'articles', 'test-season-note'))).data().status,
    'published',
  );
});

test('Уведомления доступны только владельцу и создаются лишь для доступного блюда', async () => {
  const id = randomUUID();
  const reference = doc(customer.db, 'notifications', id);
  await setDoc(reference, {
    userId: customer.auth.currentUser.uid,
    type: 'dish_available',
    entityId: 'noir-wagyu',
    createdAt: serverTimestamp(),
    read: false,
  });
  assert.equal((await getDoc(reference)).data().type, 'dish_available');
  await assertFails(getDoc(doc(operator.db, 'notifications', id)));
  await updateDoc(reference, { read: true });
  await assertFails(updateDoc(reference, { read: false }));
  await assertFails(
    setDoc(doc(customer.db, 'notifications', randomUUID()), {
      userId: customer.auth.currentUser.uid,
      type: 'dish_available',
      entityId: 'missing-dish',
      createdAt: serverTimestamp(),
      read: false,
    }),
  );
});
test('Служебные изменения требуют связанный журнал; заказ, балансы и роли нельзя подменить прямым SDK', async () => {
  await assertFails(updateDoc(doc(customer.db, 'orders', singleId), { status: 'preparing' }));
  await assertFails(
    updateDoc(doc(operator.db, 'orders', singleId), {
      status: 'preparing',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(updateDoc(doc(admin.db, 'orders', singleId), { total: 1 }));
  await assertFails(
    updateDoc(doc(admin.db, 'users', customer.auth.currentUser.uid), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(operator.db, 'users', customer.auth.currentUser.uid), { bonusPoints: 100000 }),
  );
  await assertFails(updateDoc(doc(operator.db, 'dishes', 'noir-wagyu'), { soldToday: 999 }));
  const operationId = randomUUID();
  await assertFails(
    setDoc(doc(admin.db, 'auditLog', operationId), {
      actorId: admin.auth.currentUser.uid,
      action: 'order.transition',
      target: `orders/${singleId}`,
      operationId,
      fromStatus: 'new',
      toStatus: 'preparing',
      day: dayKey(),
      createdAt: serverTimestamp(),
    }),
  );
  await assertFails(
    setDoc(doc(admin.db, 'stats', `daily_${dayKey()}`), {
      day: dayKey(),
      confirmed: 500,
      delivered: 500,
      cancelled: 0,
      revenue: 999999,
      bonusPoints: 999,
      lastOperationId: operationId,
      updatedAt: serverTimestamp(),
    }),
  );
});
test('Подтверждение двух ресторанов атомарно резервирует обе порции, меняет версию и агрегат один раз', async () => {
  const before = (await getDoc(doc(admin.db, 'dishes', 'noir-wagyu'))).data().soldToday;
  const results = await Promise.allSettled([
    adminService.transition({ id: doubleId, expectedStatus: 'new', status: 'preparing' }),
    operatorService.transition({ id: doubleId, expectedStatus: 'new', status: 'preparing' }),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const saved = (await getDoc(doc(admin.db, 'orders', doubleId))).data();
  assert.equal(saved.status, 'preparing');
  assert.equal(saved.total, 69500);
  assert.equal((await getDoc(doc(admin.db, 'dishes', 'noir-wagyu'))).data().soldToday, before + 1);
  assert.equal(
    (await getDoc(doc(admin.db, 'settings', 'catalogVersion'))).data().version,
    saved.lastOperationId,
  );
  const audit = (await getDoc(doc(admin.db, 'auditLog', saved.lastOperationId))).data();
  assert.equal(audit.fromStatus, 'new');
  assert.equal(audit.toStatus, 'preparing');
  const stats = (await getDoc(doc(admin.db, 'stats', `daily_${dayKey()}`))).data();
  assert.equal(stats.confirmed, 1);
  await assertFails(
    updateDoc(doc(admin.db, 'auditLog', saved.lastOperationId), { action: 'forged' }),
  );
});
test('Изменение текущей цены блокирует подтверждение без скрытого пересчёта финансового снимка', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'dishes', 'noir-wagyu'), { price: 43000 });
  });
  await assert.rejects(
    managerService.transition({ id: singleId, expectedStatus: 'new', status: 'preparing' }),
    { code: 'admin/price-changed' },
  );
  assert.equal((await getDoc(doc(admin.db, 'orders', singleId))).data().status, 'new');
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'dishes', 'noir-wagyu'), { price: 42000 });
  });
  await managerService.transition({ id: singleId, expectedStatus: 'new', status: 'preparing' });
});
test('Назначение, ручная оплата, геометка и доставка соблюдают переходы и начисляют один процент ровно один раз', async () => {
  await assert.rejects(operatorService.confirmPayment({ id: doubleId, amount: 1 }), {
    code: 'admin/validation',
  });
  await assertFails(updateDoc(doc(operator.db, 'orders', doubleId), { paymentStatus: 'paid' }));
  await operatorService.assignCourier({ id: doubleId, courierId: courier.auth.currentUser.uid });
  await operatorService.transition({ id: doubleId, expectedStatus: 'preparing', status: 'ready' });
  await operatorService.transition({ id: doubleId, expectedStatus: 'ready', status: 'on_way' });
  await assert.rejects(
    courierService.transition({ id: doubleId, expectedStatus: 'on_way', status: 'delivered' }),
    { code: 'admin/unpaid' },
  );
  await operatorService.confirmPayment({ id: doubleId, amount: 69500 });
  const refundId = await order();
  const receiptId = randomUUID();
  await assert.rejects(operatorService.refundPayment({ id: refundId, amount: 1, reason: 'x' }));
  await operatorService.confirmPayment({ id: refundId, amount: 44500 });
  let entries = await getDocs(
    query(collection(admin.db, 'payments'), where('orderId', '==', refundId), limit(10)),
  );
  assert.equal(entries.size, 1);
  assert.equal(entries.docs[0].data().kind, 'received');
  await operatorService.refundPayment({
    id: refundId,
    amount: 44500,
    reason: 'Клиент отменил заказ',
  });
  const refundEvents = await getDocs(
    query(collection(admin.db, 'auditLog'), where('target', '==', `orders/${refundId}`), limit(10)),
  );
  assert.equal(
    refundEvents.docs.some((item) => item.data().reason === 'Клиент отменил заказ'),
    true,
  );
  assert.equal((await getDoc(doc(admin.db, 'orders', refundId))).data().paymentStatus, 'refunded');
  await assertFails(updateDoc(doc(operator.db, 'orders', refundId), { paymentStatus: 'paid' }));
  await assertFails(setDoc(doc(operator.db, 'payments', receiptId), { orderId: refundId }));
  await courierService.updateCoordinates({ id: doubleId, lat: 43.2389, lng: 76.945 });
  await assert.rejects(courierService.updateCoordinates({ id: doubleId, lat: 43.24, lng: 76.95 }), {
    code: 'admin/coordinate-rate',
  });
  const before = (await getDoc(doc(admin.db, 'users', customer.auth.currentUser.uid))).data()
    .bonusPoints;
  const outcomes = await Promise.allSettled([
    courierService.transition({ id: doubleId, expectedStatus: 'on_way', status: 'delivered' }),
    courierService.transition({ id: doubleId, expectedStatus: 'on_way', status: 'delivered' }),
  ]);
  assert.equal(outcomes.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(
    (await getDoc(doc(admin.db, 'users', customer.auth.currentUser.uid))).data().bonusPoints,
    before + 695,
  );
  const dashboard = await adminService.dashboard({ days: 7 });
  assert.equal(dashboard.totals.delivered, 1);
  assert.equal(dashboard.totals.revenue, 69500);
  assert.equal(dashboard.totals.bonusPoints, 695);
  await assertFails(updateDoc(doc(courier.db, 'orders', doubleId), { bonusAwarded: 99999 }));
});
test('Блокировка ограничена customer; служебная переписка записывается с неизменяемым аудитом', async () => {
  const uid = customer.auth.currentUser.uid;
  await adminService.setBlocked({ uid, blocked: true });
  assert.equal((await getDoc(doc(admin.db, 'users', uid))).data().blocked, true);
  await adminService.setBlocked({ uid, blocked: false });
  await assert.rejects(
    adminService.setBlocked({ uid: operator.auth.currentUser.uid, blocked: true }),
    { code: 'admin/forbidden' },
  );
  await assert.rejects(operatorService.setBlocked({ uid, blocked: true }), {
    code: 'admin/forbidden',
  });
  await operatorService.sendMessage(singleId, '<b>Не HTML</b>');
  const messages = await operatorService.messages(singleId);
  assert.equal(messages.items[0].text, '<b>Не HTML</b>');
  assert.ok(messages.items[0].lastOperationId);
  const ref = doc(operator.db, 'orders', singleId, 'messages', 'forged');
  await assertFails(
    setDoc(ref, {
      userId: operator.auth.currentUser.uid,
      senderType: 'staff',
      text: 'Без аудита',
      createdAt: serverTimestamp(),
    }),
  );
});
test('Гонка двух разных подтверждений не превышает остаток блюда и не оставляет частичных агрегатов', async () => {
  const first = await order(),
    second = await order();
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'dishes', 'noir-wagyu'), {
      dailyLimit: 1,
      soldToday: 0,
    });
  });
  const outcomes = await Promise.allSettled([
    adminService.transition({ id: first, expectedStatus: 'new', status: 'preparing' }),
    operatorService.transition({ id: second, expectedStatus: 'new', status: 'preparing' }),
  ]);
  assert.equal(outcomes.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal((await getDoc(doc(admin.db, 'dishes', 'noir-wagyu'))).data().soldToday, 1);
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
});
test('Доставка после начатого удаления не возвращает баллы или личные данные закрытому профилю', async () => {
  await operatorService.assignCourier({ id: singleId, courierId: courier.auth.currentUser.uid });
  await operatorService.transition({ id: singleId, expectedStatus: 'preparing', status: 'ready' });
  await operatorService.transition({ id: singleId, expectedStatus: 'ready', status: 'on_way' });
  await operatorService.confirmPayment({ id: singleId, amount: 44500 });
  await createAccountService(async () => customer).closeProfile(customer.auth.currentUser.uid);
  const before = (await getDoc(doc(admin.db, 'users', customer.auth.currentUser.uid))).data();
  await courierService.transition({ id: singleId, expectedStatus: 'on_way', status: 'delivered' });
  const after = (await getDoc(doc(admin.db, 'users', customer.auth.currentUser.uid))).data();
  assert.equal(after.bonusPoints, before.bonusPoints);
  assert.equal(after.email, '');
  assert.ok(after.closedAt);
  assert.equal((await getDoc(doc(admin.db, 'orders', singleId))).data().bonusAwarded, 0);
});
