import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { newClient, projectId, firestoreHost } from './emulator-helpers.mjs';
import { createDatabase } from '../js/db.js';
import { createPremiumService } from '../js/premium.js';
import { createOrderService } from '../js/orders.js';
import { localDay } from '../js/order-model.js';
import { seedEmulator } from '../scripts/seed-emulator.mjs';

let environment;
const clients = [];
async function account(name, role = 'customer', restaurantId = '') {
  const value = await newClient(`premium-${name}`);
  clients.push(value);
  await value.authSdk.createUserWithEmailAndPassword(
    value.auth,
    `premium-${name}@example.test`,
    'Premium emulator passphrase 2026!',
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
function localSlot(days = 2, hour = 14, minute = 0) {
  const day = localDay(Date.now() + days * 86400000);
  return Date.parse(
    `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:00`,
  );
}
function orderInput() {
  return {
    name: 'Демо Гость',
    phone: '+77012345678',
    street: 'Демо улица',
    house: '1',
    apartment: '',
    entrance: '',
    floor: '',
    comment: '',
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
  };
}
before(async () => {
  const [host, port] = firestoreHost.split(':');
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { host, port: Number(port) },
  });
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
});
after(async () => {
  await seedEmulator({ projectId, host: firestoreHost, overwrite: true });
  await Promise.all(clients.map((value) => value.cleanup()));
  await environment?.cleanup();
});

test('бронь атомарно занимает последний стол и отмена освобождает его', async () => {
  const first = await account('booking-first');
  const second = await account('booking-second');
  const manager = await account('booking-manager', 'manager', 'aurum-noir');
  await environment.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'restaurants', 'aurum-noir'), { tablesPerSlot: 1 });
  });
  const startsAt = localSlot(),
    services = [createPremiumService(async () => first), createPremiumService(async () => second)];
  const results = await Promise.allSettled(
    services.map((service, index) =>
      service.createReservation({
        restaurantId: 'aurum-noir',
        startsAt,
        guests: 2,
        name: `Гость ${index}`,
        phone: '+77012345678',
      }),
    ),
  );
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(results.filter((item) => item.status === 'rejected').length, 1);
  const booking = results.find((item) => item.status === 'fulfilled').value;
  const slot = await getDoc(doc(first.db, 'slots', booking.slotId));
  assert.equal(slot.data().booked, 1);
  await createPremiumService(async () => manager).setReservationStatus({
    id: booking.id,
    status: 'confirmed',
  });
  await createPremiumService(async () => manager).setReservationStatus({
    id: booking.id,
    status: 'cancelled',
  });
  assert.equal((await getDoc(doc(first.db, 'slots', booking.slotId))).data().booked, 0);
});

test('подарочный код не листается, хранится только хэш и списывается вместе с заказом один раз', async () => {
  const admin = await account('gift-admin', 'admin');
  const customer = await account('gift-customer');
  const administrator = createPremiumService(async () => admin);
  const userPremium = createPremiumService(async () => customer);
  const code = await administrator.issueGiftCard({
    amount: 50000,
    expiresAt: Date.now() + 180 * 86400000,
  });
  assert.match(code, /^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/);
  const preview = await userPremium.previewGiftCard(code);
  assert.equal(preview.balance, 50000);
  await assert.rejects(customer.dbSdk.getDocs(customer.dbSdk.collection(customer.db, 'giftCards')));
  const orderService = createOrderService(async () => customer);
  const order = await orderService.createOrder({
    id: randomUUID(),
    lines: [{ dishId: 'noir-wagyu', optionIndex: -1, quantity: 1, note: '' }],
    input: orderInput(),
    giftCard: { hash: preview.hash },
    expectedTotal: 0,
  });
  assert.equal(order.total, 0);
  assert.equal(order.giftCardUsed, 44500);
  assert.equal((await userPremium.previewGiftCard(code)).balance, 5500);
  const card = await getDoc(doc(customer.db, 'giftCards', preview.hash));
  assert.equal(card.data().balance, 5500);
});

test('Gold Club поступает как заявка и активируется администратором атомарно', async () => {
  const customer = await account('membership-customer');
  const admin = await account('membership-admin', 'admin');
  const customerService = createPremiumService(async () => customer);
  const adminService = createPremiumService(async () => admin);
  await customerService.requestMembership({ tier: 'gold', period: 'year' });
  const profileRef = doc(customer.db, 'users', customer.auth.currentUser.uid);
  await assert.rejects(updateDoc(profileRef, { membershipTier: 'black' }));
  const requests = await adminService.listStaffRecords({ collection: 'membershipRequests' });
  assert.equal(requests.items.length, 1);
  await adminService.resolveMembership({ uid: customer.auth.currentUser.uid, approved: true });
  assert.equal((await getDoc(profileRef)).data().membershipTier, 'gold');
  assert.equal(
    (await getDoc(doc(customer.db, 'memberships', customer.auth.currentUser.uid))).data().status,
    'active',
  );
});
