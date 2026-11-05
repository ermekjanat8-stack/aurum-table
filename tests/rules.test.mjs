import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, after, test } from 'node:test';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import { projectId, firestoreHost } from './emulator-helpers.mjs';

let environment;
const profile = (uid, patch = {}) => ({
  uid,
  name: 'Гость Демо',
  email: `${uid}@example.test`,
  phone: '+77012345678',
  role: 'customer',
  bonusPoints: 0,
  membershipTier: 'none',
  blocked: false,
  lang: 'ru',
  addresses: [],
  favorites: [],
  dietaryRestrictions: [],
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  consent: { version: '2026-11-06', acceptedAt: serverTimestamp() },
  ...patch,
});
const signed = (uid) =>
  environment
    .authenticatedContext(uid, { email: `${uid}@example.test`, email_verified: true })
    .firestore();
const document = (db, path) => doc(db, path);

before(async () => {
  const [host, port] = firestoreHost.split(':');
  environment = await initializeTestEnvironment({
    projectId,
    firestore: {
      host,
      port: Number(port),
      rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8'),
    },
  });
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    for (const [uid, patch] of [
      ['alice', {}],
      ['bob', {}],
      ['blocked', { blocked: true }],
      ['manager-a', { role: 'manager', restaurantId: 'r-a' }],
      ['admin', { role: 'admin' }],
      ['courier', { role: 'courier' }],
      ['operator', { role: 'operator' }],
    ])
      await setDoc(document(db, `users/${uid}`), profile(uid, patch));
    for (const [path, data] of [
      ['restaurants/r-a', { active: false }],
      ['restaurants/r-b', { active: false }],
      ['restaurants/public', { active: true }],
      ['dishes/public-dish', { restaurantId: 'public', price: 12500 }],
      ['dishes/private-a', { restaurantId: 'r-a', price: 16000 }],
      ['dishes/private-b', { restaurantId: 'r-b', price: 18000 }],
      [
        'orders/alice-order',
        {
          userId: 'alice',
          restaurantId: 'r-a',
          courierId: 'courier',
          status: 'new',
          total: 16000,
          paymentStatus: 'unpaid',
        },
      ],
      [
        'orders/bob-order',
        {
          userId: 'bob',
          restaurantId: 'r-b',
          courierId: 'other',
          status: 'new',
          total: 18000,
          paymentStatus: 'unpaid',
        },
      ],
      ['settings/catalogVersion', { version: 1 }],
      ['settings/private', { internal: true }],
      ['giftCards/' + 'a'.repeat(64), { balance: 25000 }],
      ['memberships/alice', { userId: 'alice', tier: 'none' }],
      ['payments/alice-payment', { orderId: 'alice-order', amount: 16000 }],
    ])
      await setDoc(document(db, path), data);
  });
});
after(async () => {
  await environment?.cleanup();
});

test('Гость читает только опубликованный каталог, а списки требуют limit', async () => {
  const db = environment.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(document(db, 'restaurants/public')));
  await assertSucceeds(getDoc(document(db, 'dishes/public-dish')));
  await assertSucceeds(
    getDocs(query(collection(db, 'restaurants'), where('active', '==', true), limit(24))),
  );
  await assertFails(getDocs(query(collection(db, 'restaurants'), where('active', '==', true))));
  await assertFails(
    getDocs(query(collection(db, 'restaurants'), where('active', '==', true), limit(51))),
  );
  await assertFails(getDoc(document(db, 'restaurants/r-a')));
  await assertFails(getDoc(document(db, 'users/alice')));
  await assertFails(getDoc(document(db, 'orders/alice-order')));
  await assertSucceeds(getDoc(document(db, 'settings/catalogVersion')));
  await assertFails(getDoc(document(db, 'settings/private')));
});

test('Новый профиль создаётся только себе с customer, нулевыми баллами и корректными полями', async () => {
  await assertSucceeds(setDoc(document(signed('fresh'), 'users/fresh'), profile('fresh')));
  for (const [uid, patch] of [
    ['bad-role', { role: 'admin' }],
    ['bad-points', { bonusPoints: 500 }],
    ['bad-tier', { membershipTier: 'gold' }],
    ['bad-phone', { phone: '123' }],
    ['bad-consent', { consent: {} }],
    ['extra-field', { restaurantId: 'r-a' }],
    ['bad-email', { email: 'another@example.test' }],
  ])
    await assertFails(setDoc(document(signed(uid), `users/${uid}`), profile(uid, patch)));
  await assertFails(setDoc(document(signed('alice'), 'users/foreign'), profile('foreign')));
});

