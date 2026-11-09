import { CONFIG } from './config.js';
import { normalizeName, normalizePhone } from './validators.js';

export const DEFAULT_ORDERING = {
  zone: { south: 43.17, north: 43.32, west: 76.82, east: 77.04 },
  center: { lat: 43.2389, lng: 76.945 },
  utcOffsetMinutes: 300,
  openMinute: 720,
  closeMinute: 1320,
  preorderDays: 14,
  slotMinutes: 60,
  candlePrice: 1500,
  alcoholEnabled: false,
  paymentMethods: ['cash', 'terminal'],
  manualSeason: 'auto',
};
export function orderError(code) {
  return Object.assign(new Error(code), { code: `order/${code}` });
}
export function splitOrderPayload(data, policy) {
  const {
    name,
    phone,
    address,
    deliveryMode,
    deliveryAt,
    occasion,
    greetingCard,
    candle,
    ageConfirmed,
    bonusRequested,
    paymentMethod,
    ...core
  } = data;
  const itemNames = core.items.map((line) => line.name),
    itemNotes = core.items.map((line) => line.note);
  core.giftCardUsed ??= 0;
  core.giftCardHash ??= '';
  core.items = core.items.map(({ dishId, optionIndex, quantity, restaurantId, unitPrice }) => ({
    dishId,
    optionIndex,
    quantity,
    restaurantId,
    unitPrice,
  }));
  return {
    core,
    details: {
      userId: core.userId,
      name,
      phone,
      address,
      deliveryMode,
      deliveryAt,
      occasion,
      greetingCard,
      candle,
      ageConfirmed,
      bonusRequested,
      paymentMethod,
      extras: core.extras,
      tip: core.tip,
      alcoholAllowed: policy.alcoholEnabled,
      createdAt: core.createdAt,
      itemNames,
      itemNotes,
    },
  };
}
export function hydrateOrder(core, details) {
  return {
    ...core,
    ...details,
    items: core.items.map((line, index) => ({
      ...line,
      name: details.itemNames[index],
      note: details.itemNotes[index],
      lineTotal: line.unitPrice * line.quantity,
    })),
  };
}
export const lineKey = (line) => `${line.dishId}:${line.optionIndex}`;
export function cleanLines(value) {
  if (!Array.isArray(value) || value.length > CONFIG.orders.maxCartLines)
    throw orderError('cart-full');
  const keys = new Set();
  return value.map((line) => {
    if (
      !line ||
      !/^[\w-]{1,80}$/.test(line.dishId) ||
      !Number.isInteger(line.optionIndex) ||
      line.optionIndex < -1 ||
      line.optionIndex > 9 ||
      !Number.isInteger(line.quantity) ||
      line.quantity < 1 ||
      line.quantity > 10 ||
      typeof line.note !== 'string' ||
      line.note.length > 200 ||
      keys.has(lineKey(line))
    )
      throw orderError('validation');
    keys.add(lineKey(line));
    return {
      dishId: line.dishId,
      optionIndex: line.optionIndex,
      quantity: line.quantity,
      note: line.note,
    };
  });
}
export function mergeLines(first, second) {
  const merged = new Map(cleanLines(first).map((line) => [lineKey(line), line]));
  for (const line of cleanLines(second)) {
    const previous = merged.get(lineKey(line));
    merged.set(lineKey(line), {
      ...line,
      quantity: Math.max(line.quantity, previous?.quantity || 0),
      note: line.note || previous?.note || '',
    });
  }
  return cleanLines([...merged.values()]);
}
export function inZone(coords, policy) {
  return (
    Number.isFinite(coords?.lat) &&
    Number.isFinite(coords?.lng) &&
    coords.lat >= policy.zone.south &&
    coords.lat <= policy.zone.north &&
    coords.lng >= policy.zone.west &&
    coords.lng <= policy.zone.east
  );
}
export function localDay(now = Date.now()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: CONFIG.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
export function slotMillis(date, time, policy) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:00$/.test(time)) throw orderError('validation');
  const result = Date.parse(`${date}T${time}:00+05:00`);
  if (!Number.isFinite(result) || localDay(result) !== date || policy.utcOffsetMinutes !== 300)
    throw orderError('validation');
  return result;
}
export function validSchedule(mode, millis, policy, now = Date.now()) {
  const value = mode === 'asap' ? now : millis;
  const minute = Math.floor(((value + policy.utcOffsetMinutes * 60000) % 86400000) / 60000);
  return (
    minute >= policy.openMinute &&
    minute + 60 <= policy.closeMinute &&
    (mode === 'asap' ||
      (mode === 'slot' &&
        value >= now + 3600000 &&
        value <= now + policy.preorderDays * 86400000 &&
        minute % 60 === 0))
  );
}
export function calculateOrder(
  lines,
  catalog,
  policy,
  { promo = null, candle = false, tip = 0 } = {},
) {
  cleanLines(lines);
  if (!lines.length || lines.length > CONFIG.orders.maxDistinctItems) throw orderError('selection');
  if (new Set(lines.map((line) => line.dishId)).size !== lines.length)
    throw orderError('selection');
  const groups = new Map();
  const items = lines.map((line) => {
    const dish = catalog.dishes.find((item) => item.id === line.dishId);
    const restaurant = dish && catalog.restaurants.find((item) => item.id === dish.restaurantId);
    const option = line.optionIndex >= 0 ? dish?.options?.[line.optionIndex] : null;
    if (
      !dish?.available ||
      !restaurant?.active ||
      (line.optionIndex >= 0 && !option) ||
      lines
        .filter((item) => item.dishId === line.dishId)
        .reduce((sum, item) => sum + item.quantity, 0) >
        dish.dailyLimit - dish.soldToday
    )
      throw orderError('unavailable');
    if (dish.alcohol && !policy.alcoholEnabled) throw orderError('alcohol');
    const unitPrice = dish.price + (option?.price || 0);
    if (
      ![unitPrice, restaurant.deliveryFee, restaurant.minOrder].every(
        (amount) => Number.isSafeInteger(amount) && amount >= 0,
      )
    )
      throw orderError('validation');
    const group = groups.get(restaurant.id) || {
      restaurantId: restaurant.id,
      name: restaurant.name,
      subtotal: 0,
      deliveryFee: restaurant.deliveryFee,
      deliveryMinutes: restaurant.deliveryMinutes,
      status: 'new',
    };
    group.subtotal += unitPrice * line.quantity;
    groups.set(restaurant.id, group);
    return {
      ...line,
      restaurantId: restaurant.id,
      name: dish.name,
      unitPrice,
      lineTotal: unitPrice * line.quantity,
      alcohol: dish.alcohol === true,
    };
  });
  if (groups.size > CONFIG.orders.maxRestaurants) throw orderError('selection');
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const deliveryFee = [...groups.values()].reduce((sum, group) => sum + group.deliveryFee, 0);
  if (!Number.isInteger(tip) || tip < 0 || tip > 50000) throw orderError('validation');
  let discount = 0;
  if (promo) {
    if (
      !promo.active ||
      promo.percent < 1 ||
      promo.percent > 50 ||
      subtotal < promo.minSubtotal ||
      promo.limitPerUser !== 1
    )
      throw orderError('promo');
    discount = Math.min(Math.floor((subtotal * promo.percent) / 100), promo.maxDiscount);
  }
  return {
    items,
    groups: [...groups.values()],
    restaurantIds: [...groups.keys()],
    subtotal,
    deliveryFee,
    discount,
    extras: candle ? policy.candlePrice : 0,
    tip,
    total: subtotal + deliveryFee - discount + (candle ? policy.candlePrice : 0) + tip,
    etaMinutes: Math.max(...[...groups.values()].map((group) => group.deliveryMinutes)),
  };
}
export function checkoutValues(input, policy, now = Date.now()) {
  const name = normalizeName(input.name),
    phone = normalizePhone(input.phone);
  const address = {
    street: String(input.street || '').trim(),
    house: String(input.house || '').trim(),
    apartment: String(input.apartment || '').trim(),
    entrance: String(input.entrance || '').trim(),
    floor: String(input.floor || '').trim(),
    comment: String(input.comment || '').trim(),
    coords: { lat: Number(input.lat), lng: Number(input.lng) },
  };
  const deliveryMode = input.deliveryMode;
  const deliveryMillis = deliveryMode === 'slot' ? slotMillis(input.date, input.time, policy) : now;
  if (
    name.length < 2 ||
    name.length > 80 ||
    !/^\+7\d{10}$/.test(phone) ||
    address.street.length < 3 ||
    address.street.length > 120 ||
    !address.house.length ||
    address.house.length > 20 ||
    address.apartment.length > 20 ||
    address.entrance.length > 10 ||
    address.floor.length > 10 ||
    address.comment.length > 300 ||
    !validSchedule(deliveryMode, deliveryMillis, policy, now) ||
    !policy.paymentMethods.includes(input.paymentMethod) ||
    !['none', 'birthday', 'anniversary', 'business', 'proposal'].includes(input.occasion) ||
    typeof input.greetingCard !== 'string' ||
    input.greetingCard.length > 300
  )
    throw orderError('validation');
  if (!inZone(address.coords, policy)) throw orderError('zone');
  return {
    name,
    phone,
    address,
    deliveryMode,
    deliveryMillis,
    paymentMethod: input.paymentMethod,
    occasion: input.occasion,
    greetingCard: input.greetingCard.trim(),
    candle: input.candle === true,
    tip: Number(input.tip || 0),
    ageConfirmed: input.ageConfirmed === true,
    bonusRequested: Number(input.bonusRequested || 0),
  };
}
