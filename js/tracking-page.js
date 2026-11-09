import { authService } from './auth.js';
import { orderService } from './orders.js';
import { el } from './ui.js';
import { currentLocale, t } from './i18n.js';
import { CONFIG } from './config.js';
import { orderSummary } from './cart-ui.js';
import { deliveryMap } from './delivery-map.js';

export function initTracking({ service = orderService, auth = authService } = {}) {
  const root = document.querySelector('[data-tracking-root]');
  const id = new URL(location.href).searchParams.get('id');
  if (!/^[a-f0-9-]{36}$/.test(id || '')) {
    root.replaceChildren(el('p', {}, t('trackingMissing')));
    return;
  }
  let stop = () => {},
    owner = null,
    policy,
    messageCursor = null,
    alive = true,
    lastOrder = null;
  const sessionStatus = el('p', { role: 'status', class: 'field-help' });
  const details = el('div'),
    mapRoot = el('div'),
    support = el('section', { class: 'support-panel' });
  root.replaceChildren(sessionStatus, details, mapRoot, support);
  service
    .policy()
    .then((value) => {
      policy = value;
      if (lastOrder && !mapRoot.children.length)
        mapRoot.append(
          deliveryMap(policy, { coords: lastOrder.courierCoords || lastOrder.address.coords }),
        );
    })
    .catch(() => {});
  const render = (order) => {
    if (!alive) return;
    lastOrder = order;
    if (!order) {
      details.replaceChildren(el('p', {}, t('trackingMissing')));
      support.hidden = true;
      mapRoot.replaceChildren();
      return;
    }
    sessionStatus.textContent = t('trackingLive');
    support.hidden = false;
    const heading = el('div', { class: 'tracking-heading' });
    heading.append(
      el('p', { class: 'eyebrow' }, t('trackingNumber')),
      el('p', { class: 'order-number' }, order.id),
    );
    const steps = ['new', 'preparing', 'ready', 'on_way', 'delivered'];
    const keys = ['statusNew', 'statusPreparing', 'statusReady', 'statusOnWay', 'statusDelivered'];
    const timeline = el('ol', { class: 'order-timeline' });
    for (const [index, status] of steps.entries()) {
      const step = el(
        'li',
        { class: steps.indexOf(order.status) >= index ? 'is-complete' : '' },
        t(keys[index]),
      );
      if (order.status === status) step.setAttribute('aria-current', 'step');
      timeline.append(step);
    }
    if (order.status === 'cancelled') {
      heading.append(el('h2', {}, t('statusCancelled')));
      if (order.cancelReason)
        heading.append(el('p', {}, t('trackingCancelReason', { reason: order.cancelReason })));
    } else heading.append(timeline);
    const address = el('section', { class: 'order-section' });
    address.append(
      el('h2', {}, t('trackingAddress')),
      el('p', {}, `${order.name} · ${order.phone}`),
      el(
        'p',
        {},
        `${order.address.street}, ${order.address.house}${order.address.apartment ? ` · ${order.address.apartment}` : ''}`,
      ),
    );
    if (order.address.comment) address.append(el('p', {}, order.address.comment));
    heading.append(
      el(
        'p',
        {},
        order.deliveryMode === 'slot' && order.deliveryAt
          ? t('trackingScheduled', {
              date: new Intl.DateTimeFormat(currentLocale(), {
                timeZone: CONFIG.timeZone,
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(order.deliveryAt.toMillis()),
            })
          : t('trackingETA', { count: order.etaMinutes }),
      ),
      el(
        'p',
        { class: 'notice' },
        t(
          {
            unpaid: 'trackingPaymentUnpaid',
            paid: 'trackingPaymentPaid',
            refunded: 'trackingPaymentRefunded',
          }[order.paymentStatus] || 'trackingPaymentUnpaid',
        ),
      ),
    );
    const composition = el('div', { class: 'tracking-composition' });
    for (const group of order.groups) {
      const section = el('section', { class: 'order-section' });
      section.append(el('h2', {}, group.name));
      const list = el('ul', { class: 'checkout-items' });
      for (const item of order.items.filter((item) => item.restaurantId === group.restaurantId)) {
        const line = el('li');
        line.append(el('span', {}, `${item.name} × ${item.quantity}`));
        if (item.note) line.append(el('p', { class: 'field-help' }, item.note));
        list.append(line);
      }
      section.append(list);
      composition.append(section);
    }
    if (order.bonusRequested)
      heading.append(el('p', {}, t('trackingBonusRequest', { count: order.bonusRequested })));
    if (order.status === 'delivered' && order.bonusAwarded > 0)
      heading.append(el('p', {}, t('trackingBonusAwarded', { count: order.bonusAwarded })));
    details.replaceChildren(heading, address, composition, orderSummary(order));
    if (!mapRoot.children.length && policy)
      mapRoot.append(deliveryMap(policy, { coords: order.courierCoords || order.address.coords }));
    else mapRoot.firstElementChild?.updatePoint?.(order.courierCoords || order.address.coords);
    if (!support.children.length) buildSupport();
  };
  function buildSupport() {
    support.append(
      el('h2', {}, t('trackingSupport')),
      el('p', { class: 'field-help' }, t('supportNotice')),
    );
    const messages = el('div', { class: 'support-messages' }),
      status = el('p', { role: 'status' });
    const refresh = el('button', { type: 'button', class: 'text-link' }, t('supportRefresh'));
    const older = el(
      'button',
      { type: 'button', class: 'text-link', hidden: '' },
      t('supportOlder'),
    );
    const form = el('form');
    const label = el('label', {}, t('supportMessage'));
    const input = el('textarea', {
      maxlength: '1000',
      required: '',
      rows: '3',
      name: 'message',
      'aria-label': t('supportMessage'),
    });
    label.append(input);
    const send = el('button', { type: 'submit', class: 'btn btn-outline' }, t('supportSend'));
    form.append(label, send);
    async function load(append = false) {
      refresh.disabled = true;
      older.disabled = true;
      try {
        const page = await service.messages(id, append ? messageCursor : null);
        if (!alive) return;
        messageCursor = page.cursor;
        older.hidden = !page.hasMore;
        const rows = page.items.map((message) => {
          const article = el('article');
          article.append(
            el(
              'p',
              { class: 'eyebrow' },
              t(message.senderType === 'customer' ? 'supportCustomer' : 'supportStaff'),
            ),
            el('p', {}, message.text),
          );
          return article;
        });
        if (append) messages.append(...rows);
        else messages.replaceChildren(...rows);
        if (!messages.children.length) messages.append(el('p', {}, t('supportEmpty')));
      } catch {
        status.textContent = t('supportError');
      } finally {
        refresh.disabled = false;
        older.disabled = false;
      }
    }
    refresh.addEventListener('click', () => void load());
    older.addEventListener('click', () => void load(true));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      send.disabled = true;
      try {
        await service.sendMessage(id, input.value);
        input.value = '';
        status.textContent = t('supportSent');
        await load();
      } catch {
        status.textContent = t('supportError');
      } finally {
        send.disabled = false;
      }
    });
    support.append(refresh, older, messages, form, status);
    void load();
  }
  const begin = () => {
    stop();
    details.replaceChildren();
    lastOrder = null;
    support.replaceChildren();
    mapRoot.replaceChildren();
    stop = service.watchOrder(id, render, () => {
      lastOrder = null;
      support.replaceChildren();
      mapRoot.replaceChildren();
      sessionStatus.textContent = t('trackingOffline');
      const retry = el('button', { type: 'button', class: 'btn btn-outline' }, t('trackingRetry'));
      retry.addEventListener('click', begin);
      details.replaceChildren(el('p', {}, t('trackingMissing')), retry);
    });
  };
  const authStop = auth.observe(
    (session) => {
      const uid = session.profile && session.user?.uid;
      if (!uid) {
        stop();
        owner = null;
        lastOrder = null;
        details.replaceChildren(
          el('a', { href: '/login.html', class: 'btn btn-primary' }, t('authLoginLink')),
        );
        support.replaceChildren();
        mapRoot.replaceChildren();
      } else if (owner !== uid) {
        owner = uid;
        begin();
      }
    },
    () => {
      stop();
      owner = null;
      lastOrder = null;
      details.replaceChildren(el('p', {}, t('trackingMissing')));
      support.replaceChildren();
      mapRoot.replaceChildren();
    },
  );
  window.addEventListener(
    'pagehide',
    () => {
      alive = false;
      stop();
      authStop();
      root.replaceChildren();
    },
    { once: true },
  );
}
