import { authService } from './auth.js';
import { cartStore } from './cart.js';
import { catalogRepository } from './catalog.js';
import { orderService } from './orders.js';
import { calculateOrder, lineKey, localDay, validSchedule, slotMillis } from './order-model.js';
import { errorMessage, orderSummary, cartWarnings, appendDietaryWarnings } from './cart-ui.js';
import { deliveryMap } from './delivery-map.js';
import { el } from './ui.js';
import { t } from './i18n.js';
import { money } from './catalog-view.js';
import { premiumService } from './premium.js';

export function orderField(name, label, { type = 'text', value = '', ...attributes } = {}) {
  const wrapper = el('div', { class: 'order-field' });
  const input =
    type === 'textarea'
      ? el('textarea', { name, id: `order-${name}`, rows: '3', ...attributes })
      : el('input', { name, id: `order-${name}`, type, ...attributes });
  input.value = value;
  wrapper.append(el('label', { for: input.id }, t(label)), input);
  return wrapper;
}
function choice(name, label, options) {
  const wrapper = el('div', { class: 'order-field' });
  const select = el('select', { name, id: `order-${name}` });
  for (const [value, text] of options) select.append(el('option', { value }, text));
  wrapper.append(el('label', { for: select.id }, t(label)), select);
  return wrapper;
}
function section(title) {
  const fieldset = el('fieldset', { class: 'order-section' });
  fieldset.append(el('legend', {}, t(title)));
  return fieldset;
}
function checkbox(name, text) {
  const label = el('label', { class: 'check' });
  label.append(el('input', { type: 'checkbox', name }), el('span', {}, text));
  return label;
}

