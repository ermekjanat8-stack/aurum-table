import assert from 'node:assert/strict';
import test from 'node:test';
import ru from '../js/i18n/ru.js';
import kk from '../js/i18n/kk.js';
import en from '../js/i18n/en.js';

const values = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
  },
});
globalThis.document = { documentElement: { lang: 'ru' } };

const { currentLocale, getLanguage, setLanguage, t } = await import('../js/i18n.js');

test('Переключатель хранит только поддерживаемые языки и выставляет locale', () => {
  assert.equal(getLanguage(), 'ru');
  assert.equal(setLanguage('kk'), true);
  assert.equal(getLanguage(), 'kk');
  assert.equal(currentLocale(), 'kk-KZ');
  assert.equal(globalThis.document.documentElement.lang, 'kk');
  assert.equal(setLanguage('xx'), false);
  assert.equal(getLanguage(), 'kk');
  setLanguage('ru');
});

test('Казахский и английский переводят общие элементы, отсутствующие ключи используют русский', () => {
  setLanguage('kk');
  assert.notEqual(t('navRestaurants'), ru.navRestaurants);
  assert.equal(t('authErrorUnexpected'), ru.authErrorUnexpected);
  setLanguage('en');
  assert.notEqual(t('navRestaurants'), ru.navRestaurants);
  assert.equal(t('authErrorUnexpected'), ru.authErrorUnexpected);
  assert.equal(typeof kk.navRestaurants, 'string');
  assert.equal(typeof en.navRestaurants, 'string');
  setLanguage('ru');
});
