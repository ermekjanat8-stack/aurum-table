const openers = new WeakMap();

export function openModal(id, opener = document.activeElement) {
  const dialog = typeof id === 'string' ? document.getElementById(id) : id;
  if (!(dialog instanceof HTMLDialogElement) || dialog.open) return;
  openers.set(dialog, opener);
  dialog.showModal();
  document.documentElement.classList.add('dialog-open');
}

export function closeModal(dialog, result = '') {
  if (dialog?.open) dialog.close(result);
}

export function initModals() {
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (event) => {
      if (event.target.closest('[data-close-dialog]')) closeModal(dialog);
      if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          closeModal(dialog);
      }
    });
    dialog.addEventListener('close', () => {
      const anotherDialog = document.querySelector('dialog[open]');
      if (!anotherDialog) document.documentElement.classList.remove('dialog-open');
      const opener = openers.get(dialog);
      if (!anotherDialog && opener?.isConnected) opener.focus({ preventScroll: true });
    });
  }
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-open-dialog]');
    if (trigger) openModal(trigger.dataset.openDialog, trigger);
  });
}
