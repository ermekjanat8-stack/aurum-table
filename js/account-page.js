import { authService, authErrorKey } from './auth.js';
import { accountService } from './account.js';
import { ACCOUNT_LIMITS, RESTRICTIONS } from './account-model.js';
import { catalogRepository, messageKey } from './catalog.js';
import { cartStore } from './cart.js';
import { orderField } from './checkout-page.js';
import { money, restaurantUrl } from './catalog-view.js';
import { el } from './ui.js';
import { currentLocale, t } from './i18n.js';
import { CONFIG } from './config.js';
import { deliveryMap } from './delivery-map.js';

export function accountErrorText(error) {
  return t(
    {
      'account/validation': 'accountValidation',
      'app/validation': 'accountValidation',
      'account/address-limit': 'accountAddressLimit',
      'account/favorite-limit': 'favoriteLimit',
      'account/repeat-unavailable': 'accountRepeatUnavailable',
      'order/cart-full': 'accountCartFull',
      'order/validation': 'accountCartFull',
      'order/syncing': 'cartSyncing',
    }[error?.code] || (error?.code?.startsWith('auth/') ? authErrorKey(error) : 'accountError'),
  );
}
export function notifyProfile(uid, profile) {
  document.dispatchEvent(new window.CustomEvent('account-profile', { detail: { uid, profile } }));
}
const action = (label, handler, className = 'btn btn-outline') => {
  const button = el('button', { type: 'button', class: className }, t(label));
  button.addEventListener('click', handler);
  return button;
};
const section = (key) => {
  const box = el('section', {
    id: key,
    class: 'account-section',
    'aria-labelledby': `${key}-title`,
  });
  box.append(el('h2', { id: `${key}-title` }, t(key)));
  return box;
};
export function initAccountPage({
  service = accountService,
  auth = authService,
  store = cartStore,
  repository = catalogRepository,
} = {}) {
  const root = document.querySelector('[data-account-root]');
  let current = null,
    alive = true,
    version = 0,
    deleting = false,
    finishingAuthDelete = false,
    deletionFinished = false,
    catalogPromise;
  const active = (revision) => alive && revision === version;
  function publish(profile) {
    current = { ...current, profile };
    notifyProfile(current.user.uid, profile);
  }
  async function run(scope, feedback, operation, success, read = false) {
    const revision = version,
      controls = [...scope.querySelectorAll('button,input,select,textarea')];
    if (scope.dataset.pending) return;
    scope.dataset.pending = 'true';
    controls.forEach((input) => {
      input.disabled = true;
    });
    feedback.textContent = t(read ? 'accountLoading' : 'accountSaving');
    try {
      const value = await operation();
      if (active(revision)) {
        success?.(value);
        feedback.textContent = read ? '' : t('accountSaved');
      }
    } catch (error) {
      if (active(revision)) feedback.textContent = accountErrorText(error);
    } finally {
      delete scope.dataset.pending;
      controls.forEach((input) => {
        input.disabled = false;
      });
    }
  }
  function render(session) {
    if (!alive) return;
    if (deletionFinished && !session.user) return;
    if (deleting) {
      if (finishingAuthDelete && !session.user) return;
      if (session.user?.uid !== current?.user?.uid) {
        current = session;
        version++;
        root.replaceChildren(
          el('p', {}, t('accountLogin')),
          el(
            'a',
            { href: '/login.html?next=account', class: 'btn btn-primary' },
            t('authLoginLink'),
          ),
        );
      }
      return;
    }
    const uid = session.user?.uid;
    if (
      uid &&
      current?.user?.uid === uid &&
      !!current.profile?.closedAt === !!session.profile?.closedAt
    )
      return;
    current = session;
    version++;
    root.replaceChildren();
    if (!session.user || !session.profile) {
      root.append(
        el('h2', {}, t('accountLogin')),
        el('a', { class: 'btn btn-primary', href: '/login.html?next=account' }, t('authLoginLink')),
      );
      return;
    }
    if (session.profile.closedAt) {
      renderDeletion(root);
      return;
    }
    const layout = el('div', { class: 'account-layout' }),
      nav = el('nav', { class: 'account-nav', 'aria-label': t('accountNavigation') }),
      content = el('div');
    for (const key of [
      'accountProfile',
      'accountAddresses',
      'accountOrders',
      'accountDiet',
      'accountFavorites',
      'accountPoints',
      'accountSecurity',
    ])
      nav.append(el('a', { href: `#${key}` }, t(key)));
    layout.append(nav, content);
    root.append(layout);
    renderProfile(content);
    renderAddresses(content);
    renderOrders(content);
    renderDiet(content);
    renderFavorites(content);
    renderPoints(content);
    renderDeletion(content);
  }
  function renderProfile(parent) {
    const box = section('accountProfile'),
      form = el('form', { class: 'account-form' }),
      feedback = el('p', { role: 'status' });
    form.append(
      orderField('name', 'checkoutName', {
        value: current.profile.name,
        required: '',
        minlength: '2',
        maxlength: '80',
        autocomplete: 'name',
      }),
      orderField('phone', 'checkoutPhone', {
        value: current.profile.phone,
        type: 'tel',
        required: '',
        autocomplete: 'tel',
      }),
      el('p', {}, `${t('accountEmail')}: ${current.user.email || ''}`),
      el('button', { type: 'submit', class: 'btn btn-primary' }, t('accountSave')),
      feedback,
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      void run(form, feedback, () => service.saveProfile(values), publish);
    });
    box.append(form);
    parent.append(box);
  }
  function renderAddresses(parent) {
    const box = section('accountAddresses'),
      list = el('div'),
      editor = el('div'),
      feedback = el('p', { role: 'status' });
    let editing = null;
    const repaint = () => {
      list.replaceChildren();
      if (!current.profile.addresses.length) list.append(el('p', {}, t('accountAddressEmpty')));
      for (const [index, address] of current.profile.addresses.entries()) {
        const row = el('article', { class: 'account-address' }),
          actions = el('div', { class: 'account-actions' });
        row.append(
          el('h3', {}, address.label),
          el(
            'p',
            {},
            `${address.street}, ${address.house}${address.apartment ? ` · ${address.apartment}` : ''}`,
          ),
        );
        if (index === 0) row.append(el('p', { class: 'badge' }, t('accountAddressDefault')));
        else
          actions.append(
            action(
              'accountAddressMakeDefault',
              () =>
                void run(
                  box,
                  feedback,
                  () => service.defaultAddress(address.id),
                  (profile) => {
                    publish(profile);
                    repaint();
                  },
                ),
            ),
          );
        actions.append(
          action('accountAddressEdit', () => edit(address)),
          action('accountAddressRemove', () => {
            const confirmation = el('div', { class: 'notice' });
            confirmation.append(
              el('p', {}, t('accountAddressRemoveConfirm')),
              action(
                'accountAddressRemove',
                () =>
                  void run(
                    box,
                    feedback,
                    () => service.removeAddress(address.id),
                    (profile) => {
                      publish(profile);
                      if (editing === address.id) editor.replaceChildren();
                      repaint();
                    },
                  ),
              ),
              action('accountAddressCancel', () => confirmation.remove()),
            );
            row.append(confirmation);
          }),
        );
        row.append(actions);
        list.append(row);
      }
    };
    function edit(value = {}) {
      editing = value.id || crypto.randomUUID();
      const form = el('form', { class: 'account-form account-address-form' });
      for (const [name, label, min, max] of [
        ['label', 'accountAddressLabel', 2, 40],
        ['street', 'checkoutStreet', 3, 120],
        ['house', 'checkoutHouse', 1, 20],
        ['apartment', 'checkoutApartment', 0, 20],
        ['entrance', 'checkoutEntrance', 0, 10],
        ['floor', 'checkoutFloor', 0, 10],
        ['comment', 'checkoutComment', 0, 300],
      ])
        form.append(
          orderField(name, label, {
            value: value[name] || '',
            minlength: min,
            maxlength: max,
            ...(min ? { required: '' } : {}),
          }),
        );
      form.append(
        orderField('lat', 'checkoutLatitude', {
          type: 'number',
          step: 'any',
          min: '-90',
          max: '90',
          required: '',
          value: value.coords?.lat ?? '',
        }),
        orderField('lng', 'checkoutLongitude', {
          type: 'number',
          step: 'any',
          min: '-180',
          max: '180',
          required: '',
          value: value.coords?.lng ?? '',
        }),
        el('p', { class: 'field-help' }, t('checkoutMapHelp')),
        el('button', { type: 'submit', class: 'btn btn-primary' }, t('accountSave')),
        action('accountAddressCancel', () => editor.replaceChildren()),
      );
      const message = el('p', { role: 'status' }),
        mapHost = el('div', { class: 'account-address-map' }),
        revision = version;
      form.append(mapHost, message);
      service
        .policy()
        .then((policy) => {
          if (!active(revision) || !editor.contains(form)) return;
          mapHost.append(
            deliveryMap(policy, {
              coords: value.coords || null,
              onSelect: ({ lat, lng }) => {
                form.elements.lat.value = lat;
                form.elements.lng.value = lng;
              },
            }),
          );
        })
        .catch(() => {
          if (active(revision) && editor.contains(form))
            mapHost.append(el('p', { class: 'field-help' }, t('checkoutMapError')));
        });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const values = Object.fromEntries(new FormData(form));
        const address = { ...values, id: editing, coords: { lat: values.lat, lng: values.lng } };
        void run(
          form,
          message,
          () => service.saveAddress(address),
          (profile) => {
            publish(profile);
            repaint();
            editor.replaceChildren();
          },
        );
      });
      editor.replaceChildren(form);
      form.querySelector('input').focus();
    }
    box.append(
      list,
      action('accountAddressAdd', () => {
        if (current.profile.addresses.length >= ACCOUNT_LIMITS.addresses)
          feedback.textContent = t('accountAddressLimit');
        else edit();
      }),
      feedback,
      editor,
    );
    parent.append(box);
    repaint();
  }
  function renderDiet(parent) {
    const box = section('accountDiet'),
      form = el('form', { class: 'account-form' }),
      feedback = el('p', { role: 'status' });
    box.append(el('p', { class: 'field-help' }, t('accountDietHelp')));
    for (const [type, key] of [
      ['allergen', 'accountAvoidAllergens'],
      ['diet', 'accountPreferredDiets'],
    ]) {
      const fields = el('fieldset');
      fields.append(el('legend', {}, t(key)));
      for (const value of RESTRICTIONS.filter((item) => item.startsWith(`${type}:`))) {
        const label = el('label', { class: 'check' }),
          input = el('input', { type: 'checkbox', name: 'restriction', value });
        input.checked = current.profile.dietaryRestrictions.includes(value);
        label.append(input, el('span', {}, t(messageKey(type, value.split(':')[1]))));
        fields.append(label);
      }
      form.append(fields);
    }
    form.append(
      el('button', { type: 'submit', class: 'btn btn-primary' }, t('accountSave')),
      feedback,
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = new FormData(form).getAll('restriction');
      void run(form, feedback, () => service.saveRestrictions(values), publish);
    });
    box.append(form);
    parent.append(box);
  }
  function renderPoints(parent) {
    const box = section('accountPoints');
    box.append(
      el(
        'p',
        { class: 'account-balance' },
        t('accountPointsBalance', { count: current.profile.bonusPoints }),
      ),
      el('p', {}, t('accountPointsHelp')),
      el(
        'p',
        {},
        t('accountMembership', {
          tier:
            current.profile.membershipTier === 'none'
              ? t('accountTierNone')
              : current.profile.membershipTier,
        }),
      ),
    );
    parent.append(box);
  }
  function renderOrders(parent) {
    const box = section('accountOrders'),
      list = el('div', { class: 'account-order-list' }),
      feedback = el('p', { role: 'status' });
    let cursor = null;
    const more = action(
      'accountLoadOrders',
      () =>
        void run(
          box,
          feedback,
          () => service.orders(cursor),
          (page) => {
            if (!page.items.length && !cursor) list.append(el('p', {}, t('accountOrdersEmpty')));
            for (const order of page.items) {
              const row = el('article', { class: 'account-order' }),
                date = order.createdAt?.toMillis?.();
              row.append(
                el(
                  'h3',
                  {},
                  t('accountOrderDate', {
                    date: date
                      ? new Intl.DateTimeFormat(currentLocale(), {
                          dateStyle: 'medium',
                          timeZone: CONFIG.timeZone,
                        }).format(date)
                      : order.id,
                  }),
                ),
                el('p', { class: 'order-number' }, order.id),
                el('p', {}, order.groups.map((group) => group.name).join(' · ')),
                el('p', {}, money(order.total)),
              );
              const actions = el('div', { class: 'account-actions' }),
                preview = el('div');
              actions.append(
                el(
                  'a',
                  {
                    class: 'btn btn-outline',
                    href: `/order-tracking.html?${new URLSearchParams({ id: order.id })}`,
                  },
                  t('accountViewOrder'),
                ),
                action(
                  'accountRepeat',
                  () =>
                    void run(
                      row,
                      feedback,
                      () => service.repeat(order),
                      (prepared) => {
                        const panel = el('div', { class: 'account-repeat' }),
                          items = el('ul');
                        panel.append(
                          el('h3', {}, t('accountRepeatPreview')),
                          el('p', {}, t('accountRepeatHelp')),
                        );
                        for (const line of prepared.lines) {
                          const dish = prepared.catalog.dishes.find(
                              (item) => item.id === line.dishId,
                            ),
                            option = dish.options[line.optionIndex];
                          items.append(
                            el(
                              'li',
                              {},
                              `${dish.name}${option ? ` · ${option.name}` : ''} × ${line.quantity} · ${money((dish.price + (option?.price || 0)) * line.quantity)}`,
                            ),
                          );
                        }
                        const result = el('p', { role: 'status' });
                        panel.append(
                          items,
                          action('accountRepeatAdd', (event) => {
                            try {
                              store.addMany(prepared.lines);
                              event.currentTarget.disabled = true;
                              result.textContent = t('accountRepeatDone');
                            } catch (error) {
                              result.textContent = accountErrorText(error);
                            }
                          }),
                          el('a', { class: 'text-link', href: '/cart.html' }, t('cartView')),
                          result,
                        );
                        preview.replaceChildren(panel);
                      },
                      true,
                    ),
                ),
              );
              row.append(actions, preview);
              list.append(row);
            }
            cursor = page.cursor;
            more.textContent = t('accountMoreOrders');
            more.hidden = !page.hasMore;
          },
          true,
        ),
    );
    box.append(more, feedback, list);
    parent.append(box);
  }
  function renderFavorites(parent) {
    const box = section('accountFavorites'),
      list = el('div', { class: 'account-favorite-list' }),
      feedback = el('p', { role: 'status' });
    const paint = (catalog) => {
      list.replaceChildren();
      if (!current.profile.favorites.length) list.append(el('p', {}, t('accountFavoritesEmpty')));
      for (const key of current.profile.favorites) {
        const [type, id] = key.split(':'),
          item = catalog[type === 'dish' ? 'dishes' : 'restaurants'].find((item) => item.id === id),
          row = el('article', { class: 'account-favorite' });
        if (item)
          row.append(
            el(
              'a',
              {
                class: 'text-link',
                href: type === 'dish' ? restaurantUrl(item.restaurantId, id) : restaurantUrl(id),
              },
              item.name,
            ),
          );
        else row.append(el('p', {}, t('accountFavoriteUnavailable')));
        row.append(
          action(
            'favoriteRemove',
            () =>
              void run(
                box,
                feedback,
                () => service.toggleFavorite(key),
                (profile) => {
                  publish(profile);
                  paint(catalog);
                },
              ),
          ),
        );
        list.append(row);
      }
    };
    box.append(
      action(
        'accountLoadFavorites',
        () =>
          void run(
            box,
            feedback,
            () => {
              if (!current.profile.favorites.length) return { dishes: [], restaurants: [] };
              catalogPromise ||= repository.load().catch((error) => {
                catalogPromise = null;
                throw error;
              });
              return catalogPromise;
            },
            paint,
            true,
          ),
      ),
      feedback,
      list,
    );
    parent.append(box);
  }
  function renderDeletion(parent) {
    const box = section('accountSecurity'),
      feedback = el('p', { role: 'status' });
    box.append(
      action('accountLogout', async () => {
        if (deleting) return;
        try {
          await auth.logout();
          location.assign('/login.html');
        } catch (error) {
          feedback.textContent = accountErrorText(error);
        }
      }),
    );
    if (current.profile.role !== 'customer') {
      box.append(el('p', {}, t('accountDeleteStaff')));
      parent.append(box);
      return;
    }
    const form = el('form', { class: 'account-form account-delete' });
    form.append(
      el('h3', {}, t('accountDeleteTitle')),
      el('p', {}, t(current.profile.closedAt ? 'accountClosed' : 'accountDeleteHelp')),
      orderField('confirmation', 'accountDeleteWord', {
        required: '',
        pattern: 'УДАЛИТЬ',
        autocomplete: 'off',
      }),
    );
    const passwordProvider = current.user.providerData?.some(
      (value) => value.providerId === 'password',
    );
    const appleProvider = current.user.providerData?.some(
      (value) => value.providerId === 'apple.com',
    );
    if (passwordProvider)
      form.append(
        orderField('password', 'accountPassword', {
          type: 'password',
          required: '',
          autocomplete: 'current-password',
        }),
      );
    const consent = el('label', { class: 'check' });
    consent.append(
      el('input', { type: 'checkbox', name: 'consent', required: '' }),
      el('span', {}, t('accountDeleteConfirm')),
    );
    form.append(
      consent,
      el(
        'button',
        { type: 'submit', class: 'btn btn-outline' },
        t(
          passwordProvider
            ? 'accountDelete'
            : appleProvider
              ? 'accountDeleteApple'
              : 'accountDeleteGoogle',
        ),
      ),
      feedback,
    );
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (
        deleting ||
        form.elements.confirmation.value !== 'УДАЛИТЬ' ||
        !form.elements.consent.checked
      )
        return;
      const uid = current.user.uid,
        revision = version,
        password = form.elements.password?.value || '';
      deleting = true;
      [...form.elements].forEach((input) => {
        input.disabled = true;
      });
      feedback.textContent = t('accountDeleting');
      try {
        await auth.reauthenticate(
          password,
          passwordProvider ? 'password' : appleProvider ? 'apple' : 'google',
        );
        if (form.elements.password) form.elements.password.value = '';
        if (!active(revision)) throw new Error('Session changed');
        await service.closeProfile(uid);
        store.forget(uid);
        if (active(revision)) {
          root.replaceChildren(el('p', { role: 'status' }, t('accountDeleting')));
        }
        await service.erasePersonalData(uid);
        finishingAuthDelete = true;
        await auth.deleteCurrentUser(uid);
        if (active(revision)) {
          deletionFinished = true;
          current = null;
          version++;
          root.replaceChildren(
            el('h2', {}, t('accountDeleted')),
            el('a', { class: 'btn btn-primary', href: '/restaurants.html' }, t('accountBack')),
          );
        }
      } catch (error) {
        if (active(revision) && current?.user?.uid === uid) {
          root.replaceChildren();
          try {
            current = { ...current, profile: await service.profile() };
          } catch {
            /* Повторный вход остаётся доступен при потере сессии. */
          }
          renderDeletion(root);
          root.append(
            el(
              'p',
              { role: 'alert', class: 'notice' },
              `${t('accountDeleteFailure')} ${accountErrorText(error)}`,
            ),
          );
        }
      } finally {
        deleting = false;
        finishingAuthDelete = false;
        if (form.elements.password) form.elements.password.value = '';
      }
    });
    box.append(form);
    parent.append(box);
  }
  root.append(el('p', { role: 'status' }, t('accountLoading')));
  const stop = auth.observe(render, () => {
    if (alive && !deleting && !deletionFinished) {
      current = null;
      version++;
      root.replaceChildren(
        el('p', {}, t('accountError')),
        el('a', { class: 'btn btn-primary', href: '/login.html' }, t('authLoginLink')),
      );
    }
  });
  window.addEventListener(
    'pagehide',
    () => {
      alive = false;
      version++;
      stop();
      root.replaceChildren();
    },
    { once: true },
  );
}
