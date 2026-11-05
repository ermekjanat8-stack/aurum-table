import { t } from './i18n.js';

export function showToast(message, { tone = 'success', duration = 5000 } = {}) {
  const region = document.querySelector('.toast-region');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = tone === 'error' ? 'toast toast-error' : 'toast';
  const text = document.createElement('p');
  text.textContent = message;
  if (tone === 'error') toast.setAttribute('role', 'alert');
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = '×';
  dismiss.setAttribute('aria-label', t('closeNotification'));
  toast.append(text, dismiss);
  while (region.children.length >= 3) region.firstElementChild.remove();
  region.append(toast);
  const timeout = setTimeout(() => toast.remove(), duration);
  dismiss.addEventListener('click', () => {
    clearTimeout(timeout);
    toast.remove();
  });
}
