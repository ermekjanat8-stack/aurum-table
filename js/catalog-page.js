import { CONFIG } from './config.js';
import { t } from './i18n.js';
import { el } from './ui.js';
import {
  catalogRepository,
  filterCatalog,
  searchSuggestions,
  currentSeason,
  messageKey,
  DIETS,
  ALLERGENS,
  CUISINES,
  SECTIONS,
} from './catalog.js';
import {
  money,
  restaurantUrl,
  restaurantCard,
  dishCard,
  picture,
  renderSkeleton,
  stateMessage,
  createDishDialog,
} from './catalog-view.js';
import { attachVideoCover } from './catalog-media.js';
import { getFirebase } from './firebase-config.js';
import {
  restaurants as demoRestaurants,
  dishes as demoDishes,
  chefs as demoChefs,
  categories as demoCategories,
} from './demo-data.js';

const catalogTimeout = (promise, milliseconds) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Catalog request timed out')), milliseconds),
    ),
  ]);

function localDemoCatalog() {
  return {
    restaurants: demoRestaurants,
    dishes: demoDishes,
    chefs: demoChefs,
    categories: demoCategories,
    offline: true,
    cached: false,
    truncated: false,
  };
}

function selectField(name, label, choices, all = 'catalogAll') {
  const wrap = el('div', { class: 'catalog-field' });
  const select = el('select', { name, id: `filter-${name}` });
  select.append(el('option', { value: '' }, t(all)));
  for (const [value, text] of choices) select.append(el('option', { value }, text));
  wrap.append(el('label', { for: select.id }, t(label)), select);
  return wrap;
}
function checkField(name, label, value = '1') {
  const wrap = el('label', { class: 'check' });
  wrap.append(el('input', { type: 'checkbox', name, value }), el('span', {}, t(label)));
  return wrap;
}
function dietaryFields(form) {
  form.append(
    selectField(
      'diet',
      'catalogDiet',
      DIETS.map((code) => [code, t(messageKey('diet', code))]),
    ),
  );
  const details = el('details', { class: 'allergen-filter' });
  details.append(el('summary', {}, t('catalogAllergens')));
  const fieldset = el('fieldset', { class: 'allergen-list' });
  fieldset.append(el('legend', { class: 'sr-only' }, t('catalogAllergens')));
  for (const code of ALLERGENS)
    fieldset.append(checkField('allergens', messageKey('allergen', code), code));
  details.append(fieldset);
  form.append(details);
}
function readFilters(form) {
  const data = new FormData(form);
  return {
    q: String(data.get('q') || '').trim(),
    stars: data.get('stars'),
    cuisine: data.get('cuisine'),
    price: data.get('price'),
    delivery: data.get('delivery'),
    diet: data.get('diet'),
    allergens: data.getAll('allergens'),
    reservations: data.has('reservations'),
    chefHome: data.has('chefHome'),
    sort: data.get('sort') || 'stars',
  };
}
function clearFilters(form) {
  for (const field of form.elements) {
    if (!field.name) continue;
    if (field.type === 'checkbox') field.checked = false;
    else field.value = '';
  }
}
function restoreFilters(form) {
  const params = new URL(location.href).searchParams;
  for (const field of form.elements) {
    if (!field.name) continue;
    if (field.type === 'checkbox') field.checked = params.getAll(field.name).includes(field.value);
    else if (field.tagName === 'SELECT')
      field.value = [...field.options].some((option) => option.value === params.get(field.name))
        ? params.get(field.name)
        : '';
    else field.value = (params.get(field.name) || '').slice(0, 120);
  }
}
function persistFilters(form) {
  const url = new URL(location.href);
  for (const field of form.elements) if (field.name) url.searchParams.delete(field.name);
  for (const [key, value] of new FormData(form)) if (value) url.searchParams.append(key, value);
  history.replaceState(null, '', url);
}

