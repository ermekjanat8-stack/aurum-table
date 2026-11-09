import { CONFIG } from './config.js';

export function localMediaUrl(value, extensions = ['svg', 'webp', 'jpg', 'jpeg', 'png', 'avif']) {
  if (typeof value !== 'string') return null;
  if (
    new RegExp(`^/assets/(?:img|video)/[a-zA-Z0-9_/-]+\\.(?:${extensions.join('|')})$`).test(value)
  )
    return value;
  if (!/^[a-zA-Z0-9_-]{1,50}$/.test(CONFIG.cloudinary.cloudName)) return null;
  try {
    const url = new URL(value),
      extension = url.pathname.split('.').at(-1);
    if (
      url.protocol === 'https:' &&
      url.hostname === 'res.cloudinary.com' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname.startsWith(`/${CONFIG.cloudinary.cloudName}/image/upload/`) &&
      ['webp', 'jpg', 'jpeg', 'png', 'avif'].includes(extension) &&
      extensions.includes(extension)
    )
      return url.href;
  } catch {
    /* Недопустимый URL заменяется локальной иллюстрацией. */
  }
  return null;
}

export function attachVideoCover(container, source, { hero = false } = {}) {
  const url = localMediaUrl(source, ['webm', 'mp4']);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width: 900px)');
  const connection = navigator.connection;
  const allowed = () =>
    desktop.matches &&
    !reduced.matches &&
    !connection?.saveData &&
    (!connection?.effectiveType || connection.effectiveType === '4g');
  if (!url || !allowed() || !('IntersectionObserver' in window)) return () => {};
  const video = document.createElement('video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'none';
  video.setAttribute('aria-hidden', 'true');
  video.tabIndex = -1;
  container.append(video);
  let visible = false,
    hovered = false,
    failed = false,
    focused = document.hasFocus();
  const stop = () => {
    video.pause();
    video.classList.remove('is-playing');
  };
  const update = () => {
    if (!allowed() || !visible || (!hero && !hovered) || document.hidden || !focused || failed) {
      stop();
      return;
    }
    if (!video.getAttribute('src')) video.src = url;
    video.play().catch(stop);
  };
  const enter = () => {
    hovered = true;
    update();
  };
  const leave = () => {
    hovered = false;
    update();
  };
  const focusIn = () => {
    hovered = true;
    update();
  };
  const focusOut = (event) => {
    if (!container.contains(event.relatedTarget)) leave();
  };
  const blur = () => {
    focused = false;
    stop();
  };
  const focus = () => {
    focused = true;
    update();
  };
  const playing = () => video.classList.add('is-playing');
  const error = () => {
    failed = true;
    stop();
    video.removeAttribute('src');
    video.load();
  };
  video.addEventListener('playing', playing);
  video.addEventListener('error', error);
  const observer = new window.IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting;
      update();
    },
    { threshold: 0.1 },
  );
  observer.observe(container);
  for (const [type, listener] of [
    ['pointerenter', enter],
    ['pointerleave', leave],
    ['focusin', focusIn],
    ['focusout', focusOut],
  ])
    container.addEventListener(type, listener);
  document.addEventListener('visibilitychange', update);
  window.addEventListener('blur', blur);
  window.addEventListener('focus', focus);
  reduced.addEventListener('change', update);
  desktop.addEventListener('change', update);
  connection?.addEventListener('change', update);
  const dispose = () => {
    observer.disconnect();
    stop();
    video.removeAttribute('src');
    video.load();
    video.remove();
    for (const [type, listener] of [
      ['pointerenter', enter],
      ['pointerleave', leave],
      ['focusin', focusIn],
      ['focusout', focusOut],
    ])
      container.removeEventListener(type, listener);
    document.removeEventListener('visibilitychange', update);
    window.removeEventListener('blur', blur);
    window.removeEventListener('focus', focus);
    reduced.removeEventListener('change', update);
    desktop.removeEventListener('change', update);
    connection?.removeEventListener('change', update);
    window.removeEventListener('pagehide', dispose);
  };
  window.addEventListener('pagehide', dispose, { once: true });
  return dispose;
}
