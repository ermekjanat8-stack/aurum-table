import { authService } from './auth.js';
import { premiumService } from './premium.js';
import { el } from './ui.js';
import { currentLocale, t } from './i18n.js';
import { CONFIG } from './config.js';

const field = (name, label, attributes = {}) => {
  const input = el('input', { id: `reservation-${name}`, name, ...attributes });
  const wrapper = el('label', { class: 'order-field' });
  wrapper.append(el('span', {}, t(label)), input);
  return wrapper;
};
function localDate(days) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: CONFIG.timeZone }).format(
    Date.now() + days * 86400000,
  );
}
export function initReservationPage({ service = premiumService, auth = authService } = {}) {
  const root = document.querySelector('[data-reservation-root]');
  let dead = false;
  const stop = auth.observe(
    async (session) => {
      if (dead) return;
      if (!session.user || !session.profile) {
        root.replaceChildren(
          el('p', {}, t('reservationLogin')),
          el(
            'a',
            { class: 'btn btn-primary', href: '/login.html?next=reserve.html' },
            t('authLoginLink'),
          ),
        );
        return;
      }
      root.replaceChildren(el('p', { role: 'status' }, t('reservationLoading')));
      try {
        const restaurants = await service.listRestaurants();
        if (dead) return;
        if (!restaurants.length) {
          root.replaceChildren(el('p', {}, t('reservationUnavailable')));
          return;
        }
        const form = el('form', { class: 'premium-form' });
        const restaurant = el('select', {
          id: 'reservation-restaurant',
          name: 'restaurantId',
          required: '',
        });
        for (const item of restaurants)
          restaurant.append(el('option', { value: item.id }, item.name));
        const requestedRestaurant = new URLSearchParams(location.search).get('id');
        if (restaurants.some((item) => item.id === requestedRestaurant))
          restaurant.value = requestedRestaurant;
        const date = field('date', 'reservationDate', {
          type: 'date',
          required: '',
          min: localDate(1),
          max: localDate(90),
          value: localDate(1),
        });
        const time = el('select', { id: 'reservation-time', name: 'time', required: '' });
        const timeLabel = el('label', { class: 'order-field', for: time.id }, t('reservationTime'));
        timeLabel.append(time);
        const name = field('name', 'checkoutName', {
          required: '',
          minlength: '2',
          maxlength: '80',
          value: session.profile.name,
        });
        const phone = field('phone', 'checkoutPhone', {
          type: 'tel',
          required: '',
          pattern: '\\+7[0-9]{10}',
          value: session.profile.phone,
        });
        const guests = el('select', { id: 'reservation-guests', name: 'guests', required: '' });
        for (let count = 1; count <= 12; count++)
          guests.append(el('option', { value: count }, String(count)));
        const guestsLabel = el(
          'label',
          { class: 'order-field', for: guests.id },
          t('reservationGuests'),
        );
        guestsLabel.append(guests);
        const note = el('label', { class: 'order-field' }, t('reservationNote'));
        const textarea = el('textarea', {
          id: 'reservation-note',
          name: 'note',
          maxlength: '500',
          rows: '4',
        });
        note.append(textarea);
        const feedback = el('p', {
          class: 'premium-result',
          role: 'status',
          'aria-live': 'polite',
        });
        const submit = el(
          'button',
          { class: 'btn btn-primary', type: 'submit' },
          t('reservationSubmit'),
        );
        const mine = el('section', {
          class: 'premium-grid',
          'aria-labelledby': 'my-reservations-title',
        });
        form.append(
          el('label', { class: 'order-field', for: restaurant.id }, t('reservationRestaurant')),
          restaurant,
          date,
          timeLabel,
          guestsLabel,
          name,
          phone,
          note,
          submit,
          feedback,
        );
        root.replaceChildren(form, mine);
        async function loadMine() {
          mine.replaceChildren(
            el('h2', { id: 'my-reservations-title' }, t('reservationMine')),
            el('p', { role: 'status' }, t('reservationLoading')),
          );
          try {
            const page = await service.reservations({ pageSize: 10 });
            if (dead) return;
            mine.replaceChildren(el('h2', { id: 'my-reservations-title' }, t('reservationMine')));
            if (!page.items.length) mine.append(el('p', {}, t('reservationMineEmpty')));
            for (const record of page.items) {
              const item = el('article', { class: 'premium-card' });
              const dateText = new Intl.DateTimeFormat(currentLocale(), {
                timeZone: CONFIG.timeZone,
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(record.startsAt.toMillis());
              item.append(
                el('h3', {}, record.restaurantId),
                el(
                  'p',
                  {},
                  t('premiumReservationDetails', {
                    restaurant: record.restaurantId,
                    date: dateText,
                    guests: record.guests,
                    name: record.name,
                    phone: record.phone,
                  }),
                ),
                el('p', {}, t(`premiumStatus_${record.status}`)),
              );
              if (
                record.status === 'pending' &&
                record.startsAt.toMillis() > Date.now() + 2 * 60 * 60 * 1000
              ) {
                const cancel = el(
                  'button',
                  { type: 'button', class: 'btn btn-outline' },
                  t('reservationCancel'),
                );
                cancel.addEventListener('click', async () => {
                  cancel.disabled = true;
                  try {
                    await service.cancelReservation(record.id);
                    await loadMine();
                  } catch {
                    feedback.textContent = t('reservationError');
                    cancel.disabled = false;
                  }
                });
                item.append(cancel);
              }
              mine.append(item);
            }
          } catch {
            if (!dead)
              mine.replaceChildren(
                el('h2', {}, t('reservationMine')),
                el('p', {}, t('reservationError')),
              );
          }
        }
        void loadMine();
        function renderTimes() {
          const item = restaurants.find((entry) => entry.id === restaurant.value);
          time.replaceChildren();
          const [openHour, openMinute] = item.workingHours.open.split(':').map(Number);
          const [closeHour, closeMinute] = item.workingHours.close.split(':').map(Number);
          const start = openHour * 60 + openMinute;
          const end = closeHour * 60 + closeMinute;
          for (let minute = start; minute + 30 <= end; minute += 30) {
            const hour = String(Math.floor(minute / 60)).padStart(2, '0');
            const mins = String(minute % 60).padStart(2, '0');
            const value = `${date.querySelector('input').value}T${hour}:${mins}:00+05:00`;
            const millis = Date.parse(value);
            if (millis <= Date.now() + 30 * 60000) continue;
            time.append(el('option', { value: String(millis) }, `${hour}:${mins}`));
          }
        }
        restaurant.addEventListener('change', renderTimes);
        date.querySelector('input').addEventListener('change', renderTimes);
        renderTimes();
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (!form.reportValidity() || !time.value) return;
          submit.disabled = true;
          feedback.textContent = t('reservationSaving');
          try {
            const booking = await service.createReservation({
              restaurantId: restaurant.value,
              startsAt: Number(time.value),
              guests: Number(guests.value),
              name: name.querySelector('input').value,
              phone: phone.querySelector('input').value,
              note: textarea.value,
            });
            feedback.textContent = t('reservationSaved');
            submit.remove();
            const link = el('a', { class: 'text-link', href: '/account.html' }, t('accountOpen'));
            form.append(link);
            feedback.dataset.reservationId = booking.id;
            void loadMine();
          } catch (error) {
            feedback.textContent = t(
              error.code === 'premium/full' ? 'reservationFull' : 'reservationError',
            );
            submit.disabled = false;
          }
        });
      } catch {
        root.replaceChildren(el('p', { class: 'notice' }, t('reservationError')));
      }
    },
    () => {
      if (!dead) root.replaceChildren(el('p', { class: 'notice' }, t('reservationError')));
    },
  );
  window.addEventListener(
    'pagehide',
    () => {
      dead = true;
      stop();
      root.replaceChildren();
    },
    { once: true },
  );
}