function bindSuggestions(input, list, catalog) {
  let options = [],
    active = -1;
  function close() {
    active = -1;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function highlight() {
    [...list.children].forEach((item, index) =>
      item.setAttribute('aria-selected', String(index === active)),
    );
    if (active >= 0) input.setAttribute('aria-activedescendant', list.children[active].id);
    else input.removeAttribute('aria-activedescendant');
  }
  function choose(index) {
    const option = options[index];
    if (option)
      location.assign(
        restaurantUrl(
          option.type === 'restaurant' ? option.id : option.restaurantId,
          option.type === 'dish' ? option.id : null,
        ),
      );
  }
  const update = () => {
    options = searchSuggestions(catalog, input.value);
    active = -1;
    list.replaceChildren(
      ...options.map((option, index) => {
        const item = el(
          'li',
          { role: 'option', id: `suggestion-${index}`, 'aria-selected': 'false' },
          option.name,
        );
        item.addEventListener('pointerdown', (event) => event.preventDefault());
        item.addEventListener('click', () => choose(index));
        return item;
      }),
    );
    list.hidden = !options.length;
    input.setAttribute('aria-expanded', String(options.length > 0));
    input.removeAttribute('aria-activedescendant');
  };
  input.addEventListener('input', update);
  input.addEventListener('focus', update);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Enter' && active >= 0 && !list.hidden) {
      event.preventDefault();
      choose(active);
      return;
    }
    if (['ArrowDown', 'ArrowUp'].includes(event.key) && options.length) {
      event.preventDefault();
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      active =
        active < 0
          ? event.key === 'ArrowDown'
            ? 0
            : options.length - 1
          : (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      highlight();
      list.children[active].scrollIntoView?.({ block: 'nearest' });
    }
  });
  return close;
}

function renderRestaurants(root, catalog) {
  const form = el('form', {
    class: 'catalog-filters',
    role: 'search',
    'aria-label': t('restaurantsTitle'),
  });
  const search = el('div', { class: 'catalog-search' });
  const input = el('input', {
    type: 'search',
    name: 'q',
    id: 'catalog-search',
    maxlength: '120',
    autocomplete: 'off',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-controls': 'catalog-suggestions',
    'aria-expanded': 'false',
    'aria-describedby': 'search-help',
  });
  const suggestions = el('ul', {
    id: 'catalog-suggestions',
    class: 'search-suggestions',
    role: 'listbox',
    'aria-label': t('catalogSuggestions'),
    hidden: '',
  });
  search.append(
    el('label', { for: input.id }, t('catalogSearch')),
    input,
    el('p', { class: 'sr-only', id: 'search-help' }, t('catalogSearchHelp')),
    suggestions,
  );
  form.append(
    search,
    selectField(
      'stars',
      'catalogStars',
      [3, 2, 1].map((value) => [value, '★'.repeat(value)]),
    ),
    selectField(
      'cuisine',
      'catalogCuisine',
      CUISINES.map((code) => [code, t(messageKey('cuisine', code))]),
    ),
    selectField(
      'price',
      'catalogPrice',
      [1, 2, 3, 4].map((value, index) => [
        value,
        t(['catalogPriceOne', 'catalogPriceTwo', 'catalogPriceThree', 'catalogPriceFour'][index]),
      ]),
    ),
    selectField(
      'delivery',
      'catalogDelivery',
      [35, 45, 60].map((count) => [count, t('catalogMinutes', { count })]),
    ),
  );
  dietaryFields(form);
  const toggles = el('div', { class: 'cluster catalog-toggles' });
  toggles.append(
    checkField('reservations', 'catalogReservations'),
    checkField('chefHome', 'catalogChefHome'),
  );
  form.append(
    toggles,
    selectField(
      'sort',
      'catalogSort',
      [
        ['rating', t('catalogSortRating')],
        ['delivery', t('catalogSortDelivery')],
      ],
      'catalogSortStars',
    ),
  );
  const reset = el(
    'button',
    { type: 'reset', class: 'text-link catalog-reset' },
    t('catalogReset'),
  );
  form.append(reset);
  const count = el('p', { class: 'catalog-result-count', role: 'status', 'aria-live': 'polite' });
  const results = el('div', { class: 'restaurant-grid', id: 'catalog-results' });
  const more = el(
    'button',
    { type: 'button', class: 'btn btn-outline catalog-more' },
    t('catalogMore'),
  );
  root.replaceChildren(
    form,
    count,
    results,
    more,
    el('p', { class: 'allergy-notice' }, t('catalogAllergyNotice')),
  );
  const closeSuggestions = bindSuggestions(input, suggestions, catalog);
  let shown = 6;
  const update = () => {
    const matches = filterCatalog(catalog, readFilters(form));
    count.textContent = t('catalogResults', { count: matches.length });
    results.replaceChildren(
      ...matches.slice(0, shown).map((restaurant) => restaurantCard(restaurant, catalog)),
    );
    if (!matches.length) {
      const clear = el('button', { type: 'button', class: 'btn btn-outline' }, t('catalogReset'));
      clear.addEventListener('click', () => form.reset());
      stateMessage(results, 'catalogEmpty', 'catalogEmptyBody', clear);
    }
    more.hidden = shown >= matches.length;
  };
  const changed = () => {
    shown = 6;
    persistFilters(form);
    update();
  };
  restoreFilters(form);
  update();
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    closeSuggestions();
    changed();
  });
  form.addEventListener('reset', (event) => {
    // Нативный reset может применить значения после microtask: очищаем явно до пересчёта.
    event.preventDefault();
    clearFilters(form);
    closeSuggestions();
    changed();
  });
  more.addEventListener('click', () => {
    const previous = shown;
    shown += 6;
    update();
    results.children[previous]?.querySelector('a')?.focus();
  });
  const pop = () => {
    restoreFilters(form);
    shown = 6;
    closeSuggestions();
    update();
  };
  window.addEventListener('popstate', pop);
  window.addEventListener('pagehide', () => window.removeEventListener('popstate', pop), {
    once: true,
  });
}

