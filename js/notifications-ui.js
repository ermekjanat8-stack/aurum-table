import { authService } from './auth.js';
import { notificationService } from './notification-service.js';
import { t } from './i18n.js';

const GUEST_NOTICES = 'aurum:notices:v1:guest';
function guestUnread() {
  try {
    return JSON.parse(localStorage.getItem(GUEST_NOTICES) || '[]').filter((item) => !item.read)
      .length;
  } catch {
    return 0;
  }
}

export function initNotifications({ auth = authService, service = notificationService } = {}) {
  let revision = 0,
    session = null,
    active = true;
  const update = async (session) => {
    const current = ++revision;
    let unread = guestUnread();
    if (session?.user && session.profile && !session.profile.blocked) {
      try {
        const notices = await service.list(session.user.uid);
        unread = notices.filter((notice) => notice.read === false).length;
      } catch {
        unread = 0;
      }
    }
    if (!active || current !== revision) return;
    const link = document.querySelector('[data-notification-link]');
    if (!link) return;
    link.setAttribute('aria-label', t('wishlistNotificationsTitle'));
    const badge = link.querySelector('[data-notification-count]');
    if (badge) {
      badge.textContent = unread ? String(unread > 9 ? '9+' : unread) : '';
      badge.hidden = !unread;
    }
  };
  const stop = auth.observe(
    (value) => {
      session = value;
      void update(session);
    },
    () => {
      session = null;
      void update(null);
    },
  );
  const changed = (event) => {
    if (event.detail?.uid === session?.user?.uid)
      session = { ...session, profile: event.detail.profile };
    void update(session);
  };
  document.addEventListener('account-profile', changed);
  document.addEventListener('notifications-updated', changed);
  window.addEventListener(
    'pagehide',
    () => {
      active = false;
      revision++;
      stop();
      document.removeEventListener('account-profile', changed);
      document.removeEventListener('notifications-updated', changed);
    },
    { once: true },
  );
}
