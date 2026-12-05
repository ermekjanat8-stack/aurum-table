import { CONFIG } from './config.js';
import { currentLocale, getLanguage, t } from './i18n.js';
import { el } from './ui.js';

const noIndexPages = new Set([
  '404',
  'account',
  'admin',
  'cart',
  'checkout',
  'compare',
  'design',
  'login',
  'register',
  'reset',
  'tracking',
  'wishlist',
  'gift-cards',
  'gold-club',
  'reserve',
]);

function meta(name, content, property = false) {
  const selector = property ? `meta[property="${name}"]` : `meta[name="${name}"]`;
  let node = document.head.querySelector(selector);
  if (!node) {
    node = document.createElement('meta');
    node.setAttribute(property ? 'property' : 'name', name);
    document.head.append(node);
  }
  node.content = content;
}

function installMetadata() {
  const page = document.body.dataset.page || 'home';
  const titleMap = {
    'legal-privacy': 'legalPrivacyTitle',
    'legal-terms': 'legalTermsTitle',
    'legal-cookies': 'legalCookiesTitle',
    'legal-delivery': 'legalDeliveryTitle',
  };
  const titleKey = titleMap[page];
  const existingDescription = document.head.querySelector('meta[name="description"]')?.content;
  const description =
    existingDescription ||
    (titleKey ? `${t(titleKey)} — ${t('legalDemoNotice')}` : t('demoDisclaimer'));
  const title = document.title;
  meta('description', description);
  meta('og:title', title, true);
  meta('og:description', description, true);
  meta('og:type', page === 'article' ? 'article' : 'website', true);
  meta('og:locale', currentLocale().replace('-', '_'), true);
  meta('theme-color', '#070707');
  meta('apple-mobile-web-app-capable', 'yes');
  meta('apple-mobile-web-app-title', CONFIG.brandName);
  meta('apple-mobile-web-app-status-bar-style', 'black-translucent');
  if (noIndexPages.has(page)) meta('robots', 'noindex,nofollow');
  else meta('robots', 'index,follow');

  let canonical = document.head.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.append(canonical);
  }
  canonical.href = new URL(
    location.pathname === '/index.html' ? '/' : location.pathname,
    location.origin,
  ).href;
  meta('og:url', canonical.href, true);
  meta('twitter:card', 'summary_large_image');
  let manifest = document.head.querySelector('link[rel="manifest"]');
  if (!manifest) {
    manifest = document.createElement('link');
    manifest.rel = 'manifest';
    manifest.href = '/manifest.json';
    document.head.append(manifest);
  }
  const schema = document.createElement('script');
  schema.type = 'application/ld+json';
  schema.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: CONFIG.brandName,
    url: new URL('/', location.origin).href,
    inLanguage: getLanguage(),
    description,
  });
  document.head.append(schema);
}

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    navigator.standalone === true
  );
}

function isAppleMobile() {
  return (
    /iPhone|iPad|iPod/u.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function showAppleInstallHelp() {
  const dialog = el('dialog', {
    class: 'pwa-install-dialog',
    'aria-labelledby': 'pwa-install-title',
  });
  const close = el('button', { type: 'button', class: 'btn btn-primary' }, t('installClose'));
  dialog.append(
    el('h2', { id: 'pwa-install-title' }, t('installTitle')),
    el('p', {}, t('installAppleSteps')),
    close,
  );
  document.body.append(dialog);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
  close.focus();
}

function installAction() {
  const action = document.querySelector('[data-install-app]');
  if (!action || isStandalone()) return;
  if (isAppleMobile()) {
    action.hidden = false;
    action.addEventListener('click', showAppleInstallHelp);
    return;
  }
  let promptEvent = null;
  action.addEventListener('click', async () => {
    if (!promptEvent) return;
    const event = promptEvent;
    promptEvent = null;
    action.disabled = true;
    try {
      await event.prompt();
      await event.userChoice;
    } finally {
      action.disabled = false;
      action.hidden = true;
    }
  });
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    promptEvent = event;
    action.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = null;
    action.hidden = true;
  });
}

function cookieNotice() {
  try {
    if (localStorage.getItem('aurum:storage-notice:v1')) return;
  } catch {
    return;
  }
  const notice = el('aside', {
    class: 'cookie-notice',
    role: 'region',
    'aria-labelledby': 'cookie-notice-title',
  });
  const close = el('button', { type: 'button', class: 'btn btn-primary' }, t('cookieAccept'));
  notice.append(
    el('h2', { id: 'cookie-notice-title' }, t('cookieTitle')),
    el('p', {}, t('cookieBody')),
  );
  const actions = el('div', { class: 'cluster' });
  actions.append(
    el('a', { class: 'text-link', href: '/legal/cookies.html' }, t('cookieDetails')),
    close,
  );
  notice.append(actions);
  document.body.append(notice);
  close.addEventListener('click', () => {
    try {
      localStorage.setItem('aurum:storage-notice:v1', 'shown');
    } catch {
      /* Уведомление можно закрыть и без доступного хранилища. */
    }
    notice.remove();
  });
}

export function initPlatform() {
  if (!document.head.querySelector('link[href="/css/legal.css"]')) {
    const styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = '/css/legal.css';
    document.head.append(styles);
  }
  installMetadata();
  cookieNotice();
  installAction();
  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1')
  )
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
}
