import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { CONFIG } from '../js/config.js';

async function mount(page, service) {
  const source = await readFile(new URL(`../${page}.html`, import.meta.url), 'utf8');
  const dom = new JSDOM(source, {
    url: `http://127.0.0.1:${CONFIG.emulators.hostingPort}/${page}.html`,
  });
  const properties = new Map();
  for (const key of [
    'window',
    'document',
    'HTMLElement',
    'HTMLDialogElement',
    'FormData',
    'location',
    'history',
    'localStorage',
  ]) {
    properties.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value: dom.window[key],
      configurable: true,
      writable: true,
    });
  }
  const { initAuthPage } = await import('../js/auth-page.js');
  const { applyTranslations } = await import('../js/i18n.js');
  applyTranslations();
  initAuthPage({
    observe: (next) => {
      next({ user: null, profile: null });
      return () => {};
    },
    ...service,
  });
  return {
    window: dom.window,
    document: dom.window.document,
    cleanup: () => {
      dom.window.dispatchEvent(new dom.window.Event('pagehide'));
      dom.window.close();
      for (const [key, descriptor] of properties) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
function submit(context, form) {
  form.dispatchEvent(new context.window.Event('submit', { bubbles: true, cancelable: true }));
}
function fill(form, fields) {
  for (const [key, value] of Object.entries(fields)) {
    const input = form.elements.namedItem(key);
    if (typeof value === 'boolean') input.checked = value;
    else input.value = value;
  }
}

test('Форма не вызывает регистрацию без согласия; блокирует повторную отправку и безопасно выводит имя', async () => {
  let calls = 0,
    finish;
  const result = new Promise((resolve) => {
    finish = resolve;
  });
  const context = await mount('register', {
    register: () => {
      calls += 1;
      return result;
    },
  });
  try {
    const form = context.document.getElementById('register-form');
    fill(form, {
      name: 'Гость',
      phone: '+77012345678',
      email: 'guest@example.test',
      password: 'Long demo passphrase 123!',
      confirmPassword: 'Long demo passphrase 123!',
      consent: false,
    });
    submit(context, form);
    assert.equal(calls, 0);
    assert.ok(
      context.document.getElementById('register-form-consent-error').textContent.length > 0,
    );
    fill(form, { consent: true });
    submit(context, form);
    submit(context, form);
    assert.equal(calls, 1);
    assert.equal(form.querySelector('button[type="submit"]').disabled, true);
    assert.equal(
      context.document.querySelector('[data-auth-content]').getAttribute('aria-busy'),
      'true',
    );
    finish({
      user: { email: 'guest@example.test', emailVerified: true },
      profile: { name: '<img src=x onerror=bad()>' },
      verificationSent: true,
    });
    await flush();
    assert.equal(context.document.getElementById('auth-session').hidden, false);
    assert.equal(context.document.activeElement.id, 'auth-session');
    assert.match(context.document.querySelector('#auth-session h2').textContent, /<img src=x/);
    assert.equal(context.document.querySelectorAll('#auth-session img').length, 0);
    assert.equal(context.document.querySelector('[data-guest-only]').hidden, true);
  } finally {
    context.cleanup();
  }
});

test('Показ пароля меняет только видимость и доступное состояние кнопки', async () => {
  const context = await mount('login', {});
  try {
    const input = context.document.getElementById('login-form-password');
    const button = context.document.querySelector('[data-password-toggle]');
    button.click();
    assert.equal(input.type, 'text');
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    button.click();
    assert.equal(input.type, 'password');
    assert.equal(button.getAttribute('aria-pressed'), 'false');
  } finally {
    context.cleanup();
  }
});

test('После Google-входа профиль запрашивает телефон и согласие до сохранения', async () => {
  let completed = 0;
  const user = { email: 'google@example.test', displayName: 'Гость Google', emailVerified: true };
  const context = await mount('register', {
    loginWithGoogle: async () => ({ user, profile: null }),
    completeProfile: async (input) => {
      completed += 1;
      return { user, profile: input };
    },
  });
  try {
    context.document.querySelector('[data-google-login]').click();
    await flush();
    const form = context.document.getElementById('complete-profile-form');
    assert.ok(form);
    fill(form, { phone: '+77012345678', consent: false });
    submit(context, form);
    assert.equal(completed, 0);
    fill(form, { consent: true });
    submit(context, form);
    await flush();
    assert.equal(completed, 1);
    assert.equal(context.document.getElementById('complete-profile-form'), null);
  } finally {
    context.cleanup();
  }
});

test('Восстановление пароля остаётся доступным при уже открытой сессии', async () => {
  let requests = 0;
  const context = await mount('reset-password', {
    observe: (next) => {
      next({
        user: { email: 'user@example.test', emailVerified: true },
        profile: { name: 'Гость' },
      });
      return () => {};
    },
    resetPassword: async () => {
      requests += 1;
    },
  });
  try {
    assert.equal(context.document.querySelector('[data-guest-only]').hidden, false);
    const form = context.document.getElementById('reset-form');
    fill(form, { email: 'invalid' });
    submit(context, form);
    assert.equal(requests, 0);
    fill(form, { email: 'user@example.test' });
    submit(context, form);
    await flush();
    assert.equal(requests, 1);
    assert.match(
      context.document.querySelector('[data-auth-message]').textContent,
      /Если этот адрес зарегистрирован/,
    );
  } finally {
    context.cleanup();
  }
});
