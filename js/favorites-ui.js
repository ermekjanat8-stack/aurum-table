import { accountService } from './account.js';
import { authService, authErrorKey } from './auth.js';
import { showToast } from './toast.js';
import { t } from './i18n.js';

export function initFavorites({ service = accountService, auth = authService } = {}) {
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/css/account.css';
  document.head.append(style);
  let session = null,
    pending = false,
    alive = true,
    revision = 0;
  const refresh = () => {
    for (const button of document.querySelectorAll('[data-favorite-key]')) {
      button.disabled = pending;
      const selected = session?.profile?.favorites?.includes(button.dataset.favoriteKey) === true;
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
    },
    () => {
      session = null;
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
  const clicked = async (event) => {
    const button = event.target.closest('[data-favorite-key]');
    if (!button || button.disabled || pending) return;
    if (!session?.profile || session.profile.blocked) {
      showToast(t('favoriteLogin'));
      location.assign('/login.html?next=account');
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
