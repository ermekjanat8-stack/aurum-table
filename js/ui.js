import { CONFIG } from './config.js';
import { applyTranslations, getLanguage, setLanguage, t } from './i18n.js';
import { initModals } from './modal.js';

export function el(tag, attributes = {}, text) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

function brand() {
  const link = el('a', { class: 'brand', href: '/', 'aria-label': CONFIG.brandName });
  const initials = CONFIG.brandName
    .split(/\s+/)
    .map((word) => word[0])
    .slice(0, 2)
    .join('');
  link.append(
    el('span', { class: 'monogram', 'aria-hidden': 'true' }, initials),
    el('span', {}, CONFIG.brandName),
  );
  return link;
}

function renderChrome() {
  const header = document.querySelector('[data-site-header]');
  if (header) {
    header.className = 'site-header';
    const inner = el('div', { class: 'container header-inner' });
    const nav = el('nav', { class: 'site-nav', id: 'site-nav', 'aria-label': t('mainNavigation') });
    for (const [label, href] of [
      ['navRestaurants', '/restaurants.html'],
      ['navSmartPick', '/smart-pick.html'],
      ['navWishlist', '/wishlist.html'],
      ['navSeason', '/#season'],
      ['navJournal', '/journal.html'],
      ['navPhilosophy', '/#philosophy'],
    ])
      nav.append(el('a', { href, class: 'text-link' }, t(label)));
    nav.append(
      el(
        'button',
        {
          class: 'text-link pwa-install-action',
          type: 'button',
          'data-install-app': '',
          hidden: '',
        },
        t('installApp'),
      ),
    );
    const actions = el('div', { class: 'header-actions' });
    const language = el('select', {
      class: 'language-selector',
      'aria-label': t('languageSelect'),
      title: t('currentLanguage'),
    });
    for (const [code, key] of [
      ['ru', 'languageRu'],
      ['kk', 'languageKk'],
      ['en', 'languageEn'],
    ]) {
      const option = el('option', { value: code }, t(key));
      option.selected = getLanguage() === code;
      language.append(option);
    }
    language.addEventListener('change', () => {
      if (setLanguage(language.value)) location.reload();
    });
    actions.append(
      language,
      el(
        'a',
        { class: 'auth-header-link', href: '/login.html', 'data-auth-link': '' },
        t('authLoginLink'),
      ),
    );
    const notifications = el(
      'a',
      {
        class: 'notification-header-button',
        href: '/wishlist.html#notifications',
        'data-notification-link': '',
      },
      t('wishlistNotificationGlyph'),
    );
    notifications.setAttribute('aria-label', t('wishlistNotificationsTitle'));
    notifications.append(
      el('span', { class: 'notification-count', 'data-notification-count': '', hidden: '' }),
    );
    actions.append(notifications);
    const cart = el('button', {
      class: 'cart-header-button',
      type: 'button',
      'data-cart-open': '',
      'data-open-dialog': 'cart-drawer',
      'aria-label': t('cartOpen'),
    });
    cart.append(
      el('span', { 'aria-hidden': 'true' }, '◇'),
      el('span', { 'data-cart-count': '', 'aria-hidden': 'true' }, '0'),
    );
    actions.append(cart);
    const menu = el(
      'button',
      {
        class: 'btn btn-icon menu-button',
        type: 'button',
        'aria-label': t('toggleMenu'),
        'aria-expanded': 'false',
        'aria-controls': 'site-nav',
      },
      '☰',
    );
    actions.append(menu);
    const closeMenu = () => {
      nav.classList.remove('is-open');
      menu.setAttribute('aria-expanded', 'false');
    };
    menu.addEventListener('click', () => {
      const opened = nav.classList.toggle('is-open');
      menu.setAttribute('aria-expanded', String(opened));
    });
    nav.addEventListener('click', closeMenu);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && nav.classList.contains('is-open')) {
        closeMenu();
        menu.focus();
      }
    });
    header.addEventListener('focusout', (event) => {
      if (!header.contains(event.relatedTarget)) closeMenu();
    });
    inner.append(brand(), nav, actions);
    header.replaceChildren(inner);
  }
  const footer = document.querySelector('[data-site-footer]');
  if (footer) {
    footer.className = 'site-footer';
    const container = el('div', { class: 'container' });
    const top = el('div', { class: 'footer-top' });
    const identity = el('div');
    identity.append(brand(), el('p', {}, t('footerTagline')));
    const links = el('div', { class: 'footer-links' });
    links.append(
      el('a', { class: 'text-link', href: '/#philosophy' }, t('navPhilosophy')),
      el('a', { class: 'text-link', href: '/restaurants.html' }, t('navRestaurants')),
      el('a', { class: 'text-link', href: '/smart-pick.html' }, t('navSmartPick')),
      el('a', { class: 'text-link', href: '/wishlist.html' }, t('navWishlist')),
      el('a', { class: 'text-link', href: '/reserve.html' }, t('reservationLink')),
      el('a', { class: 'text-link', href: '/gift-cards.html' }, t('giftTitle')),
      el('a', { class: 'text-link', href: '/gold-club.html' }, t('membershipTitle')),
      el('a', { class: 'text-link', href: '/design.html' }, t('designCollection')),
      el('a', { class: 'text-link', href: '#main' }, t('backToTop')),
    );
    for (const [label, href] of [
      ['footerPrivacy', '/legal/privacy.html'],
      ['footerTerms', '/legal/terms.html'],
      ['footerCookies', '/legal/cookies.html'],
      ['footerDelivery', '/legal/delivery.html'],
    ])
      links.append(el('a', { class: 'text-link', href }, t(label)));
    top.append(identity, links);
    const bottom = el('div', { class: 'footer-bottom' });
    bottom.append(el('p', {}, t('demoDisclaimer')), el('span', {}, t('footerPlace')));
    container.append(top, bottom);
    footer.replaceChildren(container);
  }
  const toasts = el('div', {
    class: 'toast-region',
    'aria-live': 'polite',
    'aria-relevant': 'additions',
  });
  document.body.append(toasts);
  const drawer = el('dialog', {
    id: 'cart-drawer',
    class: 'cart-drawer',
    'aria-labelledby': 'cart-drawer-title',
  });
  const close = el(
    'button',
    {
      class: 'btn btn-icon dialog-close',
      type: 'button',
      'data-close-dialog': '',
      'aria-label': t('cartClose'),
    },
    '×',
  );
  drawer.append(
    close,
    el('h2', { id: 'cart-drawer-title' }, t('cartTitle')),
    el('div', { 'data-cart-content': '' }),
  );
  document.body.append(drawer);
}

