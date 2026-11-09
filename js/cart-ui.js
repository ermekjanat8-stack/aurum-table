import { cartStore } from './cart.js';
import { catalogRepository, isDishAvailable } from './catalog.js';
import { authService } from './auth.js';
import { orderService } from './orders.js';
import { calculateOrder, lineKey } from './order-model.js';
import { money, restaurantUrl, dishCard } from './catalog-view.js';
import { el } from './ui.js';
import { t } from './i18n.js';
import { showToast as toast } from './toast.js';
import { dietaryWarnings } from './account-model.js';
import { messageKey } from './catalog.js';

export function appendDietaryWarnings(target, lines, catalog, profile) {
  const warnings = dietaryWarnings(lines, catalog, profile?.dietaryRestrictions);
  for (const warning of warnings) {
    const [type, code] = warning.restriction.split(':');
    target.append(
      el(
        'p',
        { class: 'notice' },
        t('accountDietWarning', { name: warning.name, restriction: t(messageKey(type, code)) }),
      ),
    );
  }
  if (warnings.length) target.append(el('p', { class: 'field-help' }, t('catalogAllergyNotice')));
}

export function errorMessage(error) {
  return t(
    {
      'order/selection': 'cartSelectionError',
      'order/syncing': 'cartSyncing',
      'order/cart-full': 'cartFull',
      'order/unavailable': 'cartUnavailable',
      'order/minimum': 'cartSelectionError',
      'order/promo': 'orderPromoInvalid',
      'order/validation': 'orderValidation',
      'order/zone': 'checkoutZone',
      'order/alcohol': 'orderNoAlcohol',
      'order/age': 'orderAgeRequired',
      'order/price-changed': 'orderPriceChanged',
      'order/intent-changed': 'orderIntentChanged',
      'permission-denied': 'orderPermission',
    }[error?.code] || 'orderOffline',
  );
}
export function orderSummary(quote) {
  const box = el('dl', { class: 'order-summary' });
  for (const [key, amount] of [
    ['orderSubtotal', quote.subtotal],
    ['orderDelivery', quote.deliveryFee],
    ['orderDiscount', quote.discount ? -quote.discount : 0],
    ['orderExtras', quote.extras],
    ['orderTip', quote.tip],
    ['orderTotal', quote.total],
  ]) {
    const row = el('div', { class: key === 'orderTotal' ? 'summary-total' : '' });
    row.append(el('dt', {}, t(key)), el('dd', {}, money(amount)));
    box.append(row);
  }
  return box;
}
export function cartWarnings(state, target) {
  if (state.storageFailed) target.append(el('p', { class: 'notice' }, t('cartStorage')));
  if (state.status === 'syncing')
    target.append(el('p', { class: 'field-help', role: 'status' }, t('cartSyncing')));
  if (state.status === 'error') {
    const retry = el('button', { class: 'text-link', type: 'button' }, t('cartSyncRetry'));
    retry.addEventListener('click', () => void cartStore.retry());
    target.append(el('p', { class: 'notice' }, t('cartSyncError')), retry);
  }
  if (state.conflict) {
    const box = el('div', { class: 'notice' });
    box.append(el('p', {}, t('cartConflict')));
    for (const [choice, label] of [
      ['local', 'cartKeepLocal'],
      ['remote', 'cartKeepRemote'],
    ]) {
      const button = el('button', { type: 'button', class: 'btn btn-outline' }, t(label));
      button.addEventListener('click', () => cartStore.resolveConflict(choice));
      box.append(button);
    }
    target.append(box);
  }
}
export function renderCart(
  target,
  state,
  catalog,
  policy,
  { compact = false, profile = null } = {},
) {
  const focused = document.activeElement?.dataset?.cartFocus;
  target.replaceChildren();
  cartWarnings(state, target);
  appendDietaryWarnings(target, state.items, catalog, profile);
  if (!state.items.length) {
    target.append(
      el('h2', {}, t('cartEmpty')),
      el('p', {}, t('cartEmptyBody')),
      el('a', { class: 'btn btn-primary', href: '/restaurants.html' }, t('cartExplore')),
    );
    return;
  }
  const grouped = new Map();
  for (const line of state.items) {
    const dish = catalog.dishes.find((dish) => dish.id === line.dishId);
    const restaurant =
      dish && catalog.restaurants.find((restaurant) => restaurant.id === dish.restaurantId);
    const id = lineKey(line);
    let group = grouped.get(restaurant?.id || 'missing');
    if (!group) {
      group = el('section', { class: 'cart-group' });
      group.append(el('h2', {}, restaurant?.name || t('cartUnavailable')));
      grouped.set(restaurant?.id || 'missing', group);
      target.append(group);
    }
    const row = el('div', { class: 'cart-line' });
    const description = el('div');
    if (dish)
      description.append(
        el('a', { href: restaurantUrl(dish.restaurantId, dish.id), class: 'text-link' }, dish.name),
      );
    else description.append(el('p', {}, t('cartUnavailable')));
    const option = line.optionIndex >= 0 ? dish?.options?.[line.optionIndex] : null;
    if (option) description.append(el('p', { class: 'field-help' }, option.name));
    if (!dish || !isDishAvailable(dish) || (line.optionIndex >= 0 && !option))
      description.append(el('p', { class: 'notice' }, t('cartUnavailable')));
    const price = dish ? (dish.price + (option?.price || 0)) * line.quantity : 0;
    description.append(el('p', { class: 'cart-line-price' }, money(price)));
    const controls = el('div', { class: 'cart-line-controls' });
    if (!compact) {
      const chosen = el('label', { class: 'check' });
      const checkbox = el('input', {
        type: 'checkbox',
        'aria-label': t('cartSelect', { name: dish?.name || line.dishId }),
        'data-cart-focus': `${id}-select`,
      });
      checkbox.checked = state.selected.includes(id);
      checkbox.addEventListener('change', () => {
        try {
          cartStore.select(id, checkbox.checked);
        } catch (error) {
          checkbox.checked = !checkbox.checked;
          toast(errorMessage(error));
        }
      });
      chosen.append(checkbox);
      controls.append(chosen);
    }
    const quantity = el('input', {
      type: 'number',
      min: '1',
      max: '10',
      value: line.quantity,
      'aria-label': `${t('cartQuantity')} · ${dish?.name || ''}`,
      'data-cart-focus': `${id}-quantity`,
    });
    quantity.addEventListener('change', () => {
      try {
        cartStore.update(id, { quantity: Number(quantity.value) });
      } catch (error) {
        quantity.value = line.quantity;
        toast(errorMessage(error));
      }
    });
    const remove = el(
      'button',
      { type: 'button', class: 'text-link', 'data-cart-focus': `${id}-remove` },
      t('cartRemove'),
    );
    remove.addEventListener('click', () => cartStore.remove(id));
    controls.append(quantity, remove);
    row.append(description, controls);
    if (!compact) {
      const note = el(
        'textarea',
        {
          maxlength: '200',
          rows: '2',
          'aria-label': `${t('cartNote')} · ${dish?.name || ''}`,
          'data-cart-focus': `${id}-note`,
        },
        line.note,
      );
      note.addEventListener('change', () => cartStore.update(id, { note: note.value }));
      row.append(note);
    }
    group.append(row);
  }
  if (compact)
    target.append(el('a', { class: 'btn btn-primary', href: '/cart.html' }, t('cartView')));
  else {
    target.append(
      el('p', { class: 'field-help' }, t('cartLimit')),
      el('p', { role: 'status' }, t('cartSelected', { count: state.selected.length })),
    );
    try {
      const selected = state.items.filter((line) => state.selected.includes(lineKey(line)));
      const quote = calculateOrder(selected, catalog, policy);
      let valid = true;
      for (const group of quote.groups) {
        const restaurant = catalog.restaurants.find(
          (restaurant) => restaurant.id === group.restaurantId,
        );
        if (group.subtotal < restaurant.minOrder) {
          valid = false;
          target.append(
            el(
              'p',
              { class: 'notice' },
              `${restaurant.name} · ${t('cartMinimum', { price: money(restaurant.minOrder - group.subtotal) })}`,
            ),
          );
        }
      }
      if (
        quote.groups.length > 1 &&
        Math.max(...quote.groups.map((group) => group.deliveryMinutes)) -
          Math.min(...quote.groups.map((group) => group.deliveryMinutes)) >=
          15
      )
        target.append(el('p', { class: 'notice' }, t('cartDeliveryDifference')));
      target.append(orderSummary(quote));
      if (valid && !state.conflict && state.status !== 'syncing' && state.status !== 'error')
        target.append(
          el('a', { class: 'btn btn-primary', href: '/checkout.html' }, t('cartCheckout')),
        );
    } catch (error) {
      target.append(el('p', { class: 'notice' }, errorMessage(error)));
    }
  }
  if (focused)
    [...target.querySelectorAll('[data-cart-focus]')]
      .find((element) => element.dataset.cartFocus === focused)
      ?.focus({ preventScroll: true });
}

