import { CONFIG } from './config.js';
import { t } from './i18n.js';
import { showToast } from './toast.js';
import { el } from './ui.js';

const validMusicPath = (value) =>
  typeof value === 'string' && /^\/assets\/music\/[a-zA-Z0-9_-]+\.(mp3|ogg|wav)$/.test(value);

export function initBackgroundMusic() {
  const path = CONFIG.media.musicUrl;
  const actions = document.querySelector('.header-actions');
  if (!validMusicPath(path) || !actions) return;
  const audio = new Audio(path);
  audio.loop = true;
  audio.preload = 'none';
  audio.volume = 0;
  const button = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-icon music-toggle',
      'aria-pressed': 'false',
      'aria-label': t('musicEnable'),
    },
    '♫',
  );
  try {
    if (localStorage.getItem('aurum:music') === 'true') button.dataset.remembered = 'true';
  } catch {
    /* Настройка доступна и без хранилища браузера. */
  }
  let enabled = false,
    frame = 0,
    last = performance.now();
  const setVolume = (target) => {
    cancelAnimationFrame(frame);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      audio.volume = target;
      if (!target) audio.pause();
      return;
    }
    last = performance.now();
    const start = audio.volume;
    const tick = (now) => {
      const progress = Math.min(1, (now - last) / 500);
      audio.volume = start + (target - start) * progress;
      if (progress < 1) frame = requestAnimationFrame(tick);
      else if (!target) audio.pause();
    };
    frame = requestAnimationFrame(tick);
  };
  const setEnabled = async (value) => {
    enabled = value;
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', t(enabled ? 'musicDisable' : 'musicEnable'));
    try {
      localStorage.setItem('aurum:music', String(enabled));
    } catch {
      /* Работа плеера не зависит от localStorage. */
    }
    if (!enabled) {
      setVolume(0);
      return;
    }
    try {
      await audio.play();
      setVolume(0.18);
    } catch {
      enabled = false;
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', t('musicEnable'));
      showToast(t('musicUnavailable'), { tone: 'error' });
    }
  };
  button.addEventListener('click', () => void setEnabled(!enabled));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      audio.volume = 0;
      audio.pause();
    } else if (enabled) {
      void audio
        .play()
        .then(() => setVolume(0.18))
        .catch(() => setEnabled(false));
    }
  });
  actions.prepend(button);
  window.addEventListener(
    'pagehide',
    () => {
      cancelAnimationFrame(frame);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    },
    { once: true },
  );
}
