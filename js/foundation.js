import { CONFIG } from './config.js';
import messages from './i18n/ru.js';

document.documentElement.lang = CONFIG.defaultLanguage;
const pageTitle = document.body.dataset.page === '404' ? 'notFoundTitle' : 'foundationTitle';
document.title = `${CONFIG.brandName} — ${messages[pageTitle]}`;

for (const element of document.querySelectorAll('[data-brand]')) {
  element.textContent = CONFIG.brandName;
}

for (const element of document.querySelectorAll('[data-i18n]')) {
  const key = element.dataset.i18n;
  if (!Object.hasOwn(messages, key)) {
    throw new Error(`Missing translation: ${key}`);
  }
  element.textContent = messages[key];
}