export function initCartUI({ store = cartStore, auth = authService } = {}) {
  let catalog, policy, loading, profile;
  const drawer = document.querySelector('[data-cart-content]');
  const page = document.querySelector('[data-cart-page]');
  const load = () =>
    (loading ||= Promise.all([catalogRepository.load(), orderService.policy()])
      .then(([data, ordering]) => {
        catalog = data;
        policy = ordering;
        return data;
      })
      .catch((error) => {
        loading = null;
        throw error;
      }));
  function update(state) {
    for (const count of document.querySelectorAll('[data-cart-count]'))
      count.textContent = String(state.items.reduce((sum, line) => sum + line.quantity, 0));
    for (const trigger of document.querySelectorAll('[data-cart-open]'))
      trigger.setAttribute(
        'aria-label',
        t('cartCount', { count: state.items.reduce((sum, line) => sum + line.quantity, 0) }),
      );
    if (catalog && drawer?.closest('dialog').open)
      renderCart(drawer, state, catalog, policy, { compact: true, profile });
    if (catalog && page) renderCart(page, state, catalog, policy, { profile });
  }
  const unsubscribe = store.subscribe(update);
  const authUnsubscribe = auth.observe(
    (session) => {
      profile = session.profile;
      const staff =
        profile &&
        !profile.blocked &&
        ['admin', 'operator', 'manager', 'courier'].includes(profile.role);
      for (const link of document.querySelectorAll('[data-auth-link]')) {
        link.textContent = t(
          staff ? 'adminOpen' : session.user ? 'authProfileLink' : 'authLoginLink',
        );
        link.href = staff ? '/admin/index.html' : session.profile ? '/account.html' : '/login.html';
      }
      void store.syncSession(session).catch(() => update(store.snapshot()));
    },
    () => {
      profile = null;
      void store.syncSession({ user: null, profile: null });
    },
  );
  const profileChanged = (event) => {
    if (event.detail.uid === store.snapshot().uid) {
      profile = event.detail.profile;
      update(store.snapshot());
    }
  };
  document.addEventListener('account-profile', profileChanged);
  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-cart-open]')) return;
    load()
      .then(() => renderCart(drawer, store.snapshot(), catalog, policy, { compact: true, profile }))
      .catch(() => {
        drawer.replaceChildren(
          el('p', {}, t('orderOffline')),
          el('a', { href: '/cart.html' }, t('cartView')),
        );
      });
  });
  if (page)
    load()
      .then(() => {
        renderCart(page, store.snapshot(), catalog, policy, { profile });
        const suggestion = document.querySelector('[data-cart-suggestion]');
        const dish = catalog.dishes.find(
          (dish) =>
            dish.available &&
            dish.isSignature &&
            !store.snapshot().items.some((line) => line.dishId === dish.id),
        );
        if (suggestion && dish) {
          const dismiss = el(
            'button',
            { class: 'text-link', type: 'button' },
            t('cartDismissSuggestion'),
          );
          dismiss.addEventListener('click', () => suggestion.remove());
          suggestion.append(el('h2', {}, t('cartSuggestion')), dismiss, dishCard(dish));
        }
      })
      .catch(() => {
        page.replaceChildren(el('p', {}, t('orderOffline')));
      });
  window.addEventListener(
    'pagehide',
    () => {
      unsubscribe();
      authUnsubscribe();
      document.removeEventListener('account-profile', profileChanged);
      profile = null;
      drawer.replaceChildren();
      page?.replaceChildren();
    },
    { once: true },
  );
}