test('Владелец редактирует обычные поля, но не роль, баллы, членство, блокировку или чужой профиль', async () => {
  const alice = signed('alice');
  await assertSucceeds(
    updateDoc(document(alice, 'users/alice'), {
      name: 'Новое Имя',
      lang: 'kk',
      updatedAt: serverTimestamp(),
    }),
  );
  for (const patch of [
    { role: 'admin' },
    { bonusPoints: 1 },
    { membershipTier: 'gold' },
    { blocked: false, restaurantId: 'r-a' },
    { email: 'other@example.test' },
  ])
    await assertFails(
      updateDoc(document(alice, 'users/alice'), { ...patch, updatedAt: serverTimestamp() }),
    );
  await assertFails(
    updateDoc(document(alice, 'users/bob'), { name: 'Чужое имя', updatedAt: serverTimestamp() }),
  );
  await assertFails(deleteDoc(document(alice, 'users/alice')));
  await assertFails(getDocs(query(collection(alice, 'users'), limit(10))));
  await assertSucceeds(getDoc(document(signed('admin'), 'users/bob')));
});

test('Заказы читают владелец и назначенный персонал; менеджер ограничен своим рестораном', async () => {
  await assertSucceeds(getDoc(document(signed('alice'), 'orders/alice-order')));
  await assertFails(getDoc(document(signed('alice'), 'orders/bob-order')));
  await assertSucceeds(
    getDocs(
      query(collection(signed('alice'), 'orders'), where('userId', '==', 'alice'), limit(10)),
    ),
  );
  await assertSucceeds(getDoc(document(signed('manager-a'), 'orders/alice-order')));
  await assertFails(getDoc(document(signed('manager-a'), 'orders/bob-order')));
  await assertSucceeds(getDoc(document(signed('manager-a'), 'dishes/private-a')));
  await assertFails(getDoc(document(signed('manager-a'), 'dishes/private-b')));
  await assertSucceeds(getDoc(document(signed('courier'), 'orders/alice-order')));
  await assertFails(getDoc(document(signed('courier'), 'orders/bob-order')));
  await assertSucceeds(getDoc(document(signed('operator'), 'orders/bob-order')));
});

test('Изменение цены блюда, суммы заказа, статуса оплаты и создание заказа до этапа 4 запрещены', async () => {
  const db = signed('alice');
  await assertFails(updateDoc(document(db, 'dishes/public-dish'), { price: 1 }));
  await assertFails(updateDoc(document(db, 'orders/alice-order'), { total: 1 }));
  await assertFails(updateDoc(document(db, 'orders/alice-order'), { paymentStatus: 'paid' }));
  await assertFails(
    setDoc(document(db, 'orders/new-order'), {
      userId: 'alice',
      total: 1,
      status: 'new',
      paymentStatus: 'unpaid',
    }),
  );
});

test('Сертификаты нельзя перечислять, менять баланс или выпускать; членство и платежи защищены', async () => {
  const db = signed('alice');
  const card = document(db, 'giftCards/' + 'a'.repeat(64));
  await assertSucceeds(getDoc(card));
  await assertFails(getDocs(query(collection(db, 'giftCards'), limit(10))));
  await assertFails(getDocs(query(collection(signed('admin'), 'giftCards'), limit(10))));
  await assertFails(updateDoc(card, { balance: 999999 }));
  await assertFails(setDoc(document(db, 'giftCards/' + 'b'.repeat(64)), { balance: 1000 }));
  await assertFails(updateDoc(document(db, 'memberships/alice'), { tier: 'gold' }));
  await assertSucceeds(getDoc(document(db, 'payments/alice-payment')));
  await assertFails(getDoc(document(signed('bob'), 'payments/alice-payment')));
  await assertFails(updateDoc(document(db, 'payments/alice-payment'), { status: 'paid' }));
});

test('Блокированный пользователь не читает заказы и не меняет блокировку', async () => {
  const db = signed('blocked');
  assert.equal((await assertSucceeds(getDoc(document(db, 'users/blocked')))).data().blocked, true);
  await assertFails(getDoc(document(db, 'orders/alice-order')));
  await assertFails(
    updateDoc(document(db, 'users/blocked'), { blocked: false, updatedAt: serverTimestamp() }),
  );
});
