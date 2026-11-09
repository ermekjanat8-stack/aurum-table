import { CONFIG } from '../config.js';

export const STAFF_ROLES = ['admin', 'operator', 'manager', 'courier'];
export const ACTIVE_STATUSES = ['new', 'preparing', 'ready', 'on_way'];
export const NEXT_STATUS = {
  new: 'preparing',
  preparing: 'ready',
  ready: 'on_way',
  on_way: 'delivered',
};
export function adminError(code) {
  return Object.assign(new Error(code), { code: `admin/${code}` });
}
export function dayKey(now = Date.now()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: CONFIG.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
export function transitionAllowed(profile, order, status) {
  if (!profile || profile.blocked || !STAFF_ROLES.includes(profile.role)) return false;
  if (profile.role === 'manager' && order.restaurantId !== profile.restaurantId) return false;
  if (
    profile.role === 'courier' &&
    (order.courierId !== profile.uid || order.status !== 'on_way' || status !== 'delivered')
  )
    return false;
  return (
    NEXT_STATUS[order.status] === status ||
    (status === 'cancelled' && ACTIVE_STATUSES.includes(order.status) && profile.role !== 'courier')
  );
}
export function emptyStats(day) {
  return { day, confirmed: 0, delivered: 0, cancelled: 0, revenue: 0, bonusPoints: 0 };
}
export function nextStats(current, order, status, bonus) {
  return {
    ...current,
    confirmed: current.confirmed + Number(order.status === 'new' && status === 'preparing'),
    delivered: current.delivered + Number(status === 'delivered'),
    cancelled: current.cancelled + Number(status === 'cancelled'),
    revenue: current.revenue + (status === 'delivered' ? order.total : 0),
    bonusPoints: current.bonusPoints + bonus,
  };
}
export function validateConfirmation(order, dishes, restaurants, policy, details) {
  for (const line of order.items) {
    const dish = dishes.find((value) => value.id === line.dishId),
      restaurant = restaurants.find((value) => value.id === line.restaurantId);
    const option = line.optionIndex < 0 ? null : dish?.options?.[line.optionIndex];
    if (!dish?.available || !restaurant?.active || dish.soldToday + line.quantity > dish.dailyLimit)
      throw adminError('stock');
    if (line.unitPrice !== dish.price + (option?.price || 0) || (line.optionIndex >= 0 && !option))
      throw adminError('price-changed');
    if (dish.alcohol && (!policy.alcoholEnabled || !details.ageConfirmed))
      throw adminError('validation');
  }
  for (const group of order.groups) {
    const restaurant = restaurants.find((value) => value.id === group.restaurantId);
    if (group.deliveryFee !== restaurant.deliveryFee || group.subtotal < restaurant.minOrder)
      throw adminError('price-changed');
  }
  const subtotal = order.items.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  if (
    subtotal !== order.subtotal ||
    order.total !== subtotal + order.deliveryFee - order.discount + order.extras + order.tip
  )
    throw adminError('price-changed');
}
