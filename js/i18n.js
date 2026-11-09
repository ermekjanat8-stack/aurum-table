import { CONFIG } from './config.js';
import ru from './i18n/ru.js';
import kk from './i18n/kk.js';
import en from './i18n/en.js';

const dictionaries = { ru, kk, en };
const locales = { ru: 'ru-KZ', kk: 'kk-KZ', en: 'en-KZ' };

export function getLanguage() {
  try {
    const value = localStorage.getItem('aurum:language');
    return Object.hasOwn(dictionaries, value) ? value : CONFIG.defaultLanguage;
  } catch {
    return CONFIG.defaultLanguage;
  }
}

export function setLanguage(value) {
  if (!Object.hasOwn(dictionaries, value)) return false;
  try {
    localStorage.setItem('aurum:language', value);
  } catch {
    return false;
  }
  document.documentElement.lang = value;
  return true;
}

export const currentLocale = () => locales[getLanguage()] || CONFIG.locale;

export function t(key, values = {}) {
  if (!Object.hasOwn(ru, key)) throw new Error(`Missing translation: ${key}`);
  const message = dictionaries[getLanguage()][key] || ru[key];
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    message,
  );
}

export function applyTranslations(root = document) {
  document.documentElement.lang = getLanguage();
  for (const element of root.querySelectorAll('[data-i18n]'))
    element.textContent = t(element.dataset.i18n);
  for (const element of root.querySelectorAll('[data-i18n-label]'))
    element.setAttribute('aria-label', t(element.dataset.i18nLabel));
  for (const element of root.querySelectorAll('[data-i18n-alt]'))
    element.setAttribute('alt', t(element.dataset.i18nAlt));
  for (const element of root.querySelectorAll('[data-brand]'))
    element.textContent = CONFIG.brandName;
}
