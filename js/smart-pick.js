import {
  catalogRepository,
  DIETS,
  ALLERGENS,
  CUISINES,
  messageKey,
  currentSeason,
} from './catalog.js';
import { pickMatches } from './client-tools-model.js';
import { dishCard, restaurantCard } from './catalog-view.js';
import { getFirebase } from './firebase-config.js';
import { el } from './ui.js';
import { t } from './i18n.js';

function fieldset(title, control, index) {
  const node = el('fieldset', { class: 'pick-step', 'data-step': index, hidden: index !== 0 });
  node.append(el('legend', {}, title), control);
  return node;
}
function choice(name, values, labelMap = (value) => value, type = 'select') {
  const wrap = el('div', {
    class: type === 'checkbox' ? 'pick-choices allergen-list' : 'catalog-field',
  });
  if (type === 'select') {
    const select = el('select', { name, required: 'required' });
    select.append(el('option', { value: '' }, t('smartPickChoose')));
    for (const value of values.filter(Boolean))
      select.append(el('option', { value }, labelMap(value)));
    wrap.append(select);
  } else {
    for (const value of values) {
      const label = el('label', { class: 'check' });
      label.append(el('input', { type: 'checkbox', name, value }), el('span', {}, labelMap(value)));
      wrap.append(label);
    }
  }
  return wrap;
}

export async function initSmartPick({ repository = catalogRepository } = {}) {
  const root = document.querySelector('[data-smart-pick-root]');
  if (!root) return;
  let catalog,
    season = currentSeason();
  try {
    catalog = await repository.load();
    try {
      const { db, dbSdk } = await getFirebase();
      const policy = await dbSdk.getDocFromServer(dbSdk.doc(db, 'settings', 'ordering'));
      if (policy.exists()) season = currentSeason(new Date(), policy.data().manualSeason || 'auto');
    } catch {
      /* Подбор использует календарный сезон, если настройка недоступна. */
    }
  } catch {
    root.replaceChildren(el('p', { class: 'notice' }, t('smartPickLoadError')));
    return;
  }
  const form = el('form', { class: 'smart-pick-form' });
  const steps = [
    fieldset(
      t('smartPickOccasion'),
      choice('occasion', ['birthday', 'anniversary', 'date-night', 'business'], (value) =>
        t(`smartPickOccasion_${value}`),
      ),
      0,
    ),
    fieldset(
      t('smartPickGuests'),
      choice('guests', ['1', '2', '4', '6+'], (value) => value),
      1,
    ),
    fieldset(
      t('smartPickBudget'),
      choice('budget', ['15000', '28000', '45000', '1000000'], (value) =>
        t(`smartPickBudget_${value}`),
      ),
      2,
    ),
    fieldset(
      t('smartPickCuisine'),
      choice('cuisine', ['', ...CUISINES], (value) =>
        value ? t(messageKey('cuisine', value)) : t('smartPickAny'),
      ),
      3,
    ),
    fieldset(
      t('smartPickHeat'),
      choice('heat', ['', 'mild', 'spicy'], (value) =>
        value ? t(`smartPickHeat_${value}`) : t('smartPickAny'),
      ),
      4,
    ),
    fieldset(
      t('smartPickDiet'),
      choice('diet', ['', ...DIETS], (value) =>
        value ? t(messageKey('diet', value)) : t('smartPickAny'),
      ),
      5,
    ),
    fieldset(
      t('smartPickAllergens'),
      choice('allergens', ALLERGENS, (value) => t(messageKey('allergen', value)), 'checkbox'),
      6,
    ),
    fieldset(
      t('smartPickFormat'),
      choice('format', ['delivery', 'reservation', 'chefHome'], (value) =>
        t(`smartPickFormat_${value}`),
      ),
      7,
    ),
  ];
  steps[6].dataset.optional = 'true';
  const progress = el('p', { class: 'pick-progress', role: 'status', 'aria-live': 'polite' });
  const controls = el('div', { class: 'pick-controls' });
  const back = el('button', { type: 'button', class: 'btn btn-outline' }, t('smartPickBack'));
  const next = el('button', { type: 'button', class: 'btn btn-primary' }, t('smartPickNext'));
  const results = el('div', { class: 'smart-pick-results', 'aria-live': 'polite', hidden: '' });
  let index = 0;
  const updateStep = () => {
    steps.forEach((step, stepIndex) => (step.hidden = stepIndex !== index));
    progress.textContent = t('smartPickProgress', { step: index + 1, total: steps.length });
    back.hidden = index === 0;
    next.textContent = index === steps.length - 1 ? t('smartPickShow') : t('smartPickNext');
  };
  form.append(...steps, progress, controls);
  controls.append(back, next);
  root.replaceChildren(form, results);
  updateStep();
  const showResults = () => {
    const data = new FormData(form);
    const preferences = {
      occasion: data.get('occasion'),
      guests: data.get('guests'),
      budget: data.get('budget'),
      cuisine: data.get('cuisine'),
      heat: data.get('heat'),
      diet: data.get('diet'),
      allergens: data.getAll('allergens'),
      format: data.get('format'),
      season,
    };
    const picks = pickMatches(catalog, preferences);
    form.hidden = true;
    progress.textContent = t('smartPickReasoning', {
      season: t(messageKey('season', season)),
    });
    results.hidden = false;
    const explanation = el('p', { class: 'section-intro' }, progress.textContent);
    const restaurantBlock = el('section', { class: 'section' });
    restaurantBlock.append(el('h2', {}, t('smartPickRestaurants')));
    const restaurants = el('div', { class: 'restaurant-grid' });
    restaurants.append(
      ...picks.restaurants.map((restaurant) => restaurantCard(restaurant, catalog)),
    );
    if (!picks.restaurants.length)
      restaurants.append(el('p', { class: 'empty-state' }, t('smartPickEmpty')));
    restaurantBlock.append(restaurants);
    const dishBlock = el('section', { class: 'section' });
    dishBlock.append(el('h2', {}, t('smartPickDishes')));
    const dishes = el('div', { class: 'dish-grid' });
    for (const dish of picks.dishes) {
      const card = dishCard(dish);
      const reasons = el(
        'p',
        { class: 'catalog-meta' },
        t('smartPickWhy', {
          reasons:
            dish.reasons.map((reason) => t(`smartPickReason_${reason}`)).join(' · ') ||
            t('smartPickReason_match'),
        }),
      );
      card.querySelector('.dish-card-body')?.append(reasons);
      dishes.append(card);
    }
    if (!picks.dishes.length) dishes.append(el('p', { class: 'empty-state' }, t('smartPickEmpty')));
    dishBlock.append(dishes);
    const restart = el(
      'button',
      { type: 'button', class: 'btn btn-outline' },
      t('smartPickRestart'),
    );
    restart.addEventListener('click', () => {
      form.reset();
      form.hidden = false;
      results.hidden = true;
      index = 0;
      updateStep();
    });
    results.replaceChildren(explanation, restaurantBlock, dishBlock, restart);
  };
  next.addEventListener('click', () => {
    const current = steps[index];
    if (
      !current.dataset.optional &&
      !current.querySelector('[name]:checked') &&
      !current.querySelector('select')?.value
    ) {
      current.querySelector('select')?.reportValidity();
      return;
    }
    if (index === steps.length - 1) showResults();
    else {
      index++;
      updateStep();
    }
  });
  back.addEventListener('click', () => {
    index = Math.max(0, index - 1);
    updateStep();
  });
  form.addEventListener('submit', (event) => event.preventDefault());
}