export function initCheckout({
  service = orderService,
  store = cartStore,
  auth = authService,
  repository = catalogRepository,
} = {}) {
  const root = document.querySelector('[data-checkout-root]');
  let catalog,
    policy,
    session = null,
    rendered = '',
    alive = true;
  const render = () => {
    if (!alive || !policy || !catalog || session === null) return;
    if (!session.user || !session.profile) {
      root.replaceChildren(
        el('h2', {}, t('checkoutLogin')),
        el('p', {}, t('checkoutLoginBody')),
        el(
          'a',
          { href: '/login.html?next=checkout', class: 'btn btn-primary' },
          t('authLoginLink'),
        ),
      );
      rendered = '';
      return;
    }
    const state = store.snapshot();
    if (
      state.uid !== session.user.uid ||
      state.status === 'syncing' ||
      state.status === 'error' ||
      state.conflict
    ) {
      root.replaceChildren();
      cartWarnings(state, root);
      rendered = '';
      return;
    }
    const lines = state.items.filter((line) => state.selected.includes(lineKey(line)));
    const signature = JSON.stringify(lines);
    if (signature === rendered) return;
    rendered = signature;
    let initial;
    try {
      initial = calculateOrder(lines, catalog, policy);
    } catch (error) {
      root.replaceChildren(
        el('p', { class: 'notice' }, errorMessage(error)),
        el('a', { href: '/cart.html', class: 'btn btn-outline' }, t('cartView')),
      );
      return;
    }
    const form = el('form', { class: 'checkout-form' });
    const fields = el('div');
    const person = section('checkoutRecipient');
    person.append(
      orderField('name', 'checkoutName', {
        required: '',
        minlength: '2',
        maxlength: '80',
        autocomplete: 'name',
        value: session.profile.name,
      }),
      orderField('phone', 'checkoutPhone', {
        type: 'tel',
        required: '',
        autocomplete: 'tel',
        value: session.profile.phone,
      }),
    );
    const address = section('checkoutAddress');
    const addresses = session.profile.addresses || [];
    if (addresses.length)
      address.append(
        choice('savedAddress', 'accountSavedAddress', [
          ['', t('accountNewAddress')],
          ...addresses.map((value) => [value.id, value.label]),
        ]),
      );
    const map = deliveryMap(policy, {
      onSelect: ({ lat, lng }) => {
        form.elements.lat.value = lat;
        form.elements.lng.value = lng;
      },
    });
    address.append(
      orderField('street', 'checkoutStreet', {
        required: '',
        minlength: '3',
        maxlength: '120',
        autocomplete: 'address-line1',
      }),
      orderField('house', 'checkoutHouse', { required: '', maxlength: '20' }),
      orderField('apartment', 'checkoutApartment', {
        maxlength: '20',
        autocomplete: 'address-line2',
      }),
      orderField('entrance', 'checkoutEntrance', { maxlength: '10' }),
      orderField('floor', 'checkoutFloor', { maxlength: '10' }),
      orderField('comment', 'checkoutComment', { type: 'textarea', maxlength: '300' }),
    );
    const coords = el('details', { class: 'coordinate-fields' });
    coords.append(
      el('summary', {}, t('checkoutCoordinates')),
      orderField('lat', 'checkoutLatitude', {
        type: 'number',
        step: 'any',
        min: '-90',
        max: '90',
        required: '',
      }),
      orderField('lng', 'checkoutLongitude', {
        type: 'number',
        step: 'any',
        min: '-180',
        max: '180',
        required: '',
      }),
    );
    // Поля остаются доступны с клавиатуры и при недоступных плитках карты.
    coords.open = true;
    address.append(el('p', { class: 'field-help' }, t('checkoutMapHelp')), coords, map);
    const when = section('checkoutWhen');
    when.append(
      choice('deliveryMode', 'checkoutMode', [
        ['asap', t('checkoutAsap')],
        ['slot', t('checkoutSlot')],
      ]),
      orderField('date', 'checkoutDate', {
        type: 'date',
        value: localDay(),
        min: localDay(),
        max: localDay(Date.now() + 14 * 86400000),
      }),
      choice(
        'time',
        'checkoutTime',
        Array.from({ length: (policy.closeMinute - policy.openMinute) / 60 }, (_, index) => {
          const hour = String(policy.openMinute / 60 + index).padStart(2, '0');
          return [`${hour}:00`, `${hour}:00–${String(Number(hour) + 1).padStart(2, '0')}:00`];
        }),
      ),
    );
    const closed = !validSchedule('asap', Date.now(), policy);
    if (closed) when.append(el('p', { class: 'field-help' }, t('checkoutClosed')));
    const extras = section('checkoutOccasion');
    extras.append(
      choice(
        'occasion',
        'checkoutOccasion',
        ['none', 'birthday', 'anniversary', 'business', 'proposal'].map((code) => [
          code,
          t(`occasion${code[0].toUpperCase()}${code.slice(1)}`),
        ]),
      ),
      orderField('greetingCard', 'checkoutGreeting', { type: 'textarea', maxlength: '300' }),
      checkbox('candle', t('checkoutCandle', { price: money(policy.candlePrice) })),
      orderField('tip', 'checkoutTip', {
        type: 'number',
        min: '0',
        max: '50000',
        step: '1',
        value: '0',
      }),
    );
    const payment = section('checkoutPayment');
    payment.append(
      choice(
        'paymentMethod',
        'checkoutPayment',
        policy.paymentMethods.map((method) => [
          method,
          t(method === 'cash' ? 'paymentCash' : 'paymentTerminal'),
        ]),
      ),
      el('p', { class: 'field-help' }, t('paymentManualNote')),
    );
    const giftCode = orderField('giftCardCode', 'giftCodeLabel', {
        maxlength: '39',
        autocomplete: 'off',
        autocapitalize: 'characters',
        pattern: '(?:[A-Fa-f0-9]{4}-){7}[A-Fa-f0-9]{4}',
      }),
      giftApply = el('button', { type: 'button', class: 'btn btn-outline' }, t('giftApply')),
      giftFeedback = el('p', { role: 'status', class: 'field-help' });
    payment.append(giftCode, giftApply, giftFeedback);
    if (session.profile.bonusPoints > 0)
      payment.append(
        el('p', {}, t('checkoutBonus', { count: session.profile.bonusPoints })),
        checkbox('bonusRequested', t('checkoutBonusRequest')),
        el('p', { class: 'field-help' }, t('checkoutBonusNote')),
      );
    if (initial.items.some((item) => item.alcohol))
      payment.append(checkbox('ageConfirmed', t('checkoutAge')));
    fields.append(person, address, when, extras, payment);
    const aside = el('aside', { class: 'checkout-aside' });
    aside.append(el('h2', {}, t('checkoutSummary')));
    const list = el('ul', { class: 'checkout-items' });
    for (const item of initial.items)
      list.append(el('li', {}, `${item.name} × ${item.quantity} · ${money(item.lineTotal)}`));
    aside.append(list);
    const summary = el('div');
    const promoInput = orderField('promoCode', 'orderPromo', {
      maxlength: '20',
      autocomplete: 'off',
    });
    const apply = el('button', { type: 'button', class: 'btn btn-outline' }, t('orderPromoApply'));
    const remove = el(
      'button',
      { type: 'button', class: 'text-link', hidden: '' },
      t('orderPromoRemove'),
    );
    const promoFeedback = el('p', { role: 'status', class: 'field-help' });
    const error = el('p', { role: 'alert', class: 'notice', tabindex: '-1' });
    const submit = el('button', { type: 'submit', class: 'btn btn-primary' }, t('checkoutConfirm'));
    const previous = el('a', { class: 'text-link', hidden: '' }, t('orderPreviousAttempt'));
    aside.append(
      promoInput,
      apply,
      remove,
      promoFeedback,
      el('p', { class: 'field-help' }, t('orderPromoDemo')),
      summary,
      error,
      submit,
      previous,
    );
    form.append(fields, aside);
    root.replaceChildren(form);
    appendDietaryWarnings(person, lines, catalog, session.profile);
    if (addresses.length) {
      const fillAddress = () => {
        const value = addresses.find((item) => item.id === form.elements.savedAddress.value);
        for (const name of ['street', 'house', 'apartment', 'entrance', 'floor', 'comment'])
          form.elements[name].value = value?.[name] || '';
        form.elements.lat.value = value?.coords.lat ?? '';
        form.elements.lng.value = value?.coords.lng ?? '';
        map.updatePoint(value?.coords || null);
      };
      form.elements.savedAddress.value = addresses[0].id;
      fillAddress();
      form.elements.savedAddress.addEventListener('change', fillAddress);
    }
    const phone = form.elements.phone;
    phone.addEventListener('input', () => {
      let digits = phone.value.replace(/\D/g, '').slice(0, 11);
      if (digits[0] === '8') digits = `7${digits.slice(1)}`;
      if (digits && digits[0] !== '7') digits = `7${digits}`.slice(0, 11);
      phone.value = digits ? `+${digits}` : '';
    });
    form.elements.deliveryMode.value = closed ? 'slot' : 'asap';
    form.elements.deliveryMode.options[0].disabled = closed;
    let initialSlotFound = false;
    for (let day = 0; day <= 14 && !initialSlotFound; day++) {
      const date = localDay(Date.now() + day * 86400000);
      for (const option of form.elements.time.options) {
        if (validSchedule('slot', slotMillis(date, option.value, policy), policy)) {
          form.elements.date.value = date;
          form.elements.time.value = option.value;
          initialSlotFound = true;
          break;
        }
      }
    }
    function updateSchedule() {
      const slot = form.elements.deliveryMode.value === 'slot';
      form.elements.date.required = slot;
      form.elements.date.disabled = !slot;
      form.elements.time.required = slot;
      form.elements.time.disabled = !slot;
    }
    updateSchedule();
    form.elements.deliveryMode.addEventListener('change', updateSchedule);
    let promo = null,
      giftCard = null,
      giftCardUsed = 0,
      quote = initial,
      busy = false,
      attempt = null;
    function updateQuote() {
      try {
        quote = calculateOrder(lines, catalog, policy, {
          promo,
          candle: form.elements.candle.checked,
          tip: Number(form.elements.tip.value),
        });
        summary.replaceChildren(orderSummary({ ...quote, total: quote.total - giftCardUsed }));
        error.textContent = '';
      } catch (failure) {
        error.textContent = errorMessage(failure);
      }
    }
    for (const name of ['candle', 'tip'])
      form.elements[name].addEventListener('change', updateQuote);
    apply.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      apply.disabled = true;
      try {
        promo = await service.promo(
          form.elements.promoCode.value.trim().toUpperCase(),
          initial.subtotal,
        );
        promoFeedback.textContent = t('orderPromoApplied');
        form.elements.promoCode.value = promo.code;
        remove.hidden = false;
        updateQuote();
      } catch {
        promo = null;
        promoFeedback.textContent = t('orderPromoInvalid');
        updateQuote();
      } finally {
        busy = false;
        apply.disabled = false;
      }
    });
    remove.addEventListener('click', () => {
      promo = null;
      form.elements.promoCode.value = '';
      promoFeedback.textContent = '';
      remove.hidden = true;
      updateQuote();
    });
    giftApply.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      giftApply.disabled = true;
      try {
        giftCard = await premiumService.previewGiftCard(form.elements.giftCardCode.value);
        giftCardUsed = Math.min(giftCard.balance, quote.total);
        giftFeedback.textContent = t('giftApplied', { amount: money(giftCardUsed) });
        updateQuote();
      } catch {
        giftCard = null;
        giftCardUsed = 0;
        giftFeedback.textContent = t('giftInvalid');
        updateQuote();
      } finally {
        busy = false;
        giftApply.disabled = false;
      }
    });
    form.elements.giftCardCode.addEventListener('input', () => {
      giftCard = null;
      giftCardUsed = 0;
      giftFeedback.textContent = '';
      updateQuote();
    });
    form.elements.promoCode.addEventListener('input', () => {
      if (promo && form.elements.promoCode.value.trim().toUpperCase() !== promo.code) {
        promo = null;
        remove.hidden = true;
        promoFeedback.textContent = '';
        updateQuote();
      }
    });
    updateQuote();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy || !form.reportValidity()) return;
      const values = Object.fromEntries(new FormData(form));
      values.candle = form.elements.candle.checked;
      values.ageConfirmed = form.elements.ageConfirmed?.checked || false;
      values.bonusRequested = form.elements.bonusRequested?.checked
        ? Math.min(session.profile.bonusPoints, quote.total)
        : 0;
      const intentKey = `aurum:checkout:${session.user.uid}`;
      let intent;
      try {
        intent = JSON.parse(sessionStorage.getItem(intentKey));
      } catch {
        /* Повтор в текущей форме остаётся защищён локальной переменной. */
      }
      intent ||= { id: crypto.randomUUID() };
      attempt ||= intent;
      intent = attempt;
      try {
        sessionStorage.setItem(intentKey, JSON.stringify(intent));
      } catch {
        /* Idempotency ID всё равно сохраняется в замыкании формы. */
      }
      const orderId = intent.id;
      previous.href = `/order-tracking.html?id=${encodeURIComponent(orderId)}`;
      const disabledControls = [...form.elements].map((element) => [element, element.disabled]);
      busy = true;
      disabledControls.forEach(([element]) => {
        element.disabled = true;
      });
      submit.textContent = t('checkoutBusy');
      error.textContent = '';
      try {
        const order = await service.createOrder({
          id: orderId,
          lines,
          input: values,
          promoCode: promo?.code || '',
          giftCard: giftCard ? { hash: giftCard.hash } : null,
          expectedTotal: quote.total - giftCardUsed,
        });
        store.acceptOrder(order.remainingItems);
        try {
          sessionStorage.removeItem(intentKey);
        } catch {
          /* Заказ уже сохранён атомарно. */
        }
        location.assign(`/order-tracking.html?id=${encodeURIComponent(order.id)}&created=1`);
      } catch (failure) {
        if (failure.catalog) {
          catalog = { ...catalog, ...failure.catalog };
          promo = null;
          updateQuote();
        }
        error.textContent = errorMessage(failure);
        previous.hidden = false;
        error.focus();
      } finally {
        busy = false;
        disabledControls.forEach(([element, disabled]) => {
          element.disabled = disabled;
        });
        submit.textContent = t('checkoutConfirm');
      }
    });
  };
  Promise.all([repository.load(), service.policy()])
    .then(([data, ordering]) => {
      catalog = data;
      policy = ordering;
      render();
    })
    .catch(() => {
      root.replaceChildren(
        el('p', { class: 'notice' }, t('orderOffline')),
        el('a', { href: '/cart.html', class: 'btn btn-outline' }, t('cartView')),
      );
    });
  const authStop = auth.observe(
    (value) => {
      session = value;
      render();
    },
    () => {
      session = { user: null };
      render();
    },
  );
  const cartStop = store.subscribe(render);
  window.addEventListener(
    'pagehide',
    () => {
      alive = false;
      authStop();
      cartStop();
      root.replaceChildren();
    },
    { once: true },
  );
}
