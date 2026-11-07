import { ALLERGENS, DIETS } from './catalog.js';
import { cleanLines, orderError } from './order-model.js';

export const ACCOUNT_LIMITS = Object.freeze({ addresses: 3, favorites: 20, pageSize: 10 });
export const RESTRICTIONS = [
  ...ALLERGENS.map((code) => `allergen:${code}`),
  ...DIETS.map((code) => `diet:${code}`),
];
// Служебные значения совпадают с Rules; перевод интерфейса не меняет протокол очистки.
export const ANONYMOUS_ADDRESS = Object.freeze({
  street: 'Удалено',
  house: '—',
  apartment: '',
  entrance: '',
  floor: '',
  comment: '',
  coords: { lat: 0, lng: 0 },
});
export function accountError(code) {
  return Object.assign(new Error(code), { code: `account/${code}` });
}
export function savedAddress(input) {
  const result = {};
  for (const [key, minimum, maximum] of [
    ['id', 1, 80],
    ['label', 2, 40],
    ['street', 3, 120],
    ['house', 1, 20],
    ['apartment', 0, 20],
    ['entrance', 0, 10],
    ['floor', 0, 10],
    ['comment', 0, 300],
  ]) {
    const value = String(input[key] || '').trim();
    if (value.length < minimum || value.length > maximum || /[\r\n\t]/.test(value))
      throw accountError('validation');
    result[key] = value;
  }
  if (!/^[\w-]+$/.test(result.id)) throw accountError('validation');
  result.coords = { lat: Number(input.coords?.lat), lng: Number(input.coords?.lng) };
  if (
    !Number.isFinite(result.coords.lat) ||
    !Number.isFinite(result.coords.lng) ||
    Math.abs(result.coords.lat) > 90 ||
    Math.abs(result.coords.lng) > 180
  )
    throw accountError('validation');
  return result;
}
export function validRestrictions(values) {
  if (
    !Array.isArray(values) ||
    new Set(values).size !== values.length ||
    values.some((code) => !RESTRICTIONS.includes(code))
  )
    throw accountError('validation');
  return [...values];
}
export function repeatLines(order, catalog) {
  const lines = cleanLines(
    order.items.map((item) => ({
      dishId: item.dishId,
      optionIndex: item.optionIndex,
      quantity: item.quantity,
      note: item.note || '',
    })),
  );
  for (const line of lines) {
    const dish = catalog.dishes.find((value) => value.id === line.dishId);
    if (
      !dish?.available ||
      !catalog.restaurants.some((value) => value.id === dish.restaurantId && value.active) ||
      dish.dailyLimit - dish.soldToday < line.quantity ||
      (line.optionIndex >= 0 && !dish.options?.[line.optionIndex])
    )
      throw accountError('repeat-unavailable');
  }
  if (!lines.length || lines.length > 2) throw orderError('selection');
  return lines;
}
export function dietaryWarnings(lines, catalog, restrictions = []) {
  return lines.flatMap((line) => {
    const dish = catalog.dishes.find((value) => value.id === line.dishId);
    if (!dish) return [];
    return restrictions
      .filter((restriction) => {
        const [type, code] = restriction.split(':');
        return type === 'allergen' ? dish.allergens?.includes(code) : !dish.dietary?.includes(code);
      })
      .map((restriction) => ({ name: dish.name, restriction }));
  });
}
