import { authService } from '../auth.js';
import { adminService } from './service.js';
import { catalogService } from './catalog.js';
import { EDITOR_FIELDS, newRecord, validateImageUrl } from './catalog-model.js';
import { orderSummary } from '../cart-ui.js';
import { uploadAdminImage } from './cloudinary.js';
import { seedDemo } from './demo.js';
import { el } from '../ui.js';
import { currentLocale, t } from '../i18n.js';
import { money } from '../catalog-view.js';
import { CONFIG } from '../config.js';
import { premiumService } from '../premium.js';

const ROLE_KEYS = {
  admin: 'adminRoleAdmin',
  operator: 'adminRoleOperator',
  manager: 'adminRoleManager',
  courier: 'adminRoleCourier',
  customer: 'adminRoleCustomer',
};
const STATUS_KEYS = {
  new: 'statusNew',
  preparing: 'statusPreparing',
  ready: 'statusReady',
  on_way: 'statusOnWay',
  delivered: 'statusDelivered',
  cancelled: 'statusCancelled',
};
const SECTION_KEYS = {
  dashboard: 'adminDashboard',
  orders: 'adminOrders',
  restaurants: 'adminRestaurants',
  dishes: 'adminDishes',
  categories: 'adminCategories',
  chefs: 'adminChefs',
  articles: 'adminArticles',
  users: 'adminUsers',
  promos: 'adminPromos',
  couriers: 'adminCouriers',
  reviews: 'adminReviews',
  settings: 'adminSettings',
  audit: 'adminAudit',
  seed: 'adminSeed',
  reservations: 'premiumAdminReservations',
  membershipRequests: 'premiumAdminMemberships',
  operations: 'adminOperations',
};
const SECTIONS = {
  admin: Object.keys(SECTION_KEYS),
  operator: ['orders', 'reservations'],
  manager: ['orders', 'dishes', 'categories', 'reservations'],
  courier: ['orders'],
};
const statusText = (value) => (STATUS_KEYS[value] ? t(STATUS_KEYS[value]) : String(value || '—'));
const roleText = (value) => (ROLE_KEYS[value] ? t(ROLE_KEYS[value]) : String(value || '—'));
const dateText = (value) => {
  const millis =
    value?.toMillis?.() ??
    (value instanceof Date ? value.getTime() : typeof value === 'number' ? value : null);
  return millis === null
    ? '—'
    : new Intl.DateTimeFormat(currentLocale(), {
        timeZone: CONFIG.timeZone,
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(millis);
};
export function adminErrorText(error) {
  const code = error?.code || '';
  return t(
    {
      'permission-denied': 'adminPermission',
      'admin/conflict': 'adminConflict',
      'admin/stale': 'adminConflict',
      'admin/forbidden': 'adminPermission',
      'admin/unpaid': 'adminUnpaid',
      'admin/coordinate-rate': 'adminCoordinatesRate',
      'admin/cloudinary-config': 'adminUploadUnavailable',
      'admin/upload-type': 'adminUploadError',
      'admin/upload-size': 'adminUploadError',
      'admin/upload-failed': 'adminUploadError',
      'admin/demo-only': 'adminSeedUnavailable',
      'admin/not-found': 'adminNotFound',
      'admin/state': 'adminConflict',
      'admin/price-changed': 'adminPriceChanged',
      'admin/stock': 'adminStock',
      'admin/stock-exceeded': 'adminStock',
      'admin/rate-limit': 'adminCoordinatesRate',
      'admin/validation': 'adminValidation',
      'admin/invalid': 'adminValidation',
    }[code] || (code.includes('validation') ? 'adminValidation' : 'adminSaveError'),
  );
}
export function csvText(rows, columns) {
  const cell = (value) => {
    let text =
      value === null || value === undefined
        ? ''
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
    if (/^[\s]*[=+\-@\t\r]/u.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return (
    '\uFEFF' +
    [
      columns.map((column) => cell(column.label)).join(','),
      ...rows.map((row) => columns.map((column) => cell(row[column.key])).join(',')),
    ].join('\r\n')
  );
}
const readPath = (value, path) => path.split('.').reduce((record, key) => record?.[key], value);
function setPath(value, path, input) {
  const keys = path.split('.');
  const last = keys.pop();
  let record = value;
  for (const key of keys) {
    record[key] ||= {};
    record = record[key];
  }
  record[last] = input;
}
function copy(value) {
  if (value?.toMillis) return value;
  if (Array.isArray(value)) return value.map(copy);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
  return value;
}
function field(name, label, { type = 'text', value = '', ...attributes } = {}) {
  const wrapper = el('div', { class: 'order-field' }),
    id = `admin-${name.replaceAll('.', '-')}`;
  const input =
    type === 'textarea'
      ? el('textarea', { name, id, rows: '4', ...attributes })
      : el('input', { name, id, type, ...attributes });
  input.value = value;
  wrapper.append(el('label', { for: id }, t(label)), input);
  return wrapper;
}
function select(name, label, choices, value = '') {
  const wrapper = el('div', { class: 'order-field' }),
    input = el('select', { name, id: `admin-${name}` });
  for (const [key, text] of choices) input.append(el('option', { value: key }, text));
  input.value = value;
  wrapper.append(el('label', { for: input.id }, t(label)), input);
  return wrapper;
}
function button(key, handler, style = 'btn btn-outline') {
  const result = el('button', { type: 'button', class: style }, t(key));
  result.addEventListener('click', handler);
  return result;
}
function checkbox(name, key, checked = false) {
  const wrapper = el('label', { class: 'check' }),
    input = el('input', { type: 'checkbox', name });
  input.checked = checked;
  wrapper.append(input, el('span', {}, t(key)));
  return wrapper;
}

export function initAdminPage({
  auth = authService,
  service = adminService,
  catalog = catalogService,
  upload = uploadAdminImage,
  demo = seedDemo,
} = {}) {
  const root = document.querySelector('[data-admin-root]');
  let session = null,
    activeSection = '',
    revision = 0,
    alive = true,
    stopOrders = () => {},
    currentRows = [],
    currentColumns = [];
  let detailRequest = 0,
    audioContext = null;
  const current = (version) => alive && version === revision;
  function clear() {
    stopOrders();
    stopOrders = () => {};
    revision++;
    currentRows = [];
    currentColumns = [];
    root.replaceChildren();
    if (audioContext) {
      void audioContext.close().catch(() => {});
      audioContext = null;
    }
    for (const dialog of document.querySelectorAll('[data-admin-dialog]')) dialog.remove();
    if (!document.querySelector('dialog[open]'))
      document.documentElement.classList.remove('dialog-open');
  }
  function feedback(target, error = false) {
    const node = el('p', { class: 'admin-notice', role: error ? 'alert' : 'status' });
    target.append(node);
    return node;
  }
  async function run(control, message, operation, done) {
    if (control.disabled) return;
    const version = revision;
    const fields = [
      ...(control.closest('form')?.querySelectorAll('input,select,textarea,button') || []),
    ].map((input) => [input, input.disabled]);
    for (const [input] of fields) input.disabled = true;
    control.disabled = true;
    message.textContent = t('adminSaving');
    message.setAttribute('role', 'status');
    try {
      const result = await operation();
      if (current(version)) {
        message.textContent = t('adminSaved');
        done?.(result);
      }
    } catch (error) {
      if (current(version)) {
        message.setAttribute('role', 'alert');
        message.textContent = adminErrorText(error);
      }
    } finally {
      for (const [input, disabled] of fields) input.disabled = disabled;
      control.disabled = false;
    }
  }
  function confirm(message, operation) {
    if (root.querySelector('[data-admin-dialog]')) return;
    const opener = document.activeElement,
      dialog = el('dialog', {
        class: 'admin-confirm',
        'data-admin-dialog': '',
        'aria-labelledby': 'admin-confirm-title',
      });
    const heading = el('h2', { id: 'admin-confirm-title' }, t('adminConfirmTitle')),
      actions = el('div', { class: 'admin-actions' });
    const close = () => {
      dialog.close();
      dialog.remove();
      if (!document.querySelector('dialog[open]'))
        document.documentElement.classList.remove('dialog-open');
      if (opener?.isConnected) opener.focus();
    };
    const cancel = button('adminCancel', close);
    actions.append(
      cancel,
      button(
        'adminConfirm',
        () => {
          close();
          operation();
        },
        'btn btn-primary',
      ),
    );
    dialog.append(heading, el('p', {}, message), actions);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    root.append(dialog);
    dialog.showModal();
    document.documentElement.classList.add('dialog-open');
    cancel.focus();
  }
  function download() {
    if (!currentRows.length) return;
    const url = URL.createObjectURL(
      new Blob([csvText(currentRows, currentColumns)], { type: 'text/csv;charset=utf-8' }),
    );
    const link = el('a', {
      href: url,
      download: `${activeSection}-${new Date().toISOString().slice(0, 10)}.csv`,
    });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  function listTools(target, columns) {
    currentColumns = columns.map(([key, label]) => ({ key, label: t(label) }));
    const toolbar = el('div', { class: 'admin-toolbar' }),
      search = field('search', 'adminSearch', { type: 'search', maxlength: '100' }),
      sort = select('sort', 'adminSort', [
        ['id', t('adminRecordId')],
        ['name', t('adminName')],
        ['total', t('adminOrderTotal')],
      ]);
    const list = el('div', { class: 'admin-list' }),
      exportButton = button('adminExport', download);
    toolbar.append(search, sort, exportButton);
    target.append(toolbar, el('p', { class: 'field-help' }, t('adminSearchHelp')), list);
    let rows = [],
      renderRow = () => {};
    const paint = () => {
      const query = search.querySelector('input').value.trim().toLocaleLowerCase('ru');
      const key = sort.querySelector('select').value;
      let selected = rows.filter((row) =>
        [row.id, row.name, row.email, row.phone, row.status].some((value) =>
          String(value || '')
            .toLocaleLowerCase('ru')
            .includes(query),
        ),
      );
      selected = selected.toSorted((first, second) =>
        typeof first[key] === 'number' && typeof second[key] === 'number'
          ? second[key] - first[key]
          : String(first[key] || '').localeCompare(String(second[key] || ''), 'ru'),
      );
      currentRows = selected;
      list.replaceChildren();
      for (const row of selected) list.append(renderRow(row));
      if (!selected.length) list.append(el('p', {}, t('adminEmpty')));
      exportButton.disabled = !selected.length;
    };
    search.querySelector('input').addEventListener('input', paint);
    sort.querySelector('select').addEventListener('change', paint);
    return {
      list,
      update(values, renderer) {
        rows = values;
        renderRow = renderer;
        paint();
      },
    };
  }
  async function shell(value) {
    if (!alive) return;
    const identity = `${value.user?.uid || ''}:${value.profile?.role || ''}:${value.profile?.restaurantId || ''}:${!!value.profile?.blocked}`;
    if (identity === session?.identity) return;
    clear();
    session = { ...value, identity };
    if (!value.user) {
      root.append(
        el('h2', {}, t('adminLogin')),
        el('a', { href: '/login.html', class: 'btn btn-primary' }, t('authLoginLink')),
      );
      return;
    }
    if (
      !value.profile ||
      value.profile.blocked ||
      value.profile.closedAt ||
      !SECTIONS[value.profile.role]
    ) {
      const access = el('section', { class: 'panel admin-access-card' });
      access.append(el('h2', {}, t(!value.profile ? 'adminProfileIncomplete' : 'adminDenied')));
      if (value.profile && !value.profile.blocked && !value.profile.closedAt) {
        access.append(
          el('p', { class: 'admin-meta' }, t('adminRole', { role: roleText(value.profile.role) })),
          el('p', { class: 'notice' }, t('adminFirstRoleHelp')),
        );
      } else if (value.profile?.blocked || value.profile?.closedAt) {
        access.append(el('p', { class: 'notice' }, t('adminDenied')));
      }
      const actions = el('div', { class: 'admin-actions' });
      if (!value.profile) {
        actions.append(
          el('a', { href: '/login.html', class: 'btn btn-primary' }, t('authLoginLink')),
        );
      } else {
        actions.append(
          el('a', { href: '/account.html', class: 'btn btn-outline' }, t('accountOpen')),
        );
      }
      actions.append(
        button('adminSwitchAccount', async () => {
          try {
            await auth.logout();
            location.assign('/login.html');
          } catch (error) {
            access.append(el('p', { class: 'admin-notice', role: 'alert' }, adminErrorText(error)));
          }
        }),
      );
      access.append(actions);
      root.append(access);
      return;
    }
    const sections = SECTIONS[value.profile.role],
      query = new URL(location.href).searchParams.get('section');
    if (typeof service.runMaintenance === 'function') {
      const key = `aurum-maintenance:${value.user.uid}`;
      try {
        if (!sessionStorage.getItem(key)) {
          await service.runMaintenance();
          sessionStorage.setItem(key, new Date().toISOString());
        }
      } catch {
        // Следующее открытие панели повторит обслуживание, если эмулятор или сеть недоступны.
      }
    }
    activeSection = sections.includes(query) ? query : sections[0];
    show(activeSection);
  }
  function show(key) {
    if (!alive) return;
    stopOrders();
    stopOrders = () => {};
    revision++;
    currentRows = [];
    activeSection = key;
    const layout = el('div', { class: 'admin-layout' }),
      sidebar = el('nav', { class: 'admin-sidebar', 'aria-label': t('adminNavigation') }),
      content = el('section', { class: 'admin-content', 'aria-labelledby': 'admin-section-title' });
    for (const name of SECTIONS[session.profile.role]) {
      const link = el(
        'a',
        { href: `?${new URLSearchParams({ section: name })}` },
        t(SECTION_KEYS[name]),
      );
      if (name === key) link.setAttribute('aria-current', 'page');
      link.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        history.replaceState(null, '', link.href);
        show(name);
      });
      sidebar.append(link);
    }
    const logout = button('adminLogout', async () => {
      try {
        await auth.logout();
      } catch (error) {
        message.textContent = adminErrorText(error);
      }
    });
    sidebar.append(logout);
    content.append(
      el('p', { class: 'admin-meta' }, t('adminRole', { role: roleText(session.profile.role) })),
      el('h2', { id: 'admin-section-title' }, t(SECTION_KEYS[key])),
    );
    layout.append(sidebar, content);
    root.replaceChildren(layout);
    const message = feedback(content);
    if (key === 'dashboard') void dashboard(content, message);
    else if (key === 'operations') operations(content, message);
    else if (key === 'orders') orders(content, message);
    else if (key === 'reservations' || key === 'membershipRequests')
      void premiumRecords(content, message, key);
    else if (['users', 'couriers', 'audit', 'reviews'].includes(key))
      records(content, message, key);
    else if (key === 'settings') void settings(content, message);
    else if (key === 'seed') seed(content, message);
    else catalogPage(content, message, key);
  }
  async function premiumRecords(target, message, key) {
    const version = revision;
    const list = el('div', { class: 'admin-record-list' });
    const more = button('adminMore', () => void load(true));
    const refresh = button('adminRefresh', () => void load());
    target.append(refresh, list, more);
    let cursor = null;
    async function load(append = false) {
      if (!append) {
        cursor = null;
        list.replaceChildren();
      }
      more.disabled = true;
      try {
        const page = await premiumService.listStaffRecords({
          collection: key,
          cursor: append ? cursor : null,
          pageSize: 20,
        });
        if (!current(version)) return;
        cursor = page.cursor;
        for (const record of page.items) {
          const row = el('article', { class: 'admin-row' });
          if (key === 'reservations') {
            const date = dateText(record.startsAt);
            row.append(
              el('h3', {}, `${record.restaurantId} · ${date}`),
              el(
                'p',
                {},
                t('premiumReservationDetails', {
                  restaurant: record.restaurantId,
                  date,
                  guests: record.guests,
                  name: record.name,
                  phone: record.phone,
                }),
              ),
              el('p', {}, record.note || ''),
              el('p', { class: 'admin-meta' }, t(`premiumStatus_${record.status}`)),
            );
            const actions = el('div', { class: 'admin-actions' });
            const action = (label, status) => {
              const control = button(
                label,
                () =>
                  void run(
                    control,
                    message,
                    () =>
                      premiumService.setReservationStatus({
                        id: record.id,
                        status,
                      }),
                    () => void load(),
                  ),
              );
              actions.append(control);
            };
            if (record.status === 'pending') action('premiumConfirm', 'confirmed');
            if (['pending', 'confirmed'].includes(record.status))
              action('premiumCancel', 'cancelled');
            if (record.status === 'confirmed') {
              action('premiumComplete', 'completed');
              action('premiumNoShow', 'no_show');
            }
            row.append(actions);
          } else {
            row.append(
              el('h3', {}, `${record.tier} · ${record.period}`),
              el('p', {}, record.id),
              el('p', { class: 'admin-meta' }, t(`premiumStatus_${record.status}`)),
            );
            if (record.status === 'pending') {
              const actions = el('div', { class: 'admin-actions' });
              for (const [label, approved] of [
                ['premiumApprove', true],
                ['premiumDecline', false],
              ]) {
                const control = button(
                  label,
                  () =>
                    void run(
                      control,
                      message,
                      () =>
                        premiumService.resolveMembership({
                          uid: record.id,
                          approved,
                        }),
                      () => void load(),
                    ),
                );
                actions.append(control);
              }
              row.append(actions);
            }
          }
          list.append(row);
        }
        more.hidden = !page.hasMore;
        if (!page.items.length && !append) list.append(el('p', {}, t('adminNoRecords')));
        message.textContent = '';
      } catch (error) {
        if (current(version)) message.textContent = adminErrorText(error);
      } finally {
        more.disabled = false;
      }
    }
    void load();
  }
  async function dashboard(target, message) {
    const version = revision,
      toolbar = el('form', { class: 'admin-toolbar' }),
      period = select(
        'days',
        'adminDays',
        [
          ['7', t('adminSevenDays')],
          ['30', t('adminThirtyDays')],
        ],
        '7',
      ),
      refresh = el('button', { class: 'btn btn-outline', type: 'submit' }, t('adminRefresh')),
      body = el('div');
    toolbar.append(period, refresh);
    target.append(toolbar, el('p', { class: 'field-help' }, t('adminDashboardHelp')), body);
    async function load() {
      refresh.disabled = true;
      message.textContent = t('adminLoading');
      try {
        const result = await service.dashboard({
          days: Number(period.querySelector('select').value),
        });
        if (!current(version)) return;
        const totals = result.totals || {},
          metrics = el('dl', { class: 'admin-metrics' });
        for (const [key, label, amount] of [
          ['confirmed', 'adminConfirmed', totals.confirmed || 0],
          ['delivered', 'adminDelivered', totals.delivered || 0],
          ['cancelled', 'adminCancelled', totals.cancelled || 0],
          ['revenue', 'adminRevenue', money(totals.revenue || 0)],
          [
            'average',
            'adminAverage',
            money(totals.delivered ? Math.round(totals.revenue / totals.delivered) : 0),
          ],
          ['bonusPoints', 'adminAwarded', totals.bonusPoints || 0],
        ]) {
          const cell = el('div', { class: 'admin-metric', 'data-metric': key });
          cell.append(el('dt', {}, t(label)), el('dd', {}, amount));
          metrics.append(cell);
        }
        const chart = el('figure', { class: 'admin-chart', 'aria-label': t('adminRevenueChart') });
        chart.append(el('figcaption', {}, t('adminRevenueChart')));
        const max = Math.max(1, ...result.items.map((item) => item.revenue || 0));
        for (const item of result.items) {
          const row = el('div', { class: 'admin-chart-row' }),
            track = el('div', { class: 'admin-chart-track', 'aria-hidden': 'true' }),
            bar = el('div', { class: 'admin-chart-bar' });
          bar.style.width = `${Math.max(0, ((item.revenue || 0) / max) * 100)}%`;
          track.append(bar);
          row.append(el('span', {}, item.day), track, el('span', {}, money(item.revenue || 0)));
          chart.append(row);
        }
        if (!result.items.some((item) => item.revenue))
          chart.append(el('p', {}, t('adminNoRevenue')));
        body.replaceChildren(metrics, chart);
        message.textContent = '';
      } catch (error) {
        if (current(version)) {
          message.setAttribute('role', 'alert');
          message.textContent = adminErrorText(error);
        }
      } finally {
        refresh.disabled = false;
      }
    }
    toolbar.addEventListener('submit', (event) => {
      event.preventDefault();
      void load();
    });
    await load();
  }
  function operations(target, message) {
    const download = button('adminBackupExport', async () => {
      download.disabled = true;
      message.textContent = t('adminBackupLoading');
      try {
        const data = await service.exportDatabase();
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
        );
        const link = el('a', {
          href: url,
          download: `aurum-firestore-${new Date().toISOString().slice(0, 10)}.json`,
        });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        message.textContent = data.truncated ? t('adminBackupTruncated') : t('adminBackupDone');
      } catch (error) {
        message.setAttribute('role', 'alert');
        message.textContent = adminErrorText(error);
      } finally {
        download.disabled = false;
      }
    });
    const maintenance = button(
      'adminMaintenanceRun',
      () =>
        void run(
          maintenance,
          message,
          () => service.runMaintenance(),
          (result) => {
            message.textContent = t('adminMaintenanceDone', { count: result.cancelled });
          },
        ),
    );
    target.append(
      el('p', { class: 'field-help' }, t('adminBackupHelp')),
      download,
      el('p', { class: 'field-help' }, t('adminMaintenanceHelp')),
      maintenance,
    );
  }
  function orders(target, message) {
    const version = revision,
      toolbar = el('form', { class: 'admin-toolbar' }),
      status = select(
        'status',
        'adminFilterStatus',
        [['', t('adminAll')], ...Object.keys(STATUS_KEYS).map((key) => [key, statusText(key)])],
        'new',
      ),
      live = checkbox('live', 'adminLive', true),
      sound = checkbox('sound', 'adminSound'),
      refresh = el('button', { type: 'submit', class: 'btn btn-outline' }, t('adminRefresh')),
      detail = el('div');
    toolbar.append(status, live, sound, refresh);
    sound.querySelector('input').addEventListener('change', async () => {
      if (!sound.querySelector('input').checked) return;
      try {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) throw new Error('Unavailable');
        audioContext ||= new Audio();
        await audioContext.resume();
      } catch {
        sound.querySelector('input').checked = false;
        sound.querySelector('input').disabled = true;
        message.textContent = t('adminSoundUnavailable');
      }
    });
    target.append(toolbar, el('p', { class: 'field-help' }, t('adminLiveHelp')));
    const table = listTools(target, [
        ['id', 'adminRecordId'],
        ['status', 'adminFilterStatus'],
        ['paymentStatus', 'adminPayment'],
        ['total', 'adminOrderTotal'],
      ]),
      next = button('adminMore', () => void load(true));
    target.append(next, detail);
    let cursor = null,
      seenIds = new Set(),
      liveStarted = false;
    const renderRow = (order) => {
      const row = el('article', { class: 'admin-row' }),
        actions = el('div', { class: 'admin-actions' });
      row.append(
        el('h3', { class: 'order-number' }, order.id),
        el('p', {}, `${statusText(order.status)} · ${money(order.total)}`),
        el(
          'p',
          { class: 'admin-meta' },
          (order.groups || []).map((group) => group.name).join(' · '),
        ),
      );
      actions.append(button('adminDetails', () => void openOrder(order.id, detail, message)));
      row.append(actions);
      return row;
    };
    const update = (page) => {
      if (!current(version)) return;
      cursor = page.cursor;
      table.update(page.items, renderRow);
      next.hidden = !page.hasMore || live.querySelector('input').checked;
      const added = page.items.filter((item) => !seenIds.has(item.id)).length;
      message.textContent =
        liveStarted && live.querySelector('input').checked && added
          ? t('adminNewOrders', { count: added })
          : '';
      if (
        liveStarted &&
        added &&
        live.querySelector('input').checked &&
        sound.querySelector('input').checked &&
        audioContext?.state === 'running'
      ) {
        const tone = audioContext.createOscillator(),
          volume = audioContext.createGain();
        tone.frequency.value = 660;
        volume.gain.value = 0.025;
        tone.connect(volume);
        volume.connect(audioContext.destination);
        tone.start();
        tone.stop(audioContext.currentTime + 0.12);
      }
      seenIds = new Set(page.items.map((item) => item.id));
      liveStarted = true;
    };
    const filters = () => ({
      ...(status.querySelector('select').value
        ? { status: status.querySelector('select').value }
        : {}),
      ...(session.profile.role === 'manager' ? { restaurantId: session.profile.restaurantId } : {}),
      ...(session.profile.role === 'courier' ? { courierId: session.user.uid } : {}),
    });
    async function load(append = false) {
      if (!append) {
        seenIds = new Set();
        liveStarted = false;
      }
      stopOrders();
      stopOrders = () => {};
      refresh.disabled = true;
      message.textContent = t('adminLoading');
      try {
        const value = status.querySelector('select').value;
        if (['delivered', 'cancelled', ''].includes(value))
          live.querySelector('input').checked = false;
        if (live.querySelector('input').checked && !append) {
          stopOrders = service.watchActive(filters(), update, (error) => {
            if (current(version)) {
              message.setAttribute('role', 'alert');
              message.textContent = adminErrorText(error);
            }
          });
        } else
          update(
            await service.list({
              collection: 'orders',
              filters: filters(),
              cursor: append ? cursor : null,
            }),
          );
      } catch (error) {
        if (current(version)) {
          message.setAttribute('role', 'alert');
          message.textContent = adminErrorText(error);
        }
      } finally {
        refresh.disabled = false;
      }
    }
    toolbar.addEventListener('submit', (event) => {
      event.preventDefault();
      void load();
    });
    status.querySelector('select').addEventListener('change', () => void load());
    live.querySelector('input').addEventListener('change', () => void load());
    void load();
  }
  async function openOrder(id, target, message) {
    const version = revision;
    const request = String(++detailRequest);
    target.dataset.request = request;
    target.dataset.orderId = id;
    target.replaceChildren(el('p', {}, t('adminLoading')));
    try {
      const order = await service.details(id);
      if (!current(version) || target.dataset.request !== request) return;
      const box = el('article', { class: 'admin-detail' }),
        description = el('dl'),
        composition = el('ul'),
        actions = el('div', { class: 'admin-actions' });
      box.append(el('h3', { class: 'order-number' }, t('adminOrderNumber', { id })));
      for (const [key, value] of [
        ['adminCustomer', `${order.name} · ${order.phone}`],
        [
          'adminOrderAddress',
          `${order.address.street}, ${order.address.house}${order.address.apartment ? ` · ${order.address.apartment}` : ''}`,
        ],
        ['adminOrderCreated', dateText(order.createdAt)],
        ['adminFilterStatus', statusText(order.status)],
        [
          'adminPayment',
          t(
            order.paymentStatus === 'paid'
              ? 'adminPaymentPaid'
              : order.paymentStatus === 'refunded'
                ? 'adminPaymentRefunded'
                : 'adminPaymentUnpaid',
          ),
        ],
        ['adminOrderTotal', money(order.total)],
      ])
        description.append(el('dt', {}, t(key)), el('dd', {}, value));
      for (const item of order.items) {
        const row = el('li');
        row.append(
          el('p', {}, `${item.name} × ${item.quantity} · ${money(item.unitPrice * item.quantity)}`),
        );
        if (item.optionIndex >= 0)
          row.append(
            el(
              'p',
              { class: 'admin-meta' },
              t('adminOptionSelected', { index: item.optionIndex + 1 }),
            ),
          );
        if (item.note) row.append(el('p', { class: 'admin-meta' }, item.note));
        composition.append(row);
      }
      box.append(description, el('h3', {}, t('adminOrderComposition')), composition);
      if (order.deliveryMode)
        description.append(
          el('dt', {}, t('checkoutWhen')),
          el(
            'dd',
            {},
            order.deliveryMode === 'slot' ? dateText(order.deliveryAt) : t('checkoutAsap'),
          ),
        );
      if (order.occasion && order.occasion !== 'none')
        description.append(
          el('dt', {}, t('checkoutOccasion')),
          el('dd', {}, t(`occasion${order.occasion[0].toUpperCase()}${order.occasion.slice(1)}`)),
        );
      if (order.greetingCard)
        box.append(el('h3', {}, t('checkoutGreeting')), el('p', {}, order.greetingCard));
      if (order.bonusRequested)
        box.append(el('p', {}, t('trackingBonusRequest', { count: order.bonusRequested })));
      box.append(orderSummary(order));
      if (order.address.comment) box.append(el('p', {}, order.address.comment));
      const role = session.profile.role,
        canManage = ['admin', 'operator', 'manager'].includes(role),
        canOperate = ['admin', 'operator'].includes(role),
        canCourier = role === 'courier';
      const refreshOrder = () => {
        if (target.dataset.orderId === id) void openOrder(id, target, message);
      };
      const transition = (status, control) =>
        confirm(
          t('adminTransitionConfirm', { id, status: statusText(status) }),
          () =>
            void run(
              control,
              message,
              () => service.transition({ id, expectedStatus: order.status, status }),
              refreshOrder,
            ),
        );
      const next = {
        new: ['preparing', 'adminOrderConfirm'],
        preparing: ['ready', 'adminOrderReady'],
        ready: ['on_way', 'adminOrderOnWay'],
        on_way: ['delivered', 'adminOrderDelivered'],
      }[order.status];
      if (
        next &&
        (canManage || (canCourier && order.status === 'on_way' && next[0] === 'delivered'))
      ) {
        const nextButton = button(next[1], () => transition(next[0], nextButton));
        actions.append(nextButton);
      }
      const print = button('adminPrint', () => {
        document.body.classList.add('admin-printing');
        window.print();
        window.addEventListener(
          'afterprint',
          () => document.body.classList.remove('admin-printing'),
          { once: true },
        );
      });
      actions.append(
        print,
        button('adminClose', () => target.replaceChildren()),
      );
      box.append(actions);
      if (canManage && !['delivered', 'cancelled'].includes(order.status)) {
        const form = el('form', { class: 'admin-form' }),
          reason = field('reason', 'adminCancelReason', {
            required: '',
            minlength: '3',
            maxlength: '300',
          }),
          cancel = el(
            'button',
            { type: 'submit', class: 'btn btn-outline' },
            t('adminOrderCancel'),
          );
        form.append(reason, cancel);
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          const value = form.elements.reason.value.trim();
          if (value.length < 3) {
            message.textContent = t('adminReasonRequired');
            return;
          }
          confirm(
            t('adminTransitionConfirm', { id, status: statusText('cancelled') }),
            () =>
              void run(
                cancel,
                message,
                () =>
                  service.transition({
                    id,
                    expectedStatus: order.status,
                    status: 'cancelled',
                    reason: value,
                  }),
                refreshOrder,
              ),
          );
        });
        box.append(form);
      }
      if (canOperate && order.paymentStatus === 'unpaid' && order.status !== 'cancelled') {
        const form = el('form', { class: 'admin-form' }),
          amount = field('amount', 'adminPaidAmount', {
            type: 'number',
            min: '0',
            step: '1',
            required: '',
            value: order.total,
          }),
          paid = el('button', { type: 'submit', class: 'btn btn-primary' }, t('adminOrderPaid'));
        form.append(amount, paid);
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          const received = Number(form.elements.amount.value);
          confirm(
            t('adminPaidConfirm', { id, amount: money(received) }),
            () =>
              void run(
                paid,
                message,
                () => service.confirmPayment({ id, amount: received }),
                refreshOrder,
              ),
          );
        });
        box.append(form);
      }
      if (canOperate && !['delivered', 'cancelled'].includes(order.status)) {
        const form = el('form', { class: 'admin-form' }),
          courier = field('courierId', 'adminCourierId', {
            required: '',
            maxlength: '128',
            value: order.courierId || '',
          }),
          assign = el(
            'button',
            { type: 'submit', class: 'btn btn-outline' },
            t('adminAssignCourier'),
          );
        form.append(courier, assign);
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          const courierId = form.elements.courierId.value.trim();
          confirm(
            t('adminAssignConfirm', { id, courier: courierId }),
            () =>
              void run(
                assign,
                message,
                () => service.assignCourier({ id, courierId }),
                refreshOrder,
              ),
          );
        });
        box.append(form);
      }
      if ((canOperate || canCourier) && order.status === 'on_way') {
        const form = el('form', { class: 'admin-form' }),
          save = el('button', { type: 'submit', class: 'btn btn-outline' }, t('adminCoordsSave'));
        form.append(
          el('h3', { class: 'admin-wide' }, t('adminCoordinates')),
          field('lat', 'checkoutLatitude', {
            type: 'number',
            step: 'any',
            min: '-90',
            max: '90',
            required: '',
            value: order.courierCoords?.lat ?? '',
          }),
          field('lng', 'checkoutLongitude', {
            type: 'number',
            step: 'any',
            min: '-180',
            max: '180',
            required: '',
            value: order.courierCoords?.lng ?? '',
          }),
          el('p', { class: 'field-help' }, t('adminCoordsHelp')),
          save,
        );
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          const lat = Number(form.elements.lat.value),
            lng = Number(form.elements.lng.value);
          void run(save, message, () => service.updateCoordinates({ id, lat, lng }), refreshOrder);
        });
        box.append(form);
      }
      if (canOperate) support(box, id, message);
      target.replaceChildren(box);
      box.querySelector('h3').setAttribute('tabindex', '-1');
      box.querySelector('h3').focus();
    } catch (error) {
      if (current(version) && target.dataset.request === request) {
        target.replaceChildren();
        message.setAttribute('role', 'alert');
        message.textContent = adminErrorText(error);
      }
    }
  }
  function support(target, id, message) {
    const version = revision,
      box = el('section', { class: 'admin-support' }),
      rows = el('div'),
      form = el('form', { class: 'admin-form' }),
      text = field('text', 'adminSupportMessage', {
        type: 'textarea',
        maxlength: '1000',
        required: '',
      }),
      send = el('button', { type: 'submit', class: 'btn btn-outline' }, t('adminSupportSend'));
    let cursor = null;
    const refresh = button('adminSupportLoad', () => void load()),
      more = button('adminSupportOlder', () => void load(true));
    more.hidden = true;
    box.append(
      el('h3', {}, t('adminSupport')),
      el('p', { class: 'field-help' }, t('adminSupportHelp')),
      refresh,
      more,
      rows,
    );
    form.append(text, send);
    box.append(form);
    target.append(box);
    async function load(append = false) {
      refresh.disabled = true;
      try {
        const page = await service.messages(id, append ? cursor : null);
        if (!current(version) || !box.isConnected) return;
        cursor = page.cursor;
        more.hidden = !page.hasMore;
        const nodes = page.items.map((item) => {
          const row = el('article');
          row.append(
            el(
              'p',
              { class: 'eyebrow' },
              t(item.senderType === 'customer' ? 'adminCustomerMessage' : 'adminStaffMessage'),
            ),
            el('p', {}, item.text),
          );
          return row;
        });
        if (append) rows.append(...nodes);
        else rows.replaceChildren(...nodes);
        if (!rows.children.length) rows.append(el('p', {}, t('adminSupportEmpty')));
      } catch (error) {
        if (current(version)) message.textContent = adminErrorText(error);
      } finally {
        refresh.disabled = false;
      }
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = form.elements.text.value;
      void run(
        send,
        message,
        () => service.sendMessage(id, value),
        () => {
          form.elements.text.value = '';
          void load();
        },
      );
    });
    void load();
  }
  function records(target, message, key) {
    const version = revision,
      collection = key === 'audit' ? 'auditLog' : key === 'couriers' ? 'users' : key,
      table = listTools(target, [
        ['id', 'adminRecordId'],
        ['name', 'adminName'],
        ...(collection === 'users'
          ? [
              ['email', 'adminUserEmail'],
              ['phone', 'adminUserPhone'],
              ['role', 'adminUserRole'],
            ]
          : key === 'audit'
            ? [
                ['actorId', 'adminAuditActor'],
                ['action', 'adminAuditAction'],
                ['target', 'adminAuditTarget'],
              ]
            : [['approved', 'adminApproved']]),
      ]);
    let cursor = null;
    const directoryEditor = el('div', { class: 'admin-editor' });
    const more = button('adminMore', () => void load(true)),
      refresh = button('adminRefresh', () => void load());
    target.append(refresh, more);
    if (key === 'couriers')
      target.append(
        button('adminCreate', () => editCourier()),
        directoryEditor,
      );
    if (collection === 'users') target.append(el('p', { class: 'field-help' }, t('adminRoleHelp')));
    const row = (record) => {
      const item = el('article', { class: 'admin-row' }),
        actions = el('div', { class: 'admin-actions' });
      item.append(
        el('h3', {}, record.title || record.name || record.id),
        el('p', { class: 'admin-meta' }, record.id),
      );
      if (collection === 'users') {
        item.append(
          el('p', {}, `${record.email || ''} · ${record.phone || ''}`),
          el('p', {}, roleText(record.role)),
          el(
            'p',
            {},
            t(
              record.closedAt
                ? 'adminDeletedProfile'
                : record.blocked || record.active === false
                  ? 'adminBlocked'
                  : 'adminNotBlocked',
            ),
          ),
        );
        if (key === 'users' && record.role === 'customer' && !record.closedAt) {
          const label = record.blocked ? 'adminUnblock' : 'adminBlock',
            control = button(label, () =>
              confirm(
                t(record.blocked ? 'adminUnblockConfirm' : 'adminBlockConfirm', {
                  name: record.name || record.id,
                }),
                () =>
                  void run(
                    control,
                    message,
                    () => service.setBlocked({ uid: record.id, blocked: !record.blocked }),
                    () => void load(),
                  ),
              ),
            );
          actions.append(control);
        }
        if (key === 'couriers') actions.append(button('adminEdit', () => editCourier(record)));
      } else if (key === 'audit') {
        item.append(
          el('p', {}, `${t('adminAuditActor')}: ${record.actorId}`),
          el('p', {}, `${t('adminAuditAction')}: ${record.action}`),
          el('p', {}, `${t('adminAuditTarget')}: ${record.target}`),
          el('p', { class: 'admin-meta' }, dateText(record.createdAt)),
        );
      } else {
        item.append(
          el('p', {}, record.text || record.comment || ''),
          el('p', {}, t(record.approved ? 'adminApproved' : 'adminNotApproved')),
        );
        const change = button(record.approved ? 'adminHideReview' : 'adminApprove', () =>
          confirm(
            t('adminReviewConfirm', { id: record.id }),
            () =>
              void run(
                change,
                message,
                () =>
                  catalog.save(
                    'reviews',
                    record.id,
                    { ...record, approved: !record.approved },
                    { expectedUpdatedAt: record.updatedAt || null },
                  ),
                () => void load(),
              ),
          ),
        );
        actions.append(change);
      }
      item.append(actions);
      return item;
    };
    function editCourier(record = {}) {
      const form = el('form', { class: 'admin-form' }),
        save = el('button', { type: 'submit', class: 'btn btn-primary' }, t('adminCourierSave'));
      form.append(
        field('uid', 'adminCourierId', {
          required: '',
          maxlength: '128',
          pattern: '[A-Za-z0-9_-]+',
          value: record.id || '',
        }),
        field('name', 'adminName', {
          required: '',
          minlength: '2',
          maxlength: '80',
          value: record.name || '',
        }),
        field('phone', 'adminUserPhone', { type: 'tel', required: '', value: record.phone || '' }),
        checkbox('active', 'adminCourierActive', record.active !== false),
        save,
        button('adminCancel', () => directoryEditor.replaceChildren()),
      );
      form.elements.uid.readOnly = !!record.id;
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const values = {
          uid: form.elements.uid.value.trim(),
          name: form.elements.name.value.trim(),
          phone: form.elements.phone.value.trim(),
          active: form.elements.active.checked,
        };
        confirm(
          t('adminCourierConfirm', { name: values.name }),
          () =>
            void run(
              save,
              message,
              () => service.saveCourier(values),
              () => {
                directoryEditor.replaceChildren();
                void load();
              },
            ),
        );
      });
      directoryEditor.replaceChildren(form);
      form.querySelector('input').focus();
    }
    async function load(append = false) {
      refresh.disabled = true;
      more.disabled = true;
      message.textContent = t('adminLoading');
      try {
        const page = await service.list({
          collection,
          filters:
            collection === 'users' ? { role: key === 'couriers' ? 'courier' : 'customer' } : {},
          cursor: append ? cursor : null,
        });
        if (!current(version)) return;
        cursor = page.cursor;
        table.update(page.items, row);
        more.hidden = !page.hasMore;
        message.textContent = '';
      } catch (error) {
        if (current(version)) {
          message.setAttribute('role', 'alert');
          message.textContent = adminErrorText(error);
        }
      } finally {
        refresh.disabled = false;
        more.disabled = false;
      }
    }
    void load();
  }
  function catalogPage(target, message, collection) {
    const version = revision,
      table = listTools(target, [
        ['id', 'adminRecordId'],
        ['name', 'adminName'],
        ['restaurantId', 'adminRestaurantId'],
      ]),
      editor = el('div', { class: 'admin-editor' });
    let cursor = null;
    const more = button('adminMore', () => void load(true)),
      refresh = button('adminRefresh', () => void load()),
      create = button(
        'adminCreate',
        () => edit(newRecord(collection, session.profile.restaurantId || ''), true),
        'btn btn-primary',
      );
    target.append(create, refresh, more, editor);
    const row = (record) => {
      const item = el('article', { class: 'admin-row' }),
        actions = el('div', { class: 'admin-actions' });
      item.append(
        el('h3', {}, record.name || record.id),
        el('p', { class: 'admin-meta' }, record.id),
      );
      if (record.price !== undefined) item.append(el('p', {}, money(record.price)));
      if (record.restaurantId) item.append(el('p', { class: 'admin-meta' }, record.restaurantId));
      if (record.active !== undefined || record.available !== undefined)
        item.append(
          el(
            'p',
            {},
            t(
              record.active === false || record.available === false
                ? 'adminInactive'
                : 'adminActive',
            ),
          ),
        );
      actions.append(button('adminEdit', () => edit(record, false)));
      if (EDITOR_FIELDS[collection]) {
        const archive = button('adminArchive', () =>
          confirm(
            t('adminArchiveConfirm', { name: record.name || record.id }),
            () =>
              void run(
                archive,
                message,
                () =>
                  catalog.archive(collection, record.id, {
                    expectedUpdatedAt: record.updatedAt || null,
                  }),
                () => void load(),
              ),
          ),
        );
        actions.append(archive);
      }
      item.append(actions);
      return item;
    };
    async function load(append = false) {
      refresh.disabled = true;
      message.textContent = t('adminLoading');
      try {
        const page = await catalog.list(collection, {
          cursor: append ? cursor : null,
          restaurantId: session.profile.role === 'manager' ? session.profile.restaurantId : null,
        });
        if (!current(version)) return;
        cursor = page.cursor;
        table.update(page.items, row);
        more.hidden = !page.hasMore;
        message.textContent = '';
      } catch (error) {
        if (current(version)) {
          message.setAttribute('role', 'alert');
          message.textContent = adminErrorText(error);
        }
      } finally {
        refresh.disabled = false;
      }
    }
    function edit(record, isNew) {
      const form = editorForm(collection, record, {
        isNew,
        close: () => editor.replaceChildren(),
        save: async (id, values) => {
          const recordId =
            collection === 'categories' ? `${values.restaurantId}-${values.section}` : id;
          await catalog.save(collection, recordId, values, {
            expectedExists: !isNew,
            expectedUpdatedAt: record.updatedAt || null,
          });
          editor.replaceChildren();
          await load();
        },
      });
      editor.replaceChildren(form);
      form.querySelector('input,select,textarea')?.focus();
    }
    void load();
  }
  function editorForm(collection, record, { isNew = false, close = () => {}, save }) {
    const form = el('form', { class: 'admin-form' }),
      fields = EDITOR_FIELDS[collection] || [],
      state = copy(record),
      idField = field('recordId', 'adminRecordId', {
        required: '',
        maxlength: '80',
        pattern: '[A-Za-z0-9_-]+',
        value: record.id || '',
      });
    idField.querySelector('input').readOnly = !isNew || collection === 'categories';
    form.append(el('h3', { class: 'admin-wide' }, t(isNew ? 'adminCreate' : 'adminEdit')), idField);
    const controls = [];
    for (const definition of fields) {
      const name = definition.name,
        type = definition.type || 'text',
        initial = readPath(state, name),
        label = definition.labelKey;
      let wrapper, read;
      if (type === 'checkbox' || type === 'boolean') {
        wrapper = checkbox(name, label, initial === true);
        read = () => wrapper.querySelector('input').checked;
      } else if (type === 'multi') {
        wrapper = el('fieldset', { class: 'admin-wide' });
        wrapper.append(el('legend', {}, t(label)));
        const group = el('div', { class: 'admin-multi' });
        for (const option of definition.options || []) {
          const entry = el('label', { class: 'check' }),
            input = el('input', { type: 'checkbox', name, value: option.value });
          input.checked = (initial || []).includes(option.value);
          entry.append(input, el('span', {}, t(option.labelKey)));
          group.append(entry);
        }
        wrapper.append(group);
        read = () => [...wrapper.querySelectorAll('input:checked')].map((input) => input.value);
      } else if (type === 'select') {
        wrapper = select(
          name,
          label,
          (definition.options || []).map((option) => [option.value, t(option.labelKey)]),
          initial ?? '',
        );
        read = () => wrapper.querySelector('select').value;
        if (definition.readOnly || (collection === 'categories' && !isNew && name === 'section'))
          wrapper.querySelector('select').disabled = true;
      } else if (type === 'options' || type === 'courses') {
        wrapper = el('fieldset', { class: 'admin-wide' });
        wrapper.append(el('legend', {}, t(label)));
        const rows = el('div');
        let addControl;
        const add = (value = { name: '', price: 0, minutes: 0 }) => {
          if (rows.children.length >= (definition.maxItems || 9)) return;
          const row = el('div', { class: 'admin-repeater-row' });
          row.dataset.optionId = value.id || crypto.randomUUID();
          row.append(
            field(
              `${name}-${row.dataset.optionId}-name`,
              type === 'options' ? 'adminOptionName' : 'adminCourseName',
              {
                value: value.name,
                required: '',
                maxlength: '80',
              },
            ),
            field(
              `${name}-${row.dataset.optionId}-price`,
              type === 'options' ? 'adminOptionPrice' : 'adminCourseMinutes',
              {
                type: 'number',
                value: type === 'options' ? value.price : value.minutes,
                min: '0',
                max: type === 'options' ? '1000000' : '240',
                required: '',
                step: '1',
              },
            ),
            button(type === 'options' ? 'adminRemoveOption' : 'adminRemoveCourse', () => {
              row.remove();
              if (addControl) addControl.disabled = false;
            }),
          );
          rows.append(row);
          if (addControl) addControl.disabled = rows.children.length >= (definition.maxItems || 9);
        };
        for (const option of initial || []) add(option);
        addControl = button(type === 'options' ? 'adminAddOption' : 'adminAddCourse', () => add());
        addControl.disabled = rows.children.length >= (definition.maxItems || 9);
        wrapper.append(rows, addControl);
        read = () =>
          [...rows.children].map((row) => ({
            ...(type === 'options' ? { id: row.dataset.optionId } : {}),
            name: row.querySelector('input[type=text]').value.trim(),
            [type === 'options' ? 'price' : 'minutes']: Number(
              row.querySelector('input[type=number]').value,
            ),
          }));
      } else {
        const lines = type === 'lines',
          date = type === 'datetime-local';
        let value = lines
          ? (initial || []).join('\n')
          : date && initial
            ? new Intl.DateTimeFormat('sv-SE', {
                timeZone: CONFIG.timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })
                .format(initial.toMillis?.() ?? new Date(initial))
                .replace(' ', 'T')
            : (initial ?? '');
        wrapper = field(name, label, {
          type: lines || type === 'textarea' ? 'textarea' : type === 'image' ? 'text' : type,
          value,
          ...(definition.required ? { required: '' } : {}),
          ...(definition.min !== undefined ? { min: definition.min } : {}),
          ...(definition.max !== undefined ? { max: definition.max } : {}),
          ...(definition.step !== undefined ? { step: definition.step } : {}),
          ...(definition.maxlength ? { maxlength: definition.maxlength } : {}),
          ...((type === 'text' || type === 'textarea' || type === 'image') && definition.max
            ? { maxlength: definition.max }
            : {}),
        });
        const input = wrapper.querySelector('input,textarea');
        if (
          definition.readOnly ||
          (name === 'restaurantId' && (!isNew || session.profile.role === 'manager'))
        )
          input.readOnly = true;
        read = () =>
          lines
            ? input.value
                .split('\n')
                .map((item) => item.trim())
                .filter(Boolean)
            : type === 'number'
              ? Number(input.value)
              : date
                ? `${input.value}:00+05:00`
                : input.value.trim();
        if (lines) wrapper.append(el('p', { class: 'field-help' }, t('adminArrayHelp')));
        if (name === 'stars') {
          const preview = el('michelin-stars', { value: initial || 1, class: 'is-visible' });
          wrapper.append(preview);
          input.addEventListener('input', () => preview.setAttribute('value', input.value));
        }
        if (date) wrapper.append(el('p', { class: 'field-help' }, t('adminDatesTimezone')));
        if (['cover', 'image', 'photo'].includes(name)) {
          const preview = el('img', {
            class: 'admin-image-preview',
            alt: t('adminImagePreview'),
            width: '220',
            height: '150',
            hidden: '',
          });
          const updatePreview = () => {
            try {
              const value = validateImageUrl(input.value);
              preview.src = value;
              preview.hidden = !value;
            } catch {
              preview.hidden = true;
              preview.removeAttribute('src');
            }
          };
          preview.addEventListener('error', () => {
            preview.hidden = true;
          });
          input.addEventListener('input', updatePreview);
          wrapper.append(preview);
          updatePreview();
          if (definition.publicIdField)
            input.addEventListener('input', () => {
              delete state[definition.publicIdField];
            });
          const uploadBox = el('div', { class: 'admin-upload' }),
            file = el('input', {
              type: 'file',
              accept: 'image/jpeg,image/png,image/webp',
              'aria-label': t('adminUploadFile'),
            }),
            progress = el('progress', { max: '100', value: '0', hidden: '' }),
            notice = el('p', { role: 'status' }),
            uploadButton = button(
              'adminUpload',
              () =>
                void run(
                  uploadButton,
                  notice,
                  async () => {
                    if (!file.files?.[0]) throw { code: 'admin/validation' };
                    progress.hidden = false;
                    const result = await upload(file.files[0], {
                      onProgress: (percent) => {
                        progress.value = percent;
                        notice.textContent = t('adminUploadProgress', { percent });
                      },
                    });
                    input.value = result.secure_url;
                    updatePreview();
                    if (definition.publicIdField)
                      state[definition.publicIdField] = result.public_id;
                    return result;
                  },
                  () => {
                    notice.textContent = t('adminUploadDone');
                  },
                ),
            );
          uploadBox.append(
            file,
            uploadButton,
            progress,
            notice,
            el('p', { class: 'field-help' }, t('adminUploadHelp')),
          );
          wrapper.append(uploadBox);
        }
      }
      form.append(wrapper);
      controls.push({ name, read });
    }
    if (collection === 'categories') {
      const updateId = () => {
        form.elements.recordId.value = form.elements.restaurantId.value.trim()
          ? `${form.elements.restaurantId.value.trim()}-${form.elements.section.value}`
          : '';
      };
      form.elements.restaurantId.addEventListener('input', updateId);
      form.elements.section.addEventListener('change', updateId);
      updateId();
    }
    const notice = feedback(form),
      submit = el('button', { type: 'submit', class: 'btn btn-primary' }, t('adminSave'));
    form.append(
      el('p', { class: 'field-help' }, t('adminEditHelp')),
      submit,
      button('adminCancel', close),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = copy(state);
      delete values.id;
      for (const control of controls) setPath(values, control.name, control.read());
      void run(submit, notice, () => save(form.elements.recordId.value.trim(), values));
    });
    return form;
  }
  async function settings(target, message) {
    const version = revision;
    message.textContent = t('adminLoading');
    try {
      const record = await catalog.get('settings', 'ordering');
      if (!current(version)) return;
      const value = { ...newRecord('settings'), ...(record || {}), id: 'ordering' },
        form = editorForm('settings', value, {
          close: () => show('settings'),
          save: async (id, values) => {
            await catalog.save('settings', id, values, {
              expectedExists: !!record,
              expectedUpdatedAt: record?.updatedAt || null,
            });
          },
        });
      target.append(form);
      message.textContent = '';
    } catch (error) {
      if (current(version)) {
        message.textContent = adminErrorText(error);
        target.append(button('adminRetry', () => show('settings')));
      }
    }
  }
  function seed(target, message) {
    if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname)) {
      target.append(el('p', {}, t('adminSeedUnavailable')));
      return;
    }
    target.append(el('p', {}, t('adminSeedHelp')));
    const control = button('adminSeedRun', () =>
      confirm(
        t('adminSeedConfirm'),
        () =>
          void run(control, message, demo, (result) => {
            message.textContent = t('adminSeedResult', {
              count: result.count,
              skipped: result.skipped,
            });
          }),
      ),
    );
    target.append(control);
  }
  root.append(el('p', { role: 'status' }, t('adminLoading')));
  const stop = auth.observe(shell, () => {
    clear();
    session = null;
    root.append(
      el('p', { class: 'notice' }, t('adminDenied')),
      el('a', { href: '/login.html', class: 'btn btn-primary' }, t('authLoginLink')),
    );
  });
  window.addEventListener(
    'pagehide',
    () => {
      alive = false;
      clear();
      stop();
    },
    { once: true },
  );
}
