export function initTransitions() {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const overlay = document.createElement('div');
  overlay.className = 'page-transition';
  overlay.setAttribute('aria-hidden', 'true');
  document.body.append(overlay);
  let leaving = false;
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (
      !link ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      link.target ||
      link.hasAttribute('download')
    )
      return;
    const url = new URL(link.href, location.href);
    if (
      url.origin !== location.origin ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.pathname === location.pathname ||
      reduced.matches ||
      (CSS.supports('view-transition-name: none') && 'onpagereveal' in window)
    )
      return;
    if (leaving) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    leaving = true;
    overlay.classList.add('is-leaving');
    setTimeout(() => location.assign(url.href), 230);
  });
  window.addEventListener('pageshow', () => {
    leaving = false;
    overlay.classList.remove('is-leaving');
  });
}
