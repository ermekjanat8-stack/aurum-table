export function initCursor() {
  const allowed = matchMedia('(pointer: fine) and (prefers-reduced-motion: no-preference)');
  const cursor = document.createElement('div');
  cursor.className = 'custom-cursor';
  cursor.setAttribute('aria-hidden', 'true');
  document.body.append(cursor);
  let x = -100,
    y = -100,
    targetX = -100,
    targetY = -100,
    frame = 0;
  const draw = () => {
    x += (targetX - x) * 0.22;
    y += (targetY - y) * 0.22;
    cursor.style.transform = `translate3d(${x - cursor.offsetWidth / 2}px, ${y - cursor.offsetHeight / 2}px, 0)`;
    if (Math.abs(targetX - x) + Math.abs(targetY - y) > 0.2) frame = requestAnimationFrame(draw);
    else frame = 0;
  };
  document.addEventListener(
    'pointermove',
    (event) => {
      if (!allowed.matches || event.pointerType !== 'mouse') return;
      targetX = event.clientX;
      targetY = event.clientY;
      cursor.classList.add('is-active');
      cursor.classList.toggle(
        'is-hovering',
        Boolean(event.target.closest('a, button, input, summary, select')),
      );
      if (!frame) frame = requestAnimationFrame(draw);
    },
    { passive: true },
  );
  const hide = () => {
    cursor.classList.remove('is-active');
    cancelAnimationFrame(frame);
    frame = 0;
  };
  document.addEventListener('pointerleave', hide);
  window.addEventListener('blur', hide);
  allowed.addEventListener('change', () => {
    if (!allowed.matches) hide();
  });
  window.addEventListener('pagehide', hide);
}