class MichelinStars extends HTMLElement {
  static observedAttributes = ['value'];
  connectedCallback() {
    this.render();
  }
  attributeChangedCallback() {
    if (this.isConnected) this.render();
  }
  render() {
    const count = Math.max(1, Math.min(3, Number.parseInt(this.getAttribute('value'), 10) || 1));
    this.setAttribute('role', 'img');
    this.setAttribute('aria-label', t('starRating', { count }));
    this.replaceChildren(
      ...Array.from({ length: count }, () => el('span', { 'aria-hidden': 'true' }, '★')),
    );
  }
}

function initTabs() {
  for (const list of document.querySelectorAll('[role="tablist"]')) {
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const activate = (tab, focus = false) => {
      for (const candidate of tabs) {
        const selected = candidate === tab;
        candidate.setAttribute('aria-selected', String(selected));
        candidate.tabIndex = selected ? 0 : -1;
        document.getElementById(candidate.getAttribute('aria-controls')).hidden = !selected;
      }
      if (focus) tab.focus();
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(tab));
      tab.addEventListener('keydown', (event) => {
        const offsets = {
          ArrowRight: 1,
          ArrowLeft: -1,
          Home: -index,
          End: tabs.length - 1 - index,
        };
        if (Object.hasOwn(offsets, event.key)) {
          event.preventDefault();
          activate(tabs[(index + offsets[event.key] + tabs.length) % tabs.length], true);
        }
      });
    });
  }
}

function initReveals() {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const targets = document.querySelectorAll('[data-reveal], michelin-stars');
  const revealIndices = new Map();
  for (const target of document.querySelectorAll('[data-reveal]')) {
    const parent = target.parentElement;
    const index = revealIndices.get(parent) || 0;
    target.classList.add(`reveal-delay-${Math.min(index, 5)}`);
    revealIndices.set(parent, index + 1);
  }
  if (!('IntersectionObserver' in window) || motion.matches) {
    targets.forEach((target) => target.classList.add('is-visible'));
    return;
  }
  document.documentElement.classList.add('motion-ready');
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
    },
    { threshold: 0.08 },
  );
  targets.forEach((target) => observer.observe(target));
  motion.addEventListener('change', (event) => {
    if (event.matches) {
      observer.disconnect();
      targets.forEach((target) => target.classList.add('is-visible'));
    }
  });
  window.addEventListener(
    'pagehide',
    () => {
      observer.disconnect();
      targets.forEach((target) => target.classList.add('is-visible'));
    },
    { once: true },
  );
}

export function initUI() {
  applyTranslations();
  if (!customElements.get('michelin-stars')) customElements.define('michelin-stars', MichelinStars);
  renderChrome();
  initModals();
  initTabs();
  initReveals();
}
