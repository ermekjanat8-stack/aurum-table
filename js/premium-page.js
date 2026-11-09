import { authService } from './auth.js';
import { premiumService } from './premium.js';
import { el } from './ui.js';
import { t } from './i18n.js';
import { money } from './catalog-view.js';

const formField = (name, label, attributes = {}) => {
  const input = el('input', { name, id: `premium-${name}`, ...attributes });
  const labelElement = el('label', { class: 'order-field', for: input.id }, t(label));
  labelElement.append(input);
  return labelElement;
};
function notice(text = '') {
  return el('p', { class: 'premium-result', role: 'status', 'aria-live': 'polite' }, text);
}
export function initGiftCardsPage({ service = premiumService, auth = authService } = {}) {
  const root = document.querySelector('[data-gift-root]');
  let dead = false;
  const stop = auth.observe(
    (session) => {
      if (dead) return;
      if (!session.user || !session.profile) {
        root.replaceChildren(
          el('p', {}, t('premiumLogin')),
          el(
            'a',
            { class: 'btn btn-primary', href: '/login.html?next=gift-cards.html' },
            t('authLoginLink'),
          ),
        );
        return;
      }
      const lookup = el('form', { class: 'premium-form' });
      const code = formField('gift-code', 'giftCodeLabel', {
        autocomplete: 'off',
        autocapitalize: 'characters',
        maxlength: '39',
        required: '',
        pattern: '(?:[A-Fa-f0-9]{4}-){7}[A-Fa-f0-9]{4}',
      });
      const lookupStatus = notice();
      lookup.append(
        code,
        el('button', { class: 'btn btn-primary', type: 'submit' }, t('giftCheck')),
        lookupStatus,
      );
      lookup.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!lookup.reportValidity()) return;
        const button = lookup.querySelector('button');
        button.disabled = true;
        try {
          const card = await service.previewGiftCard(code.querySelector('input').value);
          lookupStatus.textContent = t('giftBalance', { amount: money(card.balance) });
        } catch {
          lookupStatus.textContent = t('giftInvalid');
        } finally {
          button.disabled = false;
        }
      });
      const contents = [el('p', { class: 'field-help' }, t('giftPrivacy')), lookup];
      const history = el('section', { class: 'premium-grid' });
      history.append(el('h2', {}, t('giftHistory')));
      contents.push(history);
      void service
        .giftCardHistory()
        .then((items) => {
          if (dead) return;
          if (!items.length) history.append(el('p', {}, t('giftHistoryEmpty')));
          for (const item of items) {
            const date = new Intl.DateTimeFormat('ru-KZ', {
              timeZone: 'Asia/Almaty',
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(item.createdAt.toMillis());
            history.append(
              el(
                'article',
                { class: 'premium-card' },
                el('p', {}, t('giftHistoryItem', { amount: money(item.amount), date })),
              ),
            );
          }
        })
        .catch(() => {
          if (!dead) history.append(el('p', {}, t('premiumError')));
        });
      if (session.profile.role === 'admin') {
        const issue = el('form', { class: 'premium-form premium-card' });
        const amount = el('select', { name: 'amount', id: 'premium-amount', required: '' });
        for (const value of [25000, 50000, 100000])
          amount.append(el('option', { value }, money(value)));
        const amountLabel = el('label', { class: 'order-field', for: amount.id }, t('giftAmount'));
        amountLabel.append(amount);
        const expires = formField('expires', 'giftExpires', {
          type: 'date',
          required: '',
          min: new Date().toISOString().slice(0, 10),
        });
        const status = notice();
        issue.append(
          el('h2', {}, t('giftIssueTitle')),
          amountLabel,
          expires,
          formField('recipient', 'giftRecipientUid', { maxlength: '128' }),
          el('p', { class: 'field-help' }, t('giftManualPayment')),
          el('button', { class: 'btn btn-outline', type: 'submit' }, t('giftIssue')),
          status,
        );
        issue.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (!issue.reportValidity()) return;
          const button = issue.querySelector('button');
          button.disabled = true;
          try {
            const date = expires.querySelector('input').value;
            const expiration = Date.parse(`${date}T23:59:59+05:00`);
            const secret = await service.issueGiftCard({
              amount: Number(amount.value),
              userId: issue.elements.recipient.value.trim(),
              expiresAt: expiration,
            });
            status.replaceChildren(
              el('span', {}, t('giftCreatedOnce')),
              el('strong', { class: 'premium-secret' }, secret),
            );
            button.disabled = true;
          } catch {
            status.textContent = t('premiumError');
            button.disabled = false;
          }
        });
        contents.push(issue);
      }
      root.replaceChildren(...contents);
    },
    () => {
      if (!dead) root.replaceChildren(el('p', { class: 'notice' }, t('premiumError')));
    },
  );
  window.addEventListener(
    'pagehide',
    () => {
      dead = true;
      stop();
      root.replaceChildren();
    },
    { once: true },
  );
}

