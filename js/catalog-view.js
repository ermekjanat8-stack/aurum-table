import { CONFIG } from './config.js';
import { currentLocale, t } from './i18n.js';
import { el } from './ui.js';
import { messageKey, currentSeason, isDishAvailable } from './catalog.js';
import { localMediaUrl, attachVideoCover } from './catalog-media.js';
import { openModal, closeModal } from './modal.js';
import { cartStore } from './cart.js';

export const money = (amount) =>
  new Intl.NumberFormat(currentLocale(), {
    style: 'currency',
    currency: CONFIG.currency,
    maximumFractionDigits: 0,
  }).format(amount);
export const restaurantUrl = (id, dish) =>
  `/restaurant.html?${new URLSearchParams({ id, ...(dish ? { dish } : {}) })}`;
function favoriteButton(type, id) {
  return el(
    'button',
    {
      type: 'button',
      class: 'favorite-button',
      'data-favorite-key': `${type}:${id}`,
      'aria-pressed': 'false',
    },
    t('favoriteAdd'),
  );
}

export function picture(source, alt, { eager = false, fallback = '/assets/img/plate-1.svg' } = {}) {
  const img = el('img', {
    src: localMediaUrl(source) || fallback,
    alt,
    width: '960',
    height: '640',
    loading: eager ? 'eager' : 'lazy',
    decoding: 'async',
  });
  const approved = localMediaUrl(source);
  if (approved?.startsWith('https://res.cloudinary.com/')) {
    const responsive = (width) =>
      approved.replace('/image/upload/', `/image/upload/f_auto,q_auto,w_${width}/`);
    img.src = responsive(960);
    img.srcset = [480, 960, 1600].map((width) => `${responsive(width)} ${width}w`).join(', ');
    img.sizes = '(max-width: 700px) 92vw, (max-width: 1200px) 46vw, 640px';
  }
  img.addEventListener(
    'error',
    () => {
      img.removeAttribute('srcset');
      img.src = fallback;
    },
    { once: true },
  );
  return img;
}

export function restaurantCard(restaurant, catalog) {
  const card = el('article', { class: 'restaurant-card' });
  const cover = el('a', {
    href: restaurantUrl(restaurant.id),
    class: 'catalog-cover deco-corners',
    'aria-label': t('catalogMenu') + ' · ' + restaurant.name,
  });
  cover.append(
    picture(restaurant.cover, t('catalogImageFallback'), {
      fallback: '/assets/img/aurum-noir.svg',
    }),
  );
  attachVideoCover(cover, restaurant.videoCover);
  const body = el('div', { class: 'restaurant-card-body' });
  const heading = el('h3');
  heading.append(el('a', { href: restaurantUrl(restaurant.id) }, restaurant.name));
  body.append(
    el('michelin-stars', { value: restaurant.stars, class: 'is-visible' }),
    heading,
    el('p', { class: 'catalog-meta' }, t(messageKey('cuisine', restaurant.cuisine))),
    el(
      'p',
      { class: 'catalog-meta' },
      t('catalogChef', {
        name: catalog.chefs.find((chef) => chef.id === restaurant.chefId)?.name || '',
      }),
    ),
    el('p', { class: 'catalog-meta' }, restaurant.district),
  );
  const foot = el('div', { class: 'catalog-card-foot' });
  const prices = catalog.dishes
    .filter((dish) => dish.restaurantId === restaurant.id && isDishAvailable(dish))
    .map((dish) => dish.price);
  foot.append(
    el('span', {}, t('catalogDeliveryTime', { count: restaurant.deliveryMinutes })),
    el('span', {}, prices.length ? t('catalogFrom', { price: money(Math.min(...prices)) }) : ''),
  );
  body.append(
    foot,
    el(
      'p',
      { class: 'catalog-rating' },
      t('catalogRating', { rating: restaurant.rating, count: restaurant.ratingCount }),
    ),
  );
  if (restaurant.matches) {
    body.append(
      el('p', { class: 'catalog-meta' }, t('catalogMatched', { count: restaurant.matches.length })),
    );
    const matches = el('ul', { class: 'match-list' });
    for (const dish of restaurant.matches.slice(0, 2)) {
      const item = el('li');
      item.append(
        el('a', { href: restaurantUrl(restaurant.id, dish.id), class: 'text-link' }, dish.name),
      );
      matches.append(item);
    }
    body.append(matches);
  }
  body.append(
    el(
      'a',
      { class: 'text-link catalog-menu-link', href: restaurantUrl(restaurant.id) },
      t('catalogMenu'),
    ),
  );
  card.append(cover, body);
  body.append(favoriteButton('restaurant', restaurant.id));
  return card;
}

