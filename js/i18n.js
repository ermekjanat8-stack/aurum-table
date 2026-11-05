import { CONFIG } from './config.js';
import ru from './i18n/ru.js';

export function t(key, values = {}) {
  if (!Object.hasOwn(ru, key)) throw new Error(`Missing translation: ${key}`);
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    ru[key],
  );
}

export function applyTranslations(root = document) {
  document.documentElement.lang = CONFIG.defaultLanguage;
  for (const element of root.querySelectorAll('[data-i18n]'))
    element.textContent = t(element.dataset.i18n);
  for (const element of root.querySelectorAll('[data-i18n-label]'))
    element.setAttribute('aria-label', t(element.dataset.i18nLabel));
  for (const element of root.querySelectorAll('[data-i18n-alt]'))
    element.setAttribute('alt', t(element.dataset.i18nAlt));
  for (const element of root.querySelectorAll('[data-brand]'))
    element.textContent = CONFIG.brandName;
}
