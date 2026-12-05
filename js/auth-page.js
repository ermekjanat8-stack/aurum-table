import { authService, authErrorKey } from './auth.js';
import { t } from './i18n.js';
import { el } from './ui.js';
import {
  isEmail,
  normalizeEmail,
  passwordStrength,
  isStrongPassword,
  validateRegistration,
} from './validators.js';
import { resolveFirebaseConfig } from './firebase-config.js';

export function initAuthPage(service = authService) {
  const message = document.querySelector('[data-auth-message]');
  const sessionPanel = document.getElementById('auth-session');
  sessionPanel?.setAttribute('tabindex', '-1');
  let state = { user: null, profile: null },
    pending = false;
  const notice = (key, error = false) => {
    message.textContent = t(key);
    message.classList.toggle('is-error', error);
  };
  function errors(form, fields) {
    for (const input of form.querySelectorAll('input')) input.removeAttribute('aria-invalid');
    for (const item of form.querySelectorAll('.field-error')) item.textContent = '';
    for (const [name, key] of Object.entries(fields)) {
      form.elements.namedItem(name)?.setAttribute('aria-invalid', 'true');
      const target = document.getElementById(`${form.id}-${name}-error`);
      if (target) target.textContent = t(key);
    }
    if (Object.keys(fields).length) form.elements.namedItem(Object.keys(fields)[0])?.focus();
  }
  const values = (form) => ({
    ...Object.fromEntries(new FormData(form)),
    consent: form.elements.namedItem('consent')?.checked === true,
  });
  async function run(action) {
    if (pending) return;
    pending = true;
    const buttons = [...document.querySelectorAll('[data-auth-content] button')];
    const previous = buttons.map((button) => button.disabled);
    buttons.forEach((button) => {
      button.disabled = true;
    });
    document.querySelector('[data-auth-content]').setAttribute('aria-busy', 'true');
    message.textContent = '';
    try {
      const result = await action();
      if (result && 'user' in result) state = result;
    } catch (error) {
      notice(authErrorKey(error), true);
    } finally {
      pending = false;
      buttons.forEach((button, index) => {
        button.disabled = previous[index];
      });
      document.querySelector('[data-auth-content]').setAttribute('aria-busy', 'false');
      renderSession();
      if (state.user && sessionPanel && !sessionPanel.hidden) sessionPanel.focus();
    }
  }
  function addSessionButton(parent, label, action, className = 'btn btn-outline') {
    const button = el('button', { class: className, type: 'button' }, t(label));
    button.addEventListener('click', () => run(action));
    parent.append(button);
  }
  function renderSession() {
    const authenticated = Boolean(state.user);
    document.querySelectorAll('[data-auth-link]').forEach((link) => {
      link.textContent = t(authenticated ? 'authProfileLink' : 'authLoginLink');
    });
    if (!sessionPanel || pending || document.body.dataset.page === 'reset') return;
    sessionPanel.hidden = !authenticated;
    document.querySelectorAll('[data-guest-only]').forEach((element) => {
      element.hidden = authenticated;
    });
    if (!authenticated) return;
    sessionPanel.replaceChildren();
    sessionPanel.append(el('span', { class: 'eyebrow' }, t('authSessionEyebrow')));
    if (state.profile) {
      if (
        ['admin', 'manager', 'operator', 'courier'].includes(state.profile.role) &&
        !state.profile.blocked
      )
        sessionPanel.append(
          el('a', { href: '/admin/index.html', class: 'btn btn-primary' }, t('adminTitle')),
        );
      sessionPanel.append(
        el('a', { href: '/account.html', class: 'btn btn-outline' }, t('accountOpen')),
      );
      if (new URL(location.href).searchParams.get('next') === 'checkout' && !state.profile.closedAt)
        sessionPanel.append(
          el('a', { href: '/checkout.html', class: 'btn btn-primary' }, t('cartCheckout')),
        );
      sessionPanel.append(
        el('h2', {}, t('authWelcome', { name: state.profile.name })),
        el('p', { class: 'muted' }, state.user.email || ''),
      );
      sessionPanel.append(
        el(
          'span',
          { class: state.user.emailVerified ? 'badge badge-green' : 'badge' },
          t(state.user.emailVerified ? 'authVerified' : 'authNotVerified'),
        ),
      );
      if (!state.user.emailVerified) {
        sessionPanel.append(el('p', { class: 'field-help' }, t('authVerifyHelp')));
        addSessionButton(sessionPanel, 'authSendVerification', async () => {
          await service.requestVerification();
          notice('authVerificationSent');
        });
        addSessionButton(sessionPanel, 'authRefreshVerification', async () => {
          const result = await service.refreshSession();
          notice(result.user?.emailVerified ? 'authVerified' : 'authNotVerified');
          return result;
        });
      }
    } else {
      sessionPanel.append(
        el('h2', {}, t('authCompleteTitle')),
        el('p', { class: 'muted' }, t('authCompleteBody')),
      );
      const form = el('form', { id: 'complete-profile-form', class: 'stack', novalidate: '' });
      for (const [name, label, type] of [
        ['name', 'authName', 'text'],
        ['phone', 'authPhone', 'tel'],
      ]) {
        const wrapper = el('div', { class: 'field' });
        const id = `complete-profile-${name}`;
        const input = el('input', {
          type,
          name,
          id,
          placeholder: ' ',
          required: '',
          maxlength: name === 'name' ? '80' : '30',
          autocomplete: name === 'name' ? 'name' : 'tel',
          'aria-describedby': `${form.id}-${name}-error`,
        });
        if (name === 'name') input.value = state.user.displayName || '';
        wrapper.append(
          input,
          el('label', { for: id }, t(label)),
          el('span', { class: 'field-error', id: `${form.id}-${name}-error` }),
        );
        form.append(wrapper);
      }
      const label = el('label', { class: 'check' });
      label.append(
        el('input', {
          name: 'consent',
          type: 'checkbox',
          'aria-describedby': `${form.id}-consent-error`,
        }),
        el('span', {}, t('authConsent')),
      );
      form.append(
        label,
        el('span', { class: 'field-error', id: `${form.id}-consent-error` }),
        el('button', { type: 'submit', class: 'btn btn-primary' }, t('authCompleteButton')),
      );
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const input = values(form);
        const validation = validateRegistration(input, { withPassword: false });
        errors(form, validation.errors);
        if (validation.valid) run(() => service.completeProfile(input));
      });
      sessionPanel.append(form);
    }
    addSessionButton(
      sessionPanel,
      'authLogout',
      async () => {
        await service.logout();
        location.replace('/login.html');
      },
      'btn btn-ghost',
    );
  }

  for (const button of document.querySelectorAll('[data-password-toggle]'))
    button.addEventListener('click', () => {
      const input = document.getElementById(button.dataset.passwordToggle);
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      button.textContent = t(visible ? 'authHidePassword' : 'authShowPassword');
      button.setAttribute('aria-pressed', String(visible));
    });
  const register = document.getElementById('register-form');
  if (register) {
    register.elements.namedItem('password').addEventListener('input', (event) => {
      const score = passwordStrength(event.target.value);
      document.getElementById('password-strength').value = score;
      document.querySelector('[data-password-strength]').textContent = t(
        `authPasswordScore${score}`,
      );
    });
    register.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = values(register);
      const validation = validateRegistration(input);
      errors(register, validation.errors);
      if (validation.valid)
        run(async () => {
          const result = await service.register(input);
          register.reset();
          notice(result.verificationSent ? 'authVerificationSent' : 'authVerificationRetry');
          return result;
        });
    });
  }
  const login = document.getElementById('login-form');
  login?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = values(login);
    const fields = {};
    if (!isEmail(normalizeEmail(input.email))) fields.email = 'validationEmail';
    if (!input.password) fields.password = 'authPasswordRequired';
    errors(login, fields);
    if (!Object.keys(fields).length)
      run(async () => {
        const result = await service.login(input.email, input.password);
        login.reset();
        return result;
      });
  });
  document
    .querySelectorAll('[data-google-login]')
    .forEach((button) =>
      button.addEventListener('click', () => run(() => service.loginWithGoogle())),
    );
  document
    .querySelectorAll('[data-apple-login]')
    .forEach((button) =>
      button.addEventListener('click', () => run(() => service.loginWithApple())),
    );
  const reset = document.getElementById('reset-form');
  reset?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = values(reset);
    const fields = isEmail(normalizeEmail(input.email)) ? {} : { email: 'validationEmail' };
    errors(reset, fields);
    if (!Object.keys(fields).length)
      run(async () => {
        await service.resetPassword(input.email);
        notice('authResetSent');
        reset.reset();
      });
  });
  try {
    document.querySelector('[data-auth-environment]').textContent = t(
      resolveFirebaseConfig(location.hostname).emulated ? 'authLocalMode' : 'authCloudMode',
    );
  } catch (error) {
    notice(authErrorKey(error), true);
  }
  const unsubscribe = service.observe(
    (current) => {
      state = current;
      renderSession();
    },
    (error) => {
      state = { user: null, profile: null };
      notice(authErrorKey(error), true);
      renderSession();
    },
  );
  window.addEventListener('pagehide', unsubscribe, { once: true });

  const query = new URLSearchParams(location.search);
  const code = query.get('oobCode');
  if (code && code.length <= 2048 && query.get('mode') === 'verifyEmail')
    run(async () => {
      await service.applyVerification(code);
      history.replaceState(null, '', location.pathname);
      notice('authVerified');
      return service.refreshSession();
    });
  if (reset && code && code.length <= 2048 && query.get('mode') === 'resetPassword')
    run(async () => {
      await service.checkResetCode(code);
      reset.hidden = true;
      const confirm = document.getElementById('confirm-reset-form');
      confirm.hidden = false;
      history.replaceState(null, '', location.pathname);
      confirm.addEventListener('submit', (event) => {
        event.preventDefault();
        const input = values(confirm);
        const fields = {};
        if (!isStrongPassword(input.password)) fields.password = 'validationPassword';
        if (input.password !== input.confirmPassword)
          fields.confirmPassword = 'validationPasswordMatch';
        errors(confirm, fields);
        if (!Object.keys(fields).length)
          run(async () => {
            await service.confirmReset(code, input.password);
            confirm.reset();
            confirm.hidden = true;
            notice('authResetComplete');
          });
      });
    });
}
