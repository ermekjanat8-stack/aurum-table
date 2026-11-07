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
  query,
  getDocs,
  where,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { newClient, projectId, firestoreHost } from './emulator-helpers.mjs';
import { createAuthService } from '../js/auth.js';
import { createDatabase } from '../js/db.js';
import { createAccountService } from '../js/account.js';
import { createOrderService } from '../js/orders.js';
import { ANONYMOUS_ADDRESS, RESTRICTIONS } from '../js/account-model.js';
import { DEFAULT_ORDERING, localDay } from '../js/order-model.js';
import { seedEmulator } from '../scripts/seed-emulator.mjs';
let client, foreign, service, auth, environment, uid, orderId;
const email = 'account-stage5@example.test',
  password = 'Aurum account test 2026!';
const address = (id) => ({
  id,
  label: `Адрес ${id}`,
  street: 'Демо улица',
  house: '10',
  apartment: '2',
  entrance: '1',
  floor: '2',
  comment: 'Позвонить',
  coords: DEFAULT_ORDERING.center,
});
const closePatch = () => ({
  name: 'Удалённый пользователь',
  email: '',
  phone: '+70000000000',
  addresses: [],
  favorites: [],
  dietaryRestrictions: [],
  blocked: true,
  closedAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
});
before(async () => {
  const [host, port] = firestoreHost.split(':');
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { host, port: Number(port) },
  });
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
  client = await newClient('stage5-account');
  foreign = await newClient('stage5-foreign');
  await client.authSdk.createUserWithEmailAndPassword(client.auth, email, password);
  uid = client.auth.currentUser.uid;
  await createDatabase(async () => client).ensureUserProfile(client.auth.currentUser, {
    name: 'Гость Кабинета',
    phone: '+77012345678',
    consent: true,
  });
  await foreign.authSdk.createUserWithEmailAndPassword(
    foreign.auth,
    'foreign-stage5@example.test',
    password,
  );
  await createDatabase(async () => foreign).ensureUserProfile(foreign.auth.currentUser, {
    name: 'Другой Гость',
    phone: '+77012345678',
    consent: true,
  });
  service = createAccountService(async () => client);
  auth = createAuthService({ getContext: async () => client });
});
after(async () => {
  await Promise.all([client?.cleanup(), foreign?.cleanup(), environment?.cleanup()]);
});