function renderHome(root, catalog, manualSeason = 'auto') {
  const selection = el('section', { class: 'section container', id: 'collection' });
  const heading = el('div', { class: 'section-heading' });
  heading.append(
    el('h2', {}, t('homeSelection')),
    el('a', { href: '/restaurants.html', class: 'text-link' }, t('homeAllRestaurants')),
  );
  const restaurants = el('div', { class: 'restaurant-grid' });
  restaurants.append(
    ...[...catalog.restaurants]
      .sort((a, b) => b.stars - a.stars)
      .slice(0, 3)
      .map((restaurant) => restaurantCard(restaurant, catalog)),
  );
  selection.append(heading, restaurants);
  const signature = el('section', { class: 'section container' });
  signature.append(
    el('p', { class: 'eyebrow' }, t('homeSignatureBody')),
    el('h2', {}, t('homeSignature')),
  );
  const dishes = el('div', { class: 'dish-grid' });
  dishes.append(
    ...catalog.restaurants
      .flatMap((restaurant) =>
        catalog.dishes
          .filter(
            (dish) =>
              dish.available &&
              dish.restaurantId === restaurant.id &&
              dish.isSignature &&
              !dish.isTastingMenu,
          )
          .slice(0, 1),
      )
      .map((dish) => dishCard(dish)),
  );
  signature.append(dishes);
  const season = currentSeason(new Date(), manualSeason);
  const seasonal = el('section', { class: 'section container season-section', id: 'season' });
  seasonal.append(
    el('p', { class: 'eyebrow' }, t('seasonEyebrow')),
    el('h2', {}, t('seasonTitle', { season: t(messageKey('season', season)) })),
    el('p', { class: 'section-intro' }, t('seasonBody')),
  );
  const seasonalDishes = el('div', { class: 'dish-grid' });
  seasonalDishes.append(
    ...catalog.restaurants
      .flatMap((restaurant) =>
        catalog.dishes
          .filter(
            (dish) =>
              dish.available &&
              dish.restaurantId === restaurant.id &&
              dish.seasons?.includes(season) &&
              !dish.isTastingMenu,
          )
          .slice(0, 1),
      )
      .map((dish) => dishCard(dish)),
  );
  seasonal.append(seasonalDishes);
  const stats = el('dl', { class: 'catalog-stats container', 'aria-label': t('catalogEyebrow') });
  const minMinutes = Math.min(
    ...catalog.restaurants.map((restaurant) => restaurant.deliveryMinutes),
  );
  for (const [key, value] of [
    ['homeStatsRestaurants', catalog.restaurants.length],
    ['homeStatsStars', catalog.restaurants.reduce((sum, restaurant) => sum + restaurant.stars, 0)],
    ['homeStatsDishes', catalog.dishes.filter((dish) => dish.available).length],
    ['homeStatsMinutes', minMinutes],
  ]) {
    const item = el('div');
    item.append(el('dt', {}, t(key)), el('dd', {}, String(value)));
    stats.append(item);
  }
  root.replaceChildren(stats, selection, signature, seasonal);
}

