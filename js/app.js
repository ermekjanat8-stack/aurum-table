import { CONFIG } from './config.js';
import { t } from './i18n.js';
import { initUI } from './ui.js';
import { initCursor } from './cursor.js';
import { initTransitions } from './router-transitions.js';
import { initPlatform } from './platform.js';

initUI();
import('./music.js').then(({ initBackgroundMusic }) => initBackgroundMusic());
const titles = {
  home: 'homeTitle',
  design: 'designTitle',
  404: 'notFoundTitle',
  login: 'authLoginTitle',
  register: 'authRegisterTitle',
  reset: 'authResetTitle',
  restaurants: 'restaurantsTitle',
  restaurant: 'restaurantTitle',
  cart: 'cartTitle',
  checkout: 'checkoutTitle',
  tracking: 'trackingTitle',
  account: 'accountTitle',
  admin: 'adminTitle',
  reserve: 'reservationTitle',
  'gold-club': 'membershipTitle',
  'gift-cards': 'giftTitle',
  journal: 'journalTitle',
  article: 'journalTitle',
  chef: 'chefEyebrow',
  wishlist: 'wishlistTitle',
  compare: 'compareTitle',
  'smart-pick': 'smartPickTitle',
  'legal-privacy': 'legalPrivacyTitle',
  'legal-terms': 'legalTermsTitle',
  'legal-cookies': 'legalCookiesTitle',
  'legal-delivery': 'legalDeliveryTitle',
};
document.title = `${CONFIG.brandName} — ${t(titles[document.body.dataset.page] || 'homeTitle')}`;
initPlatform();
initCursor();
initTransitions();
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});

const progress = document.createElement('div');
progress.className = 'scroll-progress';
progress.setAttribute('aria-hidden', 'true');
document.body.append(progress);
let scrollFrame = 0;
const updateProgress = () => {
  const total = document.documentElement.scrollHeight - innerHeight;
  progress.style.transform = `scaleX(${total > 0 ? Math.min(1, scrollY / total) : 0})`;
  scrollFrame = 0;
};
window.addEventListener(
  'scroll',
  () => {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateProgress);
  },
  { passive: true },
);
window.addEventListener('resize', updateProgress, { passive: true });
updateProgress();

let seen;
try {
  seen = sessionStorage.getItem('aurum:preloader') === 'seen';
  sessionStorage.setItem('aurum:preloader', 'seen');
} catch {
  seen = true;
}
if (!seen && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const loader = document.createElement('div');
  loader.className = 'preloader';
  loader.setAttribute('aria-hidden', 'true');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  const rect = document.createElementNS(ns, 'rect');
  for (const [key, value] of Object.entries({
    x: '12',
    y: '12',
    width: '76',
    height: '76',
    pathLength: '1',
  }))
    rect.setAttribute(key, value);
  const monogram = document.createElementNS(ns, 'text');
  monogram.setAttribute('x', '50');
  monogram.setAttribute('y', '60');
  monogram.textContent = CONFIG.brandName
    .split(/\s+/)
    .map((word) => word[0])
    .slice(0, 2)
    .join('');
  svg.append(rect, monogram);
  loader.append(svg);
  document.body.append(loader);
  setTimeout(() => loader.remove(), 1400);
}

if (document.body.dataset.page === 'design')
  import('./design.js').then(({ initDesign }) => initDesign());
if (['journal', 'article', 'chef'].includes(document.body.dataset.page))
  import('./editorial-page.js').then(({ initEditorialPage }) => initEditorialPage());
if (document.body.dataset.page === 'home')
  import('./editorial-page.js').then(({ initHomeJournal }) => initHomeJournal());
if (['login', 'register', 'reset'].includes(document.body.dataset.page))
  import('./auth-page.js').then(({ initAuthPage }) => initAuthPage());
if (['home', 'restaurants', 'restaurant'].includes(document.body.dataset.page))
  import('./catalog-page.js').then(({ initCatalogPage }) => initCatalogPage());
// WebGL-фон выключен в общем старте: тяжёлый shader compile в WebView
// задерживал каталог и обработку кликов. Остаётся лёгкий CSS ambient.
const orderStyles = document.createElement('link');
orderStyles.rel = 'stylesheet';
orderStyles.href = '/css/orders.css';
document.head.append(orderStyles);
const clientToolStyles = document.createElement('link');
clientToolStyles.rel = 'stylesheet';
clientToolStyles.href = '/css/client-tools.css';
document.head.append(clientToolStyles);
import('./cart-ui.js').then(({ initCartUI }) => initCartUI());
if (document.body.dataset.page === 'checkout')
  import('./checkout-page.js').then(({ initCheckout }) => initCheckout());
if (document.body.dataset.page === 'tracking')
  import('./tracking-page.js').then(({ initTracking }) => initTracking());
if (document.body.dataset.page === 'account')
  import('./account-page.js').then(({ initAccountPage }) => initAccountPage());
if (document.body.dataset.page === 'admin')
  import('./admin/page.js').then(({ initAdminPage }) => initAdminPage());
if (document.body.dataset.page === 'reserve')
  import('./reservation-page.js').then(({ initReservationPage }) => initReservationPage());
if (document.body.dataset.page === 'gift-cards')
  import('./premium-page.js').then(({ initGiftCardsPage }) => initGiftCardsPage());
if (document.body.dataset.page === 'gold-club')
  import('./premium-page.js').then(({ initGoldClubPage }) => initGoldClubPage());
if (
  ['home', 'restaurants', 'restaurant', 'cart', 'wishlist', 'smart-pick'].includes(
    document.body.dataset.page,
  )
)
  import('./favorites-ui.js').then(({ initFavorites }) => initFavorites());
if (
  ['home', 'restaurants', 'restaurant', 'smart-pick', 'wishlist'].includes(
    document.body.dataset.page,
  )
)
  import('./compare.js').then(({ initCompare }) => initCompare());
if (document.body.dataset.page === 'wishlist')
  import('./wishlist.js').then(({ initWishlistPage }) => initWishlistPage());
if (document.body.dataset.page === 'smart-pick')
  import('./smart-pick.js').then(({ initSmartPick }) => initSmartPick());
if (document.body.dataset.page === 'compare')
  import('./compare.js').then(({ initComparePage }) => initComparePage());
import('./notifications-ui.js').then(({ initNotifications }) => initNotifications());