test('Профиль сохраняет три адреса, двадцать избранных и все ограничения, не меняя защищённые поля', async () => {
  const updated = await service.saveProfile({ name: '  Новое   Имя ', phone: '8 (701) 234-56-78' });
  assert.equal(updated.name, 'Новое Имя');
  const addresses = Array.from({ length: 3 }, (_, index) => address(`address-${index}`));
  const favorites = Array.from({ length: 20 }, (_, index) => `dish:demo-${index}`);
  for (const patch of [{ addresses }, { favorites }, { dietaryRestrictions: RESTRICTIONS }])
    await assert.doesNotReject(
      updateDoc(doc(client.db, 'users', uid), { ...patch, updatedAt: serverTimestamp() }),
      `Максимальное поле ${Object.keys(patch)[0]}`,
    );
  await assertFails(
    updateDoc(doc(client.db, 'users', uid), {
      addresses: [],
      favorites: [],
      updatedAt: serverTimestamp(),
    }),
  );
  const profile = await service.profile();
  assert.equal(profile.addresses.length, 3);
  assert.equal(profile.favorites.length, 20);
  assert.equal(profile.role, 'customer');
  assert.equal(profile.bonusPoints, 0);
  await assert.rejects(service.saveAddress(address('sixth')), { code: 'account/address-limit' });
  await assert.rejects(service.toggleFavorite('restaurant:aurum-noir'), {
    code: 'account/favorite-limit',
  });
  await service.defaultAddress('address-2');
  assert.equal((await service.profile()).addresses[0].id, 'address-2');
  await service.removeAddress('address-0');
  await service.saveAddress(address('replacement'));
  assert.equal((await service.profile()).addresses.length, 3);
});
test('Rules отвергают чужой профиль, неверные адреса/избранное и изменения роли, баллов и членства', async () => {
  const ref = doc(client.db, 'users', uid),
    base = await service.profile();
  for (const patch of [
    { bonusPoints: 1000 },
    { role: 'admin' },
    { membershipTier: 'black' },
    { blocked: true },
    { closedAt: serverTimestamp() },
    { addresses: [{ ...address('bad'), coords: { lat: 91, lng: 0 } }] },
    { addresses: [address('duplicate'), address('duplicate')] },
    { addresses: [{ ...address('extra'), secret: 'x' }] },
    { favorites: [7] },
    { favorites: ['dish:x', 'dish:x'] },
    { favorites: ['../../users/another'] },
    { dietaryRestrictions: ['unknown'] },
    { dietaryRestrictions: ['allergen:fish', 'allergen:fish'] },
  ])
    await assertFails(updateDoc(ref, { ...patch, updatedAt: serverTimestamp() }));
  await assertFails(
    updateDoc(doc(foreign.db, 'users', uid), { name: 'Чужое Имя', updatedAt: serverTimestamp() }),
  );
  assert.equal((await service.profile()).name, base.name);
  await service.saveRestrictions(['allergen:fish', 'diet:vegan']);
});
test('Транзакции избранного сохраняют оба параллельных изменения', async () => {
  await updateDoc(doc(client.db, 'users', uid), { favorites: [], updatedAt: serverTimestamp() });
  await Promise.all([
    service.toggleFavorite('dish:noir-wagyu'),
    service.toggleFavorite('restaurant:aurum-noir'),
  ]);
  assert.deepEqual(
    new Set((await service.profile()).favorites),
    new Set(['dish:noir-wagyu', 'restaurant:aurum-noir']),
  );
});
test('История ограничена владельцем и десятью записями, курсор продолжает сортировку без повторов', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (let index = 0; index < 21; index++)
      await setDoc(doc(db, 'orders', `history-stage5-${index}`), {
        userId: uid,
        createdAt: Timestamp.fromMillis(1000 + index),
        total: index,
        groups: [],
        items: [],
      });
    await setDoc(doc(db, 'orders', 'history-stage5-foreign'), {
      userId: foreign.auth.currentUser.uid,
      createdAt: Timestamp.now(),
      total: 100,
      groups: [],
      items: [],
    });
  });
  const first = await service.orders(),
    second = await service.orders(first.cursor),
    third = await service.orders(second.cursor);
  assert.deepEqual([first.items.length, second.items.length, third.items.length], [10, 10, 1]);
  const values = [...first.items, ...second.items, ...third.items];
  assert.equal(new Set(values.map((item) => item.id)).size, 21);
  assert.equal(first.items[0].total, 20);
  assert.ok(values.every((item) => item.userId === uid));
  await assertFails(getDocs(query(collection(client.db, 'orders'), where('userId', '==', uid))));
});
test('Повтор читает текущее меню; исчезнувшее дополнение или чужой заказ не переносится в корзину', async () => {
  const lines = [{ dishId: 'noir-wagyu', optionIndex: 0, quantity: 1, note: 'Соус отдельно' }];
  orderId = randomUUID();
  await createOrderService(async () => client).createOrder({
    id: orderId,
    lines,
    expectedTotal: 46500,
    input: {
      name: 'Гость Кабинета',
      phone: '+77012345678',
      street: 'Демо улица',
      house: '10',
      apartment: '2',
      entrance: '1',
      floor: '2',
      comment: 'Комментарий',
      lat: 43.2389,
      lng: 76.945,
      deliveryMode: 'slot',
      date: localDay(Date.now() + 86400000),
      time: '14:00',
      occasion: 'birthday',
      greetingCard: 'Личное поздравление',
      candle: false,
      tip: 0,
      paymentMethod: 'cash',
      ageConfirmed: false,
      bonusRequested: 0,
    },
  });
  const order = { id: orderId, userId: uid };
  let prepared = await service.repeat(order);
  assert.equal(prepared.lines[0].note, 'Соус отдельно');
  await assert.rejects(createAccountService(async () => foreign).repeat(order), {
    code: 'account/auth',
  });
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'dishes', 'noir-wagyu'), { price: 43000 });
  });
  prepared = await service.repeat(order);
  assert.equal(prepared.catalog.dishes[0].price, 43000);
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'dishes', 'noir-wagyu'), { options: [] });
  });
  await assert.rejects(service.repeat(order), { code: 'account/repeat-unavailable' });
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
});
test('Закрытие требует свежего входа; после начала нельзя восстановить профиль, оплату или личные данные', async () => {
  const stale = environment
    .authenticatedContext(uid, { email, auth_time: Math.floor(Date.now() / 1000) - 600 })
    .firestore();
  await assertFails(updateDoc(doc(stale, 'users', uid), closePatch()));
  await assert.rejects(auth.reauthenticate('incorrect password'));
  await auth.reauthenticate(password);
  await client.dbSdk.addDoc(client.dbSdk.collection(client.db, 'orders', orderId, 'messages'), {
    userId: uid,
    senderType: 'customer',
    text: 'Личная переписка',
    createdAt: serverTimestamp(),
  });
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (let index = 0; index < 44; index++)
      await setDoc(doc(db, 'orders', orderId, 'messages', `cleanup-${index}`), {
        userId: uid,
        senderType: 'customer',
        text: 'Личная переписка',
        createdAt: Timestamp.now(),
      });
    await updateDoc(doc(db, 'users', uid), { bonusPoints: 150 });
  });
  await service.closeProfile(uid);
  const closed = await service.profile();
  assert.ok(closed.closedAt);
  assert.equal(closed.bonusPoints, 150);
  assert.equal((await auth.session()).profile.closedAt.toMillis(), closed.closedAt.toMillis());
  await assertFails(
    updateDoc(doc(client.db, 'users', uid), { blocked: false, updatedAt: serverTimestamp() }),
  );
  await assertFails(updateDoc(doc(client.db, 'orders', orderId), { paymentStatus: 'paid' }));
  await assertFails(
    updateDoc(doc(client.db, 'orders', orderId, 'details', 'private'), {
      name: 'Возвращённое имя',
    }),
  );
  await assertFails(
    client.dbSdk.addDoc(client.dbSdk.collection(client.db, 'orders', orderId, 'messages'), {
      userId: uid,
      senderType: 'customer',
      text: 'Новая переписка',
      createdAt: serverTimestamp(),
    }),
  );
  await assertFails(getDoc(doc(stale, 'orders', orderId)));
});
test('Очистка возобновляется после сбоя, стирает контакты и чат, сохраняет финансы, затем удаляет Auth', async () => {
  const interrupted = createAccountService(async () => ({
    ...client,
    dbSdk: {
      ...client.dbSdk,
      updateDoc: async () => {
        throw new Error('Network interruption');
      },
    },
  }));
  await assert.rejects(interrupted.erasePersonalData(uid), /Network interruption/);
  await service.erasePersonalData(uid);
  await service.erasePersonalData(uid);
  const details = (await getDoc(doc(client.db, 'orders', orderId, 'details', 'private'))).data();
  assert.deepEqual(details.address, ANONYMOUS_ADDRESS);
  assert.equal(details.greetingCard, '');
  assert.deepEqual(details.itemNotes, ['']);
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    assert.equal((await getDoc(doc(db, 'orders', orderId))).data().total, 46500);
    assert.equal((await getDocs(collection(db, 'orders', orderId, 'messages'))).size, 0);
    assert.equal((await getDoc(doc(db, 'carts', uid))).exists(), false);
  });
  await auth.deleteCurrentUser(uid);
  assert.equal(client.auth.currentUser, null);
  await assert.rejects(client.authSdk.signInWithEmailAndPassword(client.auth, email, password));
});