export function dishCard(dish, { onOpen } = {}) {
  const card = el('article', { class: 'dish-card' });
  const link = el('a', {
    class: 'dish-cover deco-corners',
    href: restaurantUrl(dish.restaurantId, dish.id),
    'aria-label': t('dishDetails', { name: dish.name }),
  });
  link.append(picture(dish.image, t('catalogDishImage')));
  const body = el('div', { class: 'dish-card-body' });
  const badges = el('div', { class: 'cluster dish-badges' });
  if (dish.isSignature) badges.append(el('span', { class: 'badge' }, t('dishSignature')));
  if (dish.seasons?.includes(currentSeason()))
    badges.append(el('span', { class: 'badge' }, t('dishSeasonal')));
  if (!isDishAvailable(dish)) badges.append(el('span', { class: 'badge' }, t('dishUnavailable')));
  const heading = el('h3');
  const name = el('a', { href: link.href }, dish.name);
  heading.append(name);
  const foot = el('div', { class: 'catalog-card-foot' });
  foot.append(
    el('span', { class: 'dish-price' }, money(dish.price)),
    el('span', {}, t('dishWeight', { count: dish.weight })),
  );
  body.append(badges, heading, el('p', {}, dish.description), foot);
  if (onOpen)
    for (const trigger of [link, name])
      trigger.addEventListener('click', (event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        onOpen(dish.id, trigger);
      });
  card.append(link, body);
  body.append(favoriteButton('dish', dish.id));
  body.append(
    el(
      'button',
      {
        type: 'button',
        class: 'compare-button',
        'data-compare-id': dish.id,
        'aria-pressed': 'false',
      },
      t('compareAdd'),
    ),
  );
  return card;
}

export function renderSkeleton(target, count = 3) {
  target.setAttribute('aria-busy', 'true');
  target.replaceChildren(
    ...Array.from({ length: count }, () => {
      const card = el('div', { class: 'catalog-skeleton', 'aria-hidden': 'true' });
      card.append(
        el('div', { class: 'skeleton skeleton-cover' }),
        el('div', { class: 'skeleton skeleton-line' }),
        el('div', { class: 'skeleton skeleton-line short' }),
      );
      return card;
    }),
  );
}

export function stateMessage(target, title, body, action) {
  const box = el('div', { class: 'catalog-state' });
  box.append(el('h2', {}, t(title)), el('p', {}, t(body)));
  if (action) box.append(action);
  target.removeAttribute('aria-busy');
  target.replaceChildren(box);
}

