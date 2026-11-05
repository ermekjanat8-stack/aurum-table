import { el } from './ui.js';
import { t } from './i18n.js';
import { closeModal } from './modal.js';
import { showToast } from './toast.js';

export function initDesign() {
  const drawer = document.getElementById('collection-drawer');
  const selection = new Set();
  const renderSelection = () => {
    const list = drawer.querySelector('[data-selection-list]');
    list.replaceChildren();
    drawer.querySelector('[data-selection-empty]').hidden = selection.size > 0;
    drawer.querySelector('[data-clear-selection]').hidden = selection.size === 0;
    for (const key of selection) {
      const row = el('div', { class: 'selection-item' });
      const remove = el(
        'button',
        {
          class: 'btn btn-icon',
          type: 'button',
          'aria-label': t('removeSelection', { name: t(key) }),
        },
        '−',
      );
      remove.addEventListener('click', () => {
        selection.delete(key);
        renderSelection();
      });
      row.append(el('span', {}, t(key)), remove);
      list.append(row);
    }
    for (const button of document.querySelectorAll('[data-add-selection]')) {
      const selected = selection.has(button.dataset.addSelection);
      button.textContent = t(selected ? 'selectedButton' : 'selectButton');
      button.setAttribute('aria-pressed', String(selected));
    }
  };
  for (const button of document.querySelectorAll('[data-add-selection]'))
    button.addEventListener('click', () => {
      const key = button.dataset.addSelection;
      if (selection.has(key)) selection.delete(key);
      else selection.add(key);
      renderSelection();
      showToast(t(selection.has(key) ? 'selectionAdded' : 'selectionRemoved'));
    });
  renderSelection();
  const confirmation = document.getElementById('confirm-dialog');
  document.querySelector('[data-clear-selection]').addEventListener('click', () => {
    closeModal(drawer);
    document.querySelector('[data-open-dialog="confirm-dialog"]').click();
  });
  document.querySelector('[data-confirm-clear]').addEventListener('click', () => {
    selection.clear();
    renderSelection();
    closeModal(confirmation);
    showToast(t('selectionCleared'));
  });
  document
    .querySelector('[data-demo-toast]')
    .addEventListener('click', () => showToast(t('demoToastMessage')));
  document
    .querySelector('[data-demo-error]')
    .addEventListener('click', () => showToast(t('demoErrorMessage'), { tone: 'error' }));

  const form = document.getElementById('demo-form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = form.elements.namedItem('guestName');
    const valid = input.value.trim().length >= 2;
    input.setAttribute('aria-invalid', String(!valid));
    document.getElementById('name-error').textContent = valid ? '' : t('nameValidation');
    if (!valid) {
      input.focus();
      return;
    }
    document.querySelector('[data-form-result]').textContent = t('formSuccess', {
      name: input.value.trim(),
    });
    showToast(t('formLocalNotice'));
  });
  form.elements.namedItem('guestName').addEventListener('input', (event) => {
    event.target.removeAttribute('aria-invalid');
    document.getElementById('name-error').textContent = '';
  });
  const date = document.getElementById('demo-date');
  const now = new Date();
  date.min = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  date.addEventListener('change', () => {
    document.querySelector('[data-date-result]').textContent = date.value
      ? t('dateSelected', {
          date: new Intl.DateTimeFormat('ru-KZ', { day: 'numeric', month: 'long' }).format(
            new Date(`${date.value}T12:00:00`),
          ),
        })
      : '';
  });
  document.getElementById('demo-switch').addEventListener('change', (event) => {
    document.querySelector('[data-switch-result]').textContent = t(
      event.target.checked ? 'switchOn' : 'switchOff',
    );
  });

  let page = 0;
  const labels = ['sampleOne', 'sampleTwo', 'sampleThree', 'sampleFour', 'sampleFive', 'sampleSix'];
  const previous = document.querySelector('[data-page-prev]');
  const next = document.querySelector('[data-page-next]');
  const renderPage = () => {
    const list = document.querySelector('[data-demo-list]');
    list.replaceChildren();
    for (const key of labels.slice(page * 2, page * 2 + 2))
      list.append(el('div', { class: 'mini-row' }, t(key)));
    previous.disabled = page === 0;
    next.disabled = page === 2;
    document.querySelector('[data-page-status]').textContent = t('pageCount', {
      current: page + 1,
      total: 3,
    });
  };
  previous.addEventListener('click', () => {
    page -= 1;
    renderPage();
  });
  next.addEventListener('click', () => {
    page += 1;
    renderPage();
  });
  renderPage();

  const slides = [...document.querySelectorAll('[data-slide]')];
  let slide = 0;
  const slidePrev = document.querySelector('[data-slide-prev]');
  const slideNext = document.querySelector('[data-slide-next]');
  const renderSlides = () => {
    slides.forEach((item, index) => {
      item.hidden = index !== slide;
    });
    slidePrev.disabled = slide === 0;
    slideNext.disabled = slide === slides.length - 1;
    document.querySelector('[data-slide-status]').textContent = t('pageCount', {
      current: slide + 1,
      total: slides.length,
    });
  };
  slidePrev.addEventListener('click', () => {
    slide -= 1;
    renderSlides();
  });
  slideNext.addEventListener('click', () => {
    slide += 1;
    renderSlides();
  });
  document.querySelector('[data-slider]').addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' && slide < slides.length - 1) {
      event.preventDefault();
      slide += 1;
      renderSlides();
    }
    if (event.key === 'ArrowLeft' && slide > 0) {
      event.preventDefault();
      slide -= 1;
      renderSlides();
    }
  });
  renderSlides();

  const reload = document.querySelector('[data-load-preview]');
  reload.addEventListener('click', () => {
    reload.disabled = true;
    const loader = document.querySelector('[data-loading-preview]');
    loader.hidden = false;
    loader.setAttribute('aria-busy', 'true');
    document.querySelector('[data-loaded-preview]').hidden = true;
    setTimeout(() => {
      loader.hidden = true;
      loader.setAttribute('aria-busy', 'false');
      document.querySelector('[data-loaded-preview]').hidden = false;
      reload.disabled = false;
    }, 1100);
  });
  let step = 0;
  document.querySelector('[data-progress-next]').addEventListener('click', () => {
    step = (step + 1) % 4;
    document.querySelector('[data-demo-progress]').value = (step + 1) * 25;
    document
      .querySelectorAll('[data-step]')
      .forEach((item, index) => item.classList.toggle('is-active', index <= step));
    document.querySelector('[data-progress-result]').textContent = t(`progressStep${step}`);
  });
}