function renderRestaurant(root, catalog) {
  const id = new URL(location.href).searchParams.get('id');
  const restaurant = catalog.restaurants.find((item) => item.id === id);
  if (!restaurant) {
    stateMessage(
      root,
      'restaurantMissing',
      'restaurantMissingBody',
      el('a', { href: '/restaurants.html', class: 'btn btn-outline' }, t('catalogBack')),
    );
    return;
  }
  document.title = `${restaurant.name} — ${CONFIG.brandName}`;
  const back = el(
    'a',
    { class: 'text-link', href: '/restaurants.html', 'data-back-catalog': '' },
    t('catalogBack'),
  );
  const hero = el('section', { class: 'restaurant-hero' });
  const cover = el('div', { class: 'restaurant-hero-cover' });
  cover.append(
    picture(restaurant.cover, t('catalogImageFallback'), {
      eager: true,
      fallback: '/assets/img/aurum-noir.svg',
    }),
  );
  attachVideoCover(cover, restaurant.videoCover, { hero: true });
  const heroContent = el('div', { class: 'container restaurant-hero-content' });
  heroContent.append(
    back,
    el('michelin-stars', { value: restaurant.stars, class: 'is-visible' }),
    el('h1', {}, restaurant.name),
    el('p', { class: 'restaurant-motto' }, restaurant.motto),
    el(
      'p',
      { class: 'catalog-meta' },
      `${t(messageKey('cuisine', restaurant.cuisine))} · ${restaurant.district}`,
    ),
  );
  if (restaurant.acceptsReservations)
    heroContent.append(
      el(
        'a',
        { class: 'btn btn-outline', href: `/reserve.html?id=${encodeURIComponent(restaurant.id)}` },
        t('reservationLink'),
      ),
    );
  hero.append(cover, heroContent);
  const about = el('section', { class: 'container section restaurant-about' });
  const story = el('div');
  story.append(
    el('p', { class: 'eyebrow' }, t('restaurantAbout')),
    el('h2', {}, restaurant.motto),
    el('p', {}, restaurant.story),
    el(
      'p',
      { class: 'catalog-meta' },
      `${t('restaurantFounded', { year: restaurant.yearFounded })} · ${t('restaurantStarYear', { year: restaurant.starYear })}`,
    ),
  );
  const chef = catalog.chefs.find((item) => item.id === restaurant.chefId);
  const chefBlock = el('figure', { class: 'chef-quote' });
  if (chef) {
    const caption = el('figcaption');
    caption.append(el('h3', {}, chef.name), el('p', {}, chef.bio));
    chefBlock.append(
      picture(chef.photo, t('catalogChefImage'), { fallback: '/assets/img/chef-silhouette.svg' }),
      el('blockquote', {}, chef.quotes[0]),
      caption,
    );
    caption.append(
      el(
        'a',
        { class: 'text-link', href: `/chef.html?id=${encodeURIComponent(chef.id)}` },
        t('chefProfileLink'),
      ),
    );
  }
  about.append(story, chefBlock);
  const menu = el('section', { class: 'section container restaurant-menu', id: 'menu' });
  menu.append(el('p', { class: 'eyebrow' }, t('restaurantMenu')), el('h2', {}, restaurant.name));
  const filters = el('form', { class: 'menu-filters', 'aria-label': t('restaurantMenu') });
  dietaryFields(filters);
  const reset = el('button', { type: 'reset', class: 'text-link' }, t('catalogReset'));
  filters.append(reset);
  const count = el('p', { role: 'status', class: 'catalog-meta' });
  const nav = el('nav', { class: 'menu-nav', 'aria-label': t('restaurantMenuNav') });
  const sections = el('div');
  menu.append(
    filters,
    count,
    nav,
    sections,
    el('p', { class: 'allergy-notice' }, t('catalogAllergyNotice')),
  );
  const delivery = el('section', { class: 'section container restaurant-delivery' });
  const details = el('div');
  details.append(
    el('p', { class: 'eyebrow' }, t('restaurantDelivery')),
    el('h2', {}, t('restaurantDelivery')),
    el('p', {}, t('restaurantDeliveryBody')),
  );
  const logistics = el('div', { class: 'delivery-facts' });
  for (const text of [
    t('catalogDeliveryTime', { count: restaurant.deliveryMinutes }),
    t('catalogMinimum', { price: money(restaurant.minOrder) }),
    t('catalogDeliveryFee', { price: money(restaurant.deliveryFee) }),
    t('restaurantHours', restaurant.workingHours),
  ])
    logistics.append(el('p', {}, text));
  delivery.append(details, logistics);
  const neighbours = el('nav', {
    class: 'container restaurant-neighbours',
    'aria-label': t('restaurantsTitle'),
  });
  const ordered = [...catalog.restaurants].sort((a, b) => a.order - b.order);
  const index = ordered.findIndex((item) => item.id === id);
  if (ordered.length > 1)
    for (const [offset, label] of [
      [-1, 'restaurantPrevious'],
      [1, 'restaurantNext'],
    ])
      neighbours.append(
        el(
          'a',
          {
            class: 'text-link',
            href: restaurantUrl(ordered[(index + offset + ordered.length) % ordered.length].id),
          },
          t(label),
        ),
      );
  root.replaceChildren(hero, about, menu, delivery, neighbours);
  const showDish = createDishDialog(catalog);
  const update = () => {
    const filtersValue = readFilters(filters);
    const matches =
      filterCatalog(catalog, filtersValue).find((item) => item.id === restaurant.id)?.matches || [];
    count.textContent = t('catalogMatched', { count: matches.length });
    nav.replaceChildren();
    sections.replaceChildren();
    const categories = (catalog.categories || [])
      .filter((value) => value.restaurantId === restaurant.id && !value.archived)
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    for (const section of categories.length
      ? [...new Set(categories.map((value) => value.section))]
      : SECTIONS) {
      const group = matches.filter((dish) => dish.section === section);
      if (!group.length) continue;
      const block = el('section', {
        id: `menu-${section}`,
        class: `menu-section${section === 'tasting' ? ' tasting-section' : ''}`,
      });
      const label = t(messageKey('section', section));
      nav.append(el('a', { class: 'text-link', href: `#menu-${section}` }, label));
      block.append(el('h3', {}, section === 'tasting' ? t('restaurantTasting') : label));
      const grid = el('div', { class: 'dish-grid' });
      grid.append(...group.map((dish) => dishCard(dish, { onOpen: showDish })));
      block.append(grid);
      if (section === 'tasting') {
        const courses = el('ol', { class: 'tasting-courses' });
        for (const [index, course] of group[0].courses.entries()) {
          const item = el('li');
          item.append(
            el('small', {}, t('restaurantCourse', { number: index + 1, minutes: course.minutes })),
            el('span', {}, course.name),
          );
          courses.append(item);
        }
        block.append(courses);
      }
      sections.append(block);
    }
    if (!matches.length) stateMessage(sections, 'catalogEmpty', 'catalogEmptyBody');
  };
  restoreFilters(filters);
  update();
  filters.addEventListener('change', () => {
    persistFilters(filters);
    update();
  });
  filters.addEventListener('submit', (event) => event.preventDefault());
  filters.addEventListener('reset', (event) => {
    event.preventDefault();
    clearFilters(filters);
    persistFilters(filters);
    update();
  });
}

