import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmPayment, createPayment, refund } from '../js/payments.js';

const orderId = 'e479ccf4-609f-4d66-b288-474e29e262b7';

test('ручные способы создают только ожидающий платёж без реквизитов карты', () => {
  assert.deepEqual(createPayment({ method: 'cash', orderId, amount: 12000 }), {
    provider: 'manual',
    method: 'cash',
    orderId,
    amount: 12000,
    status: 'pending',
  });
  assert.throws(() => createPayment({ method: 'card', orderId, amount: 12000 }));
});

test('mock доступен только при явном флаге демо-режима на loopback', () => {
  const input = { method: 'mock', orderId, amount: 12000 };
  assert.throws(() =>
    createPayment(input, { mockEnabled: true, demoMode: true, hostname: 'example.com' }),
  );
  assert.equal(
    createPayment(input, { mockEnabled: true, demoMode: true, hostname: '127.0.0.1' }).provider,
    'mock',
  );
  assert.throws(() =>
    createPayment(input, { mockEnabled: false, demoMode: true, hostname: 'localhost' }),
  );
});

test('оплату подтверждает персонал на точную сумму; возврат сохраняет причину', () => {
  const pending = createPayment({ method: 'terminal', orderId, amount: 12000 });
  assert.throws(() => confirmPayment(pending, { role: 'customer', amount: 12000 }));
  assert.throws(() => confirmPayment(pending, { role: 'operator', amount: 11999 }));
  const paid = confirmPayment(pending, { role: 'operator', amount: 12000 });
  assert.equal(paid.status, 'paid');
  assert.equal(
    refund(paid, { role: 'admin', amount: 12000, reason: 'Отмена заказа' }).status,
    'refunded',
  );
  assert.throws(() => refund(paid, { role: 'courier', amount: 12000, reason: 'Отмена заказа' }));
});
