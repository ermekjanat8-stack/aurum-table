import { accountService } from './account.js';
import { authService, authErrorKey } from './auth.js';
import { showToast } from './toast.js';
import { t } from './i18n.js';
import { normalizeFavoriteKeys, toggleFavoriteKey } from './client-tools-model.js';

const GUEST_KEY = 'aurum:wishlist:v1:guest';
function guestFavorites() {
  try {
    return normalizeFavoriteKeys(JSON.parse(localStorage.getItem(GUEST_KEY) || '[]'));
  } catch {
    return [];
  }
}
function saveGuestFavorites(values) {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(normalizeFavoriteKeys(values)));
    return true;
  } catch {
    return false;
  }
}

export function initFavorites({ service = accountService, auth = authService } = {}) {
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/css/account.css';
  document.head.append(style);
  let session = null,
    pending = false,
    alive = true,
    revision = 0,
    migratingUid = '';
  const selectedKeys = () =>
    normalizeFavoriteKeys([...(session?.profile?.favorites || []), ...guestFavorites()]);
  const refresh = () => {
    for (const button of document.querySelectorAll('[data-favorite-key]')) {
      button.disabled = pending;
      const selected = selectedKeys().includes(button.dataset.favoriteKey);
      button.setAttribute('aria-pressed', String(selected));
      const label = t(selected ? 'favoriteRemove' : 'favoriteAdd');
      if (button.textContent !== label) button.textContent = label;
    }
  };
  const stop = auth.observe(
    (value) => {
      session = value;
      revision++;
      refresh();
      if (value?.user && value.profile && migratingUid !== value.user.uid) {
        migratingUid = value.user.uid;
        void migrateGuestFavorites(value);
      }
    },
    () => {
      session = null;
      migratingUid = '';
      revision++;
      refresh();
    },
  );
  const profileChanged = (event) => {
    if (event.detail.uid === session?.user?.uid) {
      session = { ...session, profile: event.detail.profile };
      refresh();
    }
  };
  document.addEventListener('account-profile', profileChanged);
  async function migrateGuestFavorites(value) {
    const uid = value.user.uid,
      version = revision,
      local = guestFavorites();
    if (!local.length || value.profile.blocked) return;
    let profile = value.profile,
      migrated = [];
    for (const key of local) {
      if (profile.favorites.includes(key)) {
        migrated.push(key);
        continue;
      }
      if (profile.favorites.length >= 20) break;
      try {
        profile = await service.toggleFavorite(key);
        migrated.push(key);
      } catch {
        break;
      }
    }
    if (!alive || version !== revision || session?.user?.uid !== uid) return;
    if (migrated.length) {
      saveGuestFavorites(local.filter((key) => !migrated.includes(key)));
      session = { ...session, profile };
      refresh();
      document.dispatchEvent(
        new window.CustomEvent('account-profile', { detail: { uid, profile } }),
      );
    }
  }
  const clicked = async (event) => {
    const button = event.target.closest('[data-favorite-key]');
    if (!button || button.disabled || pending) return;
    if (!session?.profile || session.profile.blocked) {
      const key = button.dataset.favoriteKey;
      try {
        const updated = toggleFavoriteKey(guestFavorites(), key);
        if (!saveGuestFavorites(updated)) throw new Error('storage');
        refresh();
        showToast(t(updated.includes(key) ? 'favoriteAdded' : 'favoriteRemoved'));
      } catch (error) {
        showToast(t(error.message === 'favorite-limit' ? 'favoriteLimit' : 'favoriteStorage'));
      }
      return;
    }
    const current = revision,
      uid = session.user.uid;
    pending = true;
    refresh();
    try {
      const profile = await service.toggleFavorite(button.dataset.favoriteKey);
      if (!alive || current !== revision) return;
      session = { ...session, profile };
      saveGuestFavorites(guestFavorites().filter((key) => key !== button.dataset.favoriteKey));
      refresh();
      document.dispatchEvent(
        new window.CustomEvent('account-profile', { detail: { uid, profile } }),
      );
      showToast(
        t(
          profile.favorites.includes(button.dataset.favoriteKey)
            ? 'favoriteAdded'
            : 'favoriteRemoved',
        ),
      );
    } catch (error) {
      if (alive && current === revision)
        showToast(
          t(
            error.code === 'account/favorite-limit'
              ? 'favoriteLimit'
              : error.code?.startsWith('auth/')
                ? authErrorKey(error)
                : 'accountError',
          ),
        );
    } finally {
      pending = false;
      if (alive) refresh();
    }
  };
  document.addEventListener('click', clicked);
  const observer = new MutationObserver(refresh);
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener(
    'pagehide',
    () => {
      alive = false;
      revision++;
      stop();
      observer.disconnect();
      session = null;
      pending = false;
      refresh();
      document.removeEventListener('click', clicked);
      document.removeEventListener('account-profile', profileChanged);
    },
    { once: true },
  );
}