export function initGoldClubPage({ service = premiumService, auth = authService } = {}) {
  const root = document.querySelector('[data-membership-root]');
  let dead = false;
  const stop = auth.observe(
    (session) => {
      if (dead) return;
      if (!session.user || !session.profile) {
        root.replaceChildren(
          el('p', {}, t('premiumLogin')),
          el(
            'a',
            { class: 'btn btn-primary', href: '/login.html?next=gold-club.html' },
            t('authLoginLink'),
          ),
        );
        return;
      }
      const status = session.profile.membershipTier;
      const form = el('form', { class: 'premium-form' });
      const tier = el('select', { name: 'tier', id: 'membership-tier', required: '' });
      for (const key of ['silver', 'gold', 'black'])
        tier.append(el('option', { value: key }, t(`membershipTier_${key}`)));
      const tierLabel = el(
        'label',
        { class: 'order-field', for: tier.id },
        t('membershipTierLabel'),
      );
      tierLabel.append(tier);
      const period = el('select', { name: 'period', id: 'membership-period', required: '' });
      for (const key of ['month', 'year'])
        period.append(el('option', { value: key }, t(`membershipPeriod_${key}`)));
      const periodLabel = el(
        'label',
        { class: 'order-field', for: period.id },
        t('membershipPeriodLabel'),
      );
      periodLabel.append(period);
      const feedback = notice();
      const submit = el(
        'button',
        { class: 'btn btn-primary', type: 'submit' },
        t('membershipRequest'),
      );
      form.append(
        tierLabel,
        periodLabel,
        el('p', { class: 'field-help' }, t('membershipManual')),
        submit,
        feedback,
      );
      if (status !== 'none')
        feedback.textContent = t('membershipCurrent', { tier: t(`membershipTier_${status}`) });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
          await service.requestMembership({ tier: tier.value, period: period.value });
          feedback.textContent = t('membershipRequestSent');
        } catch (error) {
          feedback.textContent = t(
            error.code === 'premium/pending' ? 'membershipPending' : 'premiumError',
          );
          submit.disabled = false;
        }
      });
      root.replaceChildren(
        el(
          'div',
          { class: 'premium-grid' },
          ...[
            ['silver', 'membershipBenefit_silver'],
            ['gold', 'membershipBenefit_gold'],
            ['black', 'membershipBenefit_black'],
          ].map(([key, benefit]) =>
            el(
              'article',
              { class: 'premium-card' },
              el('h2', {}, t(`membershipTier_${key}`)),
              el('p', {}, t(benefit)),
            ),
          ),
        ),
        form,
      );
    },
    () => {
      if (!dead) root.replaceChildren(el('p', { class: 'notice' }, t('premiumError')));
    },
  );
  window.addEventListener(
    'pagehide',
    () => {
      dead = true;
      stop();
      root.replaceChildren();
    },
    { once: true },
  );
}