export async function initCatalogPage(repository = catalogRepository) {
  const root = document.querySelector('[data-catalog-root]');
  if (!root) return;
  const status = document.querySelector('[data-catalog-status]');
  renderSkeleton(root);
  status.textContent = t('catalogLoading');
  try {
    let catalog;
    try {
      catalog = await catalogTimeout(repository.load(), 8000);
    } catch {
      // Каталог остаётся доступным, даже если локальный Firestore не ответил.
      catalog = localDemoCatalog();
    }
    let manualSeason = 'auto';
    if (document.body.dataset.page === 'home') {
      try {
        const { db, dbSdk } = await catalogTimeout(getFirebase(), 4000);
        const policy = await catalogTimeout(
          dbSdk.getDocFromServer(dbSdk.doc(db, 'settings', 'ordering')),
          3000,
        );
        if (policy.exists()) manualSeason = policy.data().manualSeason || 'auto';
      } catch {
        /* При недоступности настройки выбирается сезон календаря Казахстана. */
      }
    }
    status.textContent = catalog.offline
      ? t('catalogOffline')
      : catalog.truncated
        ? t('catalogLimit')
        : '';
    root.removeAttribute('aria-busy');
    if (!catalog.restaurants.length) {
      stateMessage(root, 'catalogNoData', 'catalogNoDataBody');
      return;
    }
    if (document.body.dataset.page === 'restaurants') renderRestaurants(root, catalog);
    else if (document.body.dataset.page === 'restaurant') renderRestaurant(root, catalog);
    else renderHome(root, catalog, manualSeason);
    const anchor = location.hash && document.getElementById(location.hash.slice(1));
    if (anchor && !document.querySelector('dialog[open]')) anchor.scrollIntoView?.();
  } catch {
    status.textContent = '';
    const retry = el('button', { type: 'button', class: 'btn btn-outline' }, t('catalogRetry'));
    retry.addEventListener('click', () => initCatalogPage(repository));
    stateMessage(root, 'catalogUnavailable', 'catalogUnavailableBody', retry);
  }
}
