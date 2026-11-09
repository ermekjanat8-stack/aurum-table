import { CONFIG } from './config.js';

const staffRoles = ['admin', 'operator'];
const localHost = (hostname) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);

export function createPayment({ method, orderId, amount }, options = {}) {
  if (!/^[a-f0-9-]{36}$/.test(orderId) || !Number.isInteger(amount) || amount < 0)
    throw Object.assign(new Error('payment/validation'), { code: 'payment/validation' });
  if (['cash', 'terminal'].includes(method))
    return { provider: 'manual', method, orderId, amount, status: 'pending' };
  const hostname = options.hostname ?? globalThis.location?.hostname ?? '';
  const mockEnabled = options.mockEnabled ?? CONFIG.payments.mockEnabled;
  const demoMode = options.demoMode ?? CONFIG.demoMode;
  if (method === 'mock' && mockEnabled && demoMode && localHost(hostname))
    return { provider: 'mock', method, orderId, amount, status: 'pending' };
  throw Object.assign(new Error('payment/unavailable'), { code: 'payment/unavailable' });
}

export function confirmPayment(payment, { role, amount }) {
  if (
    !staffRoles.includes(role) ||
    payment?.status !== 'pending' ||
    !Number.isInteger(amount) ||
    amount !== payment.amount
  )
    throw Object.assign(new Error('payment/validation'), { code: 'payment/validation' });
  return { ...payment, status: 'paid' };
}

export function refund(payment, { role, amount, reason }) {
  if (
    !staffRoles.includes(role) ||
    payment?.status !== 'paid' ||
    amount !== payment.amount ||
    typeof reason !== 'string' ||
    reason.trim().length < 3 ||
    reason.trim().length > 300
  )
    throw Object.assign(new Error('payment/validation'), { code: 'payment/validation' });
  return { ...payment, status: 'refunded', reason: reason.trim() };
}
