import { currentSeason, isDishAvailable, normalizeSearch } from './catalog.js';

export const CLIENT_TOOL_LIMITS = Object.freeze({ favorites: 20, compare: 3 });
export const validFavoriteKey = (key) => /^(dish|restaurant):[\w-]{1,80}$/.test(key);

export function normalizeFavoriteKeys(values, limit = CLIENT_TOOL_LIMITS.favorites) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter(validFavoriteKey))].slice(0, limit);
}

export function toggleFavoriteKey(values, key) {
  if (!validFavoriteKey(key)) throw new TypeError('favorite-key');
  const current = normalizeFavoriteKeys(values);
  if (current.includes(key)) return current.filter((value) => value !== key);
  if (current.length >= CLIENT_TOOL_LIMITS.favorites) throw new RangeError('favorite-limit');
  return [...current, key];
}

export function normalizeCompareIds(values) {
  if (!Array.isArray(values)) return [];
  return [
    ...new Set(values.filter((id) => typeof id === 'string' && /^[\w-]{1,80}$/.test(id))),
  ].slice(0, CLIENT_TOOL_LIMITS.compare);
}

export function toggleCompareId(values, id) {
  if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) throw new TypeError('compare-id');
  const current = normalizeCompareIds(values);
  if (current.includes(id)) return current.filter((value) => value !== id);
  if (current.length >= CLIENT_TOOL_LIMITS.compare) throw new RangeError('compare-limit');
  return [...current, id];
}

export function pickMatches(catalog, preferences) {
  const excluded = new Set(preferences.allergens || []);
  const budget = Number(preferences.budget) || Infinity;
  const dishes = catalog.dishes
    .filter((dish) => isDishAvailable(dish))
    .filter((dish) => !dish.allergens?.some((allergen) => excluded.has(allergen)))
    .filter((dish) => !preferences.diet || dish.dietary?.includes(preferences.diet))
    .map((dish) => {
      const restaurant = catalog.restaurants.find(
        (item) => item.id === dish.restaurantId && item.active,
      );
      if (!restaurant || dish.price > budget) return null;
      if (preferences.cuisine && restaurant.cuisine !== preferences.cuisine) return null;
      if (preferences.format === 'reservation' && !restaurant.acceptsReservations) return null;
      if (preferences.format === 'chefHome' && !restaurant.acceptsChefHome) return null;
      let score = 1;
      const reasons = [];
      if (preferences.cuisine && restaurant.cuisine === preferences.cuisine) {
        score += 3;
        reasons.push('cuisine');
      }
      if (preferences.diet && dish.dietary?.includes(preferences.diet)) {
        score += 4;
        reasons.push('diet');
      }
      if (dish.price <= budget * 0.75) {
        score += 2;
        reasons.push('budget');
      }
      const spicy = dish.tags?.some((tag) => {
        const value = normalizeSearch(tag);
        return value === 'spicy' || value.includes('остр');
      });
      if (preferences.heat && spicy) {
        score += preferences.heat === 'spicy' ? 2 : -2;
        if (preferences.heat === 'spicy') reasons.push('heat');
      }
      if (dish.isSignature) {
        score += 1;
        reasons.push('signature');
      }
      if (dish.seasons?.includes(preferences.season || currentSeason())) {
        score += 1;
        reasons.push('seasonal');
      }
      if (preferences.guests === '6+' && restaurant.acceptsReservations) {
        score += 1;
        reasons.push('group');
      }
      if (preferences.occasion && dish.tags?.includes(preferences.occasion)) {
        score += 2;
        reasons.push('occasion');
      }
      return { ...dish, restaurant, score, reasons };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.price - b.price || a.id.localeCompare(b.id));
  const byRestaurant = new Map();
  for (const dish of dishes) {
    const item = byRestaurant.get(dish.restaurantId) || {
      ...dish.restaurant,
      score: 0,
      matches: [],
    };
    item.matches.push(dish);
    item.score += dish.score;
    byRestaurant.set(dish.restaurantId, item);
  }
  const restaurants = [...byRestaurant.values()]
    .sort((a, b) => b.score - a.score || b.stars - a.stars || a.id.localeCompare(b.id))
    .slice(0, 3);
  const selectedRestaurants = new Set(restaurants.map((restaurant) => restaurant.id));
  return {
    restaurants,
    dishes: dishes.filter((dish) => selectedRestaurants.has(dish.restaurantId)).slice(0, 5),
  };
}

export function returningWishlistItems(previous, current, season) {
  const old = new Map((Array.isArray(previous) ? previous : []).map((item) => [item.id, item]));
  const notices = [];
  for (const dish of current) {
    const prior = old.get(dish.id);
    if (!prior) continue;
    const wasAvailable = prior.available && prior.remaining > 0;
    const available = isDishAvailable(dish);
    if (!wasAvailable && available) notices.push({ type: 'dish_available', entityId: dish.id });
    const wasSeasonal = Boolean(prior.seasonal);
    const seasonal = Boolean(dish.seasons?.includes(season));
    if (!wasSeasonal && seasonal && available)
      notices.push({ type: 'dish_seasonal', entityId: dish.id });
  }
  return notices;
}

export function wishlistSnapshot(dishes, season) {
  return dishes.map((dish) => ({
    id: dish.id,
    available: Boolean(dish.available),
    remaining: Math.max(0, Number(dish.dailyLimit) - Number(dish.soldToday)),
    seasonal: Boolean(dish.seasons?.includes(season)),
  }));
}
