import { catalogRepository, messageKey } from './catalog.js';
import { money, restaurantUrl } from './catalog-view.js';
import { CLIENT_TOOL_LIMITS, normalizeCompareIds, toggleCompareId } from './client-tools-model.js';
import { el } from './ui.js';
import { t } from './i18n.js';
import { showToast } from './toast.js';

const KEY = 'aurum:compare:v1';
const safeRead = () => {
  try {
    return normalizeCompareIds(JSON.parse(localStorage.getItem(KEY) || '[]'));
  } catch {
    return [];
  }
};
function safeWrite(ids) {
  try {
    localStorage.setItem(KEY, JSON.stringify(normalizeCompareIds(ids)));
    return true;
  } catch {
    return false;
  }
}

export function initCompare() {
  let ids = safeRead();
  const panel = el('aside', { class: 'compare-dock', 'aria-live': 'polite', hidden: '' });
  const update = () => {
    for (const button of document.querySelectorAll('[data-compare-id]')) {
      const selected = ids.includes(button.dataset.compareId);
      button.setAttribute('aria-pressed', String(selected));
      const label = t(selected ? 'compareRemove' : 'compareAdd');
      if (button.textContent !== label) button.textContent = label;
    }
    panel.hidden = ids.length === 0;
    panel.replaceChildren(
      el('span', {}, t('compareSelected', { count: ids.length, max: CLIENT_TOOL_LIMITS.compare })),
    );
    const link = el('a', { class: 'btn btn-primary', href: '/compare.html' }, t('compareOpen'));
    panel.append(link);
  };
  const click = (event) => {
    const button = event.target.closest('[data-compare-id]');
    if (!button) return;
    try {
      ids = toggleCompareId(ids, button.dataset.compareId);
      if (!safeWrite(ids)) throw new Error('storage');
      update();
    } catch (error) {
      showToast(t(error.message === 'compare-limit' ? 'compareLimit' : 'compareStorage'));
    }
  };
  document.addEventListener('click', click);
  document.body.append(panel);
  const observer = new MutationObserver(update);
  const contentRoot = document.querySelector(
    '[data-catalog-root], [data-smart-pick-root], [data-wishlist-root]',
  );
  if (contentRoot) observer.observe(contentRoot, { childList: true, subtree: true });
  update();
  window.addEventListener(
    'pagehide',
    () => {
      observer.disconnect();
      document.removeEventListener('click', click);
    },
    { once: true },
  );
}

function comparisonCell(label, values, { key, compare = true } = {}) {
  const row = el('div', { class: 'compare-row' });
  row.append(el('h3', {}, label));
  const normalized = values.map((value) => String(value ?? '—'));
  const different = compare && new Set(normalized).size > 1;
  for (const value of normalized)
    row.append(el('p', { class: different ? 'is-different' : '' }, value));
  row.dataset.compareKey = key || '';
  return row;
}

export async function initComparePage({ repository = catalogRepository } = {}) {
  const root = document.querySelector('[data-compare-root]');
  if (!root) return;
  let catalog;
  try {
    catalog = await repository.load();
  } catch {
    root.replaceChildren(el('p', { class: 'notice' }, t('compareLoadError')));
    return;
  }
  let ids = safeRead();
  const render = () => {
    const dishes = ids.map((id) => catalog.dishes.find((dish) => dish.id === id)).filter(Boolean);
    const active = dishes.slice(0, CLIENT_TOOL_LIMITS.compare);
    const header = el('div', { class: 'compare-row compare-heading' });
    header.append(el('h2', {}, t('compareAttributes')));
    for (const dish of active) {
      const cell = el('div', { class: 'compare-product' });
      cell.append(
        el('a', { class: 'text-link', href: restaurantUrl(dish.restaurantId, dish.id) }, dish.name),
        el(
          'button',
          { type: 'button', class: 'text-link', 'data-remove-compare': dish.id },
          t('compareRemove'),
        ),
      );
      header.append(cell);
    }
    if (active.length < CLIENT_TOOL_LIMITS.compare)
      header.append(el('p', { class: 'field-help' }, t('compareAddHint')));
    if (!active.length) {
      root.replaceChildren(
        el('h2', {}, t('compareEmpty')),
        el('p', {}, t('compareEmptyBody')),
        el('a', { class: 'btn btn-outline', href: '/restaurants.html' }, t('navRestaurants')),
      );
      return;
    }
    const rows = [
      comparisonCell(
        t('compareRestaurant'),
        active.map(
          (dish) =>
            catalog.restaurants.find((restaurant) => restaurant.id === dish.restaurantId)?.name,
        ),
        { key: 'restaurant' },
      ),
      comparisonCell(
        t('comparePrice'),
        active.map((dish) => money(dish.price)),
        { key: 'price' },
      ),
      comparisonCell(
        t('compareWeight'),
        active.map((dish) => `${dish.weight} ${t('compareGrams')}`),
        { key: 'weight' },
      ),
      comparisonCell(
        t('compareDiet'),
        active.map(
          (dish) =>
            dish.dietary.map((code) => t(messageKey('diet', code))).join(', ') ||
            t('compareNoDiet'),
        ),
        { key: 'diet' },
      ),
      comparisonCell(
        t('compareAllergens'),
        active.map(
          (dish) =>
            dish.allergens.map((code) => t(messageKey('allergen', code))).join(', ') ||
            t('dishNoAllergens'),
        ),
        { key: 'allergens' },
      ),
      comparisonCell(
        t('compareSeason'),
        active.map((dish) => dish.seasons.map((code) => t(messageKey('season', code))).join(', ')),
        { key: 'season' },
      ),
      comparisonCell(
        t('compareCookTime'),
        active.map((dish) => `${dish.cookTime} ${t('compareMinutes')}`),
        { key: 'cookTime' },
      ),
      comparisonCell(
        t('dishNutrition'),
        active.map(
          (dish) =>
            `${dish.nutrition.kcal} ${t('compareKcal')} · ${t('compareProtein')}${dish.nutrition.protein} · ${t('compareFat')}${dish.nutrition.fat} · ${t('compareCarbs')}${dish.nutrition.carbs}`,
        ),
        { key: 'nutrition' },
      ),
    ];
    root.replaceChildren(header, ...rows);
  };
  const click = (event) => {
    const button = event.target.closest('[data-remove-compare]');
    if (!button) return;
    ids = ids.filter((id) => id !== button.dataset.removeCompare);
    safeWrite(ids);
    render();
  };
  document.addEventListener('click', click);
  window.addEventListener('pagehide', () => document.removeEventListener('click', click), {
    once: true,
  });
  render();
}