export function createDishDialog(catalog) {
  const dialog = document.getElementById('dish-dialog');
  const content = dialog.querySelector('[data-dish-content]');
  let pushed = false;
  function show(id, opener, push = true) {
    const dish = catalog.dishes.find((item) => item.id === id);
    if (!dish) {
      content.replaceChildren(el('h2', { id: 'dish-title', tabindex: '-1' }, t('dishMissing')));
      openModal(dialog, opener);
      return;
    }
    const header = el('div', { class: 'dish-dialog-heading' });
    const title = el('h2', { id: 'dish-title', tabindex: '-1' }, dish.name);
    header.append(
      title,
      el(
        'p',
        { class: 'catalog-meta' },
        `${t('dishWeight', { count: dish.weight })} · ${t('dishCookTime', { count: dish.cookTime })}`,
      ),
    );
    const body = el('div', { class: 'dish-dialog-body' });
    body.append(
      header,
      el('p', {}, dish.description),
      el('h3', {}, t('dishIngredients')),
      el('p', {}, dish.ingredients.join(', ')),
      el('h3', {}, t('dishNutrition')),
      el('p', {}, t('dishNutritionValue', dish.nutrition)),
    );
    const diets = el('div', { class: 'cluster' });
    for (const diet of dish.dietary || [])
      diets.append(el('span', { class: 'badge' }, t(messageKey('diet', diet))));
    body.append(
      diets,
      el('h3', {}, t('dishAllergens')),
      el(
        'p',
        {},
        dish.allergens.length
          ? dish.allergens.map((code) => t(messageKey('allergen', code))).join(', ')
          : t('dishNoAllergens'),
      ),
      el('p', { class: 'allergy-notice' }, t('catalogAllergyNotice')),
    );
    const price = el('output', { class: 'dish-total', 'aria-live': 'polite' }, money(dish.price));
    if (dish.options?.length) {
      const options = el('fieldset', { class: 'dish-options' });
      options.append(el('legend', {}, t('dishOptions')));
      const none = el('label', { class: 'check' });
      const noOption = el('input', {
        type: 'radio',
        name: 'dish-option',
        value: '-1',
        'data-price': '0',
      });
      noOption.checked = true;
      none.append(noOption, el('span', {}, t('dishNoExtras')));
      options.append(none);
      noOption.addEventListener('change', () => {
        price.textContent = money(dish.price);
      });
      for (const [optionIndex, option] of dish.options.entries()) {
        const label = el('label', { class: 'check' });
        const input = el('input', {
          type: 'radio',
          name: 'dish-option',
          value: optionIndex,
          'data-price': option.price,
        });
        label.append(
          input,
          el(
            'span',
            {},
            `${option.name} · ${t('dishOptionPrice', { price: money(option.price) })}`,
          ),
        );
        options.append(label);
        input.addEventListener('change', () => {
          price.textContent = money(
            dish.price +
              [...options.querySelectorAll('input:checked')].reduce(
                (sum, element) => sum + Number(element.dataset.price),
                0,
              ),
          );
        });
      }
      body.append(options);
    }
    body.append(
      el('h3', {}, t('dishFinish')),
      el('p', {}, dish.finish),
      el('h3', {}, t('dishPairing')),
      el('p', {}, dish.pairingNotes),
    );
    if (dish.courses?.length) {
      const courses = el('ol', { class: 'tasting-courses' });
      for (const [index, course] of dish.courses.entries()) {
        const item = el('li');
        item.append(
          el('small', {}, t('restaurantCourse', { number: index + 1, minutes: course.minutes })),
          el('span', {}, course.name),
        );
        courses.append(item);
      }
      body.append(courses);
    }
    body.append(el('p', { class: 'catalog-meta' }, t('dishPortionPrice')), price);
    if (!isDishAvailable(dish)) body.append(el('p', {}, t('dishUnavailable')));
    else {
      const controls = el('div', { class: 'dish-cart-controls' });
      const quantityLabel = el('label', {}, t('cartQuantity'));
      const quantity = el('input', {
        type: 'number',
        min: '1',
        max: '10',
        value: '1',
        'aria-label': t('cartQuantity'),
      });
      quantityLabel.append(quantity);
      const noteLabel = el('label', {}, t('cartNote'));
      const note = el('textarea', { maxlength: '200', rows: '2', 'aria-label': t('cartNote') });
      noteLabel.append(note);
      const add = el('button', { class: 'btn btn-primary', type: 'button' }, t('cartAdd'));
      const feedback = el('p', { role: 'status', class: 'field-help' });
      add.addEventListener('click', () => {
        try {
          cartStore.add({
            dishId: dish.id,
            optionIndex: Number(body.querySelector('[name="dish-option"]:checked')?.value ?? -1),
            quantity: Number(quantity.value),
            note: note.value.trim(),
          });
          feedback.textContent = t('cartAdded');
        } catch (error) {
          feedback.textContent = t(
            error.code === 'order/cart-full'
              ? 'cartFull'
              : error.code === 'order/syncing'
                ? 'cartSyncing'
                : 'orderValidation',
          );
        }
      });
      controls.append(quantityLabel, noteLabel, add, feedback);
      body.append(controls);
    }
    content.replaceChildren(picture(dish.image, t('catalogDishImage'), { eager: true }), body);
    if (push && new URL(location.href).searchParams.get('dish') !== id) {
      const url = new URL(location.href);
      url.searchParams.set('dish', id);
      history.pushState(null, '', url);
      pushed = true;
    }
    openModal(dialog, opener);
    title.focus({ preventScroll: true });
  }
  const synchronize = () => {
    const id = new URL(location.href).searchParams.get('dish');
    if (id) show(id, document.querySelector('[data-back-catalog]'), false);
    else closeModal(dialog);
  };
  dialog.addEventListener('close', () => {
    const url = new URL(location.href);
    if (!url.searchParams.has('dish')) return;
    if (pushed) {
      pushed = false;
      history.back();
    } else {
      url.searchParams.delete('dish');
      history.replaceState(null, '', url);
    }
  });
  window.addEventListener('popstate', synchronize);
  window.addEventListener('pagehide', () => window.removeEventListener('popstate', synchronize), {
    once: true,
  });
  synchronize();
  return show;
}
