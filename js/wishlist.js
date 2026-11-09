import { authService } from './auth.js';
import { catalogRepository, currentSeason } from './catalog.js';
import { dishCard, restaurantCard, restaurantUrl } from './catalog-view.js';
import { notificationService } from './notification-service.js';
import { returningWishlistItems, wishlistSnapshot } from './client-tools-model.js';
import { el } from './ui.js';
import { t } from './i18n.js';

const GUEST_KEY = 'aurum:wishlist:v1:guest';
const GUEST_NOTICES = 'aurum:notices:v1:guest';
const STATE_KEY = 'aurum:wishlist-state:v1:';
const NOTIFICATION_PREF = 'aurum:notifications-enabled:v1';

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value ?? fallback;
  } catch {
    return fallback;
  }
}
function readPreference(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeValue(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
function savedKeys(profile) {
  const local = readJson(GUEST_KEY, []);
  return [
    ...new Set([...(profile?.favorites || []), ...(Array.isArray(local) ? local : [])]),
  ].slice(0, 20);
}
function noticeTitle(notice, dish) {
  return t(notice.type === 'dish_seasonal' ? 'wishlistSeasonalNotice' : 'wishlistAvailableNotice', {
    name: dish?.name || t('wishlistUnavailableItem'),
  });
}

export async function initWishlistPage({
  repository = catalogRepository,
  auth = authService,
} = {}) {
  const root = document.querySelector('[data-wishlist-root]');
  if (!root) return;
  let catalog;
  try {
    catalog = await repository.load();
  } catch {
    root.replaceChildren(el('p', { class: 'notice' }, t('wishlistLoadError')));
    return;
  }

  let session = null,
    active = true,
    notices = [];
  const showBrowserNotice = (title, id) => {
    if (
      readPreference(NOTIFICATION_PREF) !== 'true' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    )
      return;
    try {
      const notification = new Notification(t('wishlistNotificationTitle'), {
        body: title,
        tag: id,
      });
      notification.onclick = () => {
        window.focus();
        location.assign(`/restaurant.html?dish=${encodeURIComponent(id)}`);
      };
    } catch {
      /* Браузер может запретить уведомление даже после разрешения. */
    }
  };

  async function scanReturns(keys, uid) {
    const ids = keys
      .filter((key) => key.startsWith('dish:'))
      .map((key) => key.slice(5))
      .filter((id) => catalog.dishes.some((dish) => dish.id === id));
    const dishes = ids.map((id) => catalog.dishes.find((dish) => dish.id === id));
    const season = currentSeason();
    const key = `${STATE_KEY}${uid || 'guest'}`;
    const previous = readJson(key, []);
    const events = returningWishlistItems(previous, dishes, season);
    const localNotices = readJson(GUEST_NOTICES, []);
    const guestNoticeList = Array.isArray(localNotices) ? localNotices : [];
    let writesSucceeded = true;
    for (const event of events) {
      const dish = dishes.find((item) => item.id === event.entityId);
      const title = noticeTitle(event, dish);
      if (uid) {
        try {
          await notificationService.create({
            ...event,
            ...(event.type === 'dish_seasonal' ? { season } : {}),
          });
          showBrowserNotice(title, event.entityId);
        } catch {
          writesSucceeded = false;
        }
      } else {
        const notice = { ...event, title, createdAt: Date.now(), read: false };
        guestNoticeList.unshift(notice);
        showBrowserNotice(title, event.entityId);
      }
    }
    if (writesSucceeded) writeValue(key, wishlistSnapshot(dishes, season));
    if (!uid && events.length) writeValue(GUEST_NOTICES, guestNoticeList.slice(0, 20));
    if (events.length) document.dispatchEvent(new Event('notifications-updated'));
  }

  async function loadNotices(uid) {
    if (uid) {
      try {
        notices = await notificationService.list(uid);
      } catch {
        notices = [];
      }
    } else notices = readJson(GUEST_NOTICES, []);
  }

  function paint() {
    if (!active || !session) return;
    const keys = savedKeys(session.profile);
    const cards = el('div', { class: 'wishlist-grid' });
    for (const key of keys) {
      const [type, id] = key.split(':');
      const item = catalog[type === 'dish' ? 'dishes' : 'restaurants'].find(
        (value) => value.id === id,
      );
      if (!item) continue;
      if (type === 'dish') cards.append(dishCard(item));
      else cards.append(restaurantCard(item, catalog));
    }
    if (!keys.length) cards.append(el('p', { class: 'empty-state' }, t('wishlistEmpty')));
    const noticeList = el('div', { class: 'notice-list' });
    if (!notices.length)
      noticeList.append(el('p', { class: 'empty-state' }, t('wishlistNoticesEmpty')));
    for (const notice of notices) {
      const dish = catalog.dishes.find((item) => item.id === notice.entityId);
      const row = el('article', { class: `notice-row${notice.read ? '' : ' is-unread'}` });
      const link = el(
        'a',
        { href: restaurantUrl(dish?.restaurantId || '', dish?.id) },
        notice.title || noticeTitle(notice, dish),
      );
      row.append(link);
      if (notice.read === false) {
        const read = el(
          'button',
          { type: 'button', class: 'text-link', 'data-read-notice': notice.id || 'guest' },
          t('wishlistMarkRead'),
        );
        row.append(read);
      }
      noticeList.append(row);
    }
    const enable = el(
      'button',
      { type: 'button', class: 'btn btn-outline', 'data-enable-notifications': '' },
      t('wishlistEnableNotifications'),
    );
    const permission = 'Notification' in window ? Notification.permission : 'unsupported';
    enable.disabled = permission === 'unsupported' || permission === 'denied';
    if (readPreference(NOTIFICATION_PREF) === 'true' && permission === 'granted')
      enable.textContent = t('wishlistNotificationsEnabled');
    const savedSection = el('section', { class: 'section' });
    savedSection.append(el('h2', {}, t('wishlistSavedTitle')), cards);
    const noticesSection = el('section', { class: 'section', id: 'notifications' });
    noticesSection.append(el('h2', {}, t('wishlistNotificationsTitle')), enable, noticeList);
    root.replaceChildren(savedSection, noticesSection);
    if (location.hash === '#notifications')
      document.getElementById('notifications')?.scrollIntoView();
  }

  const stop = auth.observe(
    async (value) => {
      session = value;
      const uid = value?.user?.uid || '';
      const keys = savedKeys(value?.profile);
      await scanReturns(keys, uid);
      await loadNotices(uid);
      paint();
    },
    () => {
      session = { user: null, profile: null };
      void loadNotices('').then(paint);
    },
  );
  const profileChanged = (event) => {
    if (event.detail.uid === session?.user?.uid) {
      session = { ...session, profile: event.detail.profile };
      void scanReturns(savedKeys(session.profile), session.user.uid)
        .then(() => loadNotices(session.user.uid))
        .then(paint);
    }
  };
  const click = async (event) => {
    const button = event.target.closest('[data-enable-notifications], [data-read-notice]');
    if (!button) return;
    if (button.hasAttribute('data-enable-notifications')) {
      if (!('Notification' in window)) return;
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        try {
          localStorage.setItem(NOTIFICATION_PREF, 'true');
        } catch {
          /* Разрешение работает и без запоминания выбора. */
        }
      }
      paint();
      return;
    }
    try {
      if (button.dataset.readNotice === 'guest') {
        notices = notices.map((item) => ({ ...item, read: true }));
        writeValue(GUEST_NOTICES, notices);
        document.dispatchEvent(new Event('notifications-updated'));
        paint();
        return;
      }
      await notificationService.markRead(button.dataset.readNotice);
      notices = notices.map((item) =>
        item.id === button.dataset.readNotice ? { ...item, read: true } : item,
      );
      document.dispatchEvent(new Event('notifications-updated'));
      paint();
    } catch {
      button.textContent = t('wishlistReadError');
    }
  };
  document.addEventListener('account-profile', profileChanged);
  document.addEventListener('click', click);
  await loadNotices(session?.user?.uid || '');
  window.addEventListener(
    'pagehide',
    () => {
      active = false;
      stop();
      document.removeEventListener('account-profile', profileChanged);
      document.removeEventListener('click', click);
    },
    { once: true },
  );
}
