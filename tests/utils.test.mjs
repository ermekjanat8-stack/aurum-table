import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';
import { sanitizeWith, escapeHtml } from '../js/sanitize.js';
import {
  normalizePhone,
  normalizeName,
  normalizeEmail,
  validateRegistration,
  isStrongPassword,
} from '../js/validators.js';
import { createAttemptLimiter } from '../js/rate-limit.js';
import { resolveFirebaseConfig } from '../js/firebase-config.js';

test('Нормализация телефона, имени и почты не принимает произвольные строки', () => {
  assert.equal(normalizePhone('8 (701) 234-56-78'), '+77012345678');
  assert.equal(normalizePhone('+7 701 234 56 78'), '+77012345678');
  for (const value of ['+1 202 555 0100', 'phone7012345678', null, '+7701'])
    assert.equal(normalizePhone(value), '');
  assert.equal(normalizeName('  Ерлан   Абенов  '), 'Ерлан Абенов');
  assert.equal(normalizeEmail(' TEST@Example.Test '), 'test@example.test');
});

test('Регистрация требует имя, телефон, email, длинный пароль, совпадение и согласие', () => {
  const input = {
    name: 'Ерлан',
    phone: '+77012345678',
    email: 'test@example.test',
    password: 'long passphrase 123',
    confirmPassword: 'long passphrase 123',
    consent: true,
  };
  assert.equal(validateRegistration(input).valid, true);
  for (const patch of [
    { name: 'Я' },
    { phone: '123' },
    { email: '<bad>' },
    { password: 'short' },
    { confirmPassword: 'different' },
    { consent: false },
  ])
    assert.equal(validateRegistration({ ...input, ...patch }).valid, false);
  assert.equal(isStrongPassword('x'.repeat(129)), false);
  assert.equal(isStrongPassword('long\npassword123'), false);
});

test('Лимит попыток действует и без localStorage и освобождается после окна', () => {
  let clock = 100000;
  const limiter = createAttemptLimiter({ now: () => clock });
  limiter('login', { maximum: 2 });
  limiter('login', { maximum: 2 });
  assert.throws(() => limiter('login', { maximum: 2 }), { code: 'app/rate-limit' });
  limiter('reset', { maximum: 2 });
  clock += 60001;
  assert.doesNotThrow(() => limiter('login', { maximum: 2 }));
});

test('DOMPurify удаляет XSS, опасные ссылки, атрибуты, SVG и изображения', () => {
  const window = new JSDOM('').window;
  try {
    const fragment = sanitizeWith(
      createDOMPurify(window),
      '<p onclick="bad()">Текст <strong>акцент</strong></p><script>bad()</script><img src=x onerror=bad()><svg onload=bad()></svg><a href="javascript:bad()">опасно</a><a href="https://example.test/" style="color:red">ссылка</a><a href="//evil.test/">протокол</a>',
    );
    assert.equal(fragment.querySelectorAll('script,img,svg,[onclick],[onerror],[style]').length, 0);
    assert.equal(fragment.querySelector('strong').textContent, 'акцент');
    const links = fragment.querySelectorAll('a');
    assert.equal(links[0].hasAttribute('href'), false);
    assert.equal(links[1].getAttribute('rel'), 'noopener noreferrer');
    assert.equal(links[1].getAttribute('target'), '_blank');
    assert.equal(links[2].hasAttribute('href'), false);
    assert.equal(escapeHtml('<img a="x">&'), '&lt;img a=&quot;x&quot;&gt;&amp;');
  } finally {
    window.close();
  }
});

test('Локальный конфиг всегда demo; неизвестный внешний домен не получает вымышленный production config', () => {
  assert.equal(resolveFirebaseConfig('localhost').options.projectId, 'demo-aurum-table');
  assert.equal(resolveFirebaseConfig('127.0.0.1').emulated, true);
  assert.throws(() => resolveFirebaseConfig('example.test'), { code: 'app/not-configured' });
});
