import { getFirebase } from './firebase-config.js';
import { catalogRepository } from './catalog.js';
import { t } from './i18n.js';
import { el } from './ui.js';
import { sanitizeHtml } from './sanitize.js';
import { picture, dishCard } from './catalog-view.js';
import { CONFIG } from './config.js';

const timestamp = (value) => value?.toDate?.() || (value ? new Date(value) : null);
const dateLabel = (value) => {
  const date = timestamp(value);
  return date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('ru-KZ', { dateStyle: 'long', timeZone: 'Asia/Almaty' }).format(date)
    : '';
};
function articleCard(article) {
  const card = el('article', { class: 'editorial-card' });
  const image = document.createElement('img');
  image.src = article.cover;
  image.alt = article.title;
  image.loading = 'lazy';
  card.append(image, el('p', { class: 'editorial-meta' }, dateLabel(article.publishedAt)));
  card.append(el('h2', {}, article.title), el('p', {}, article.excerpt));
  card.append(
    el(
      'a',
      { class: 'text-link', href: `/article.html?slug=${encodeURIComponent(article.slug)}` },
      t('journalRead'),
    ),
  );
  return card;
}
async function listArticles(limit = 12) {
  const { db, dbSdk } = await getFirebase();
  const result = await dbSdk.getDocsFromServer(
    dbSdk.query(
      dbSdk.collection(db, 'articles'),
      dbSdk.where('status', '==', 'published'),
      dbSdk.orderBy('publishedAt', 'desc'),
      dbSdk.limit(limit),
    ),
  );
  return result.docs.map((item) => ({ ...item.data(), id: item.id }));
}
async function readArticle(slug) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug || '')) return null;
  const { db, dbSdk } = await getFirebase();
  const snapshot = await dbSdk.getDocFromServer(dbSdk.doc(db, 'articles', slug));
  return snapshot.exists() && snapshot.data().status === 'published'
    ? { ...snapshot.data(), id: snapshot.id }
    : null;
}
async function renderArticle(root, article) {
  document.title = `${article.title} — ${CONFIG.brandName}`;
  document.querySelector('[data-article-description]')?.setAttribute('content', article.excerpt);
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical)
    canonical.href = new URL(
      `/article.html?slug=${encodeURIComponent(article.id)}`,
      location.origin,
    ).href;
  const ogUrl = document.head.querySelector('meta[property="og:url"]');
  if (ogUrl && canonical) ogUrl.content = canonical.href;
  for (const [name, content] of [
    ['og:title', document.title],
    ['og:description', article.excerpt],
    ['og:type', 'article'],
  ]) {
    let node = document.head.querySelector(`meta[property="${name}"]`);
    if (!node) {
      node = document.createElement('meta');
      node.setAttribute('property', name);
      document.head.append(node);
    }
    node.content = content;
  }
  const schema = document.createElement('script');
  schema.type = 'application/ld+json';
  schema.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.excerpt,
    author: { '@type': 'Person', name: article.author },
    datePublished: timestamp(article.publishedAt)?.toISOString(),
    image: new URL(article.cover, location.origin).href,
    mainEntityOfPage: canonical?.href || location.href,
    inLanguage: document.documentElement.lang,
  });
  document.head.append(schema);
  const header = el(
    'p',
    { class: 'eyebrow', itemprop: 'author' },
    `${article.author} · ${dateLabel(article.publishedAt)}`,
  );
  const tags = el('p', { class: 'article-tags' }, article.tags.join(' · '));
  const cover = document.createElement('img');
  cover.className = 'article-cover';
  cover.src = article.cover;
  cover.alt = article.title;
  cover.loading = 'eager';
  const content = el('div', { class: 'article-content' });
  try {
    content.append(await sanitizeHtml(article.body));
  } catch {
    content.textContent = article.body.replace(/<[^>]*>/g, ' ');
  }
  const published = timestamp(article.publishedAt);
  const publishedElement = el(
    'time',
    { class: 'editorial-meta', itemprop: 'datePublished' },
    dateLabel(article.publishedAt),
  );
  if (published) publishedElement.dateTime = published.toISOString();
  root.replaceChildren(
    el('a', { class: 'text-link', href: '/journal.html' }, t('journalBack')),
    header,
    el('h1', { itemprop: 'headline' }, article.title),
    el('p', { class: 'section-intro' }, article.excerpt),
    cover,
    tags,
    publishedElement,
    el('p', { class: 'editorial-meta' }, t('journalReading', { count: article.readingMinutes })),
    content,
  );
}
async function renderChef(root, id) {
  const catalog = await catalogRepository.load();
  const chef = catalog.chefs.find((item) => item.id === id && !item.archived);
  if (!chef) throw new Error('not-found');
  document.title = `${chef.name} — ${CONFIG.brandName}`;
  const restaurant = catalog.restaurants.find((item) => item.id === chef.restaurantId);
  const section = el('section', { class: 'chef-profile' });
  section.append(
    picture(chef.photo, t('catalogChefImage'), { fallback: '/assets/img/chef-silhouette.svg' }),
  );
  const details = el('div');
  details.append(
    el('p', { class: 'eyebrow' }, t('chefEyebrow')),
    el('h1', {}, chef.name),
    el('p', { class: 'section-intro' }, chef.bio),
  );
  if (chef.quotes?.length)
    details.append(el('blockquote', { class: 'chef-quote' }, chef.quotes[0]));
  if (chef.awards?.length) {
    const awards = el('ul', { class: 'chef-awards' });
    for (const award of chef.awards) awards.append(el('li', {}, award));
    details.append(awards);
  }
  if (restaurant)
    details.append(
      el(
        'a',
        {
          class: 'btn btn-outline',
          href: `/restaurant.html?id=${encodeURIComponent(restaurant.id)}`,
        },
        t('chefMenu', { name: restaurant.name }),
      ),
    );
  section.append(details);
  const signature = catalog.dishes.filter((dish) =>
    chef.signatureDishIds?.length
      ? chef.signatureDishIds.includes(dish.id)
      : dish.restaurantId === chef.restaurantId && dish.isSignature,
  );
  const menu = el('section', { class: 'section' });
  menu.append(el('h2', {}, t('chefSignature')));
  const grid = el('div', { class: 'dish-grid' });
  grid.append(...signature.map((dish) => dishCard(dish)));
  menu.append(grid);
  root.replaceChildren(section, menu);
}
export async function initEditorialPage() {
  const root = document.querySelector('[data-editorial-root]');
  const status = document.querySelector('[data-editorial-status]');
  if (!root) return;
  try {
    if (document.body.dataset.page === 'journal') {
      const articles = await listArticles();
      root.classList.add('editorial-grid');
      root.replaceChildren(...articles.map(articleCard));
      if (!articles.length) status.textContent = t('journalEmpty');
      return;
    }
    if (document.body.dataset.page === 'article') {
      const article = await readArticle(new URL(location.href).searchParams.get('slug'));
      if (!article) throw new Error('not-found');
      await renderArticle(root, article);
      return;
    }
    await renderChef(root, new URL(location.href).searchParams.get('id'));
  } catch {
    status.textContent = t('journalUnavailable');
    root.replaceChildren(el('a', { class: 'text-link', href: '/journal.html' }, t('journalBack')));
  }
}

export async function initHomeJournal() {
  const root = document.querySelector('[data-journal-teasers]');
  if (!root) return;
  try {
    const articles = await listArticles(3);
    root.replaceChildren(...articles.slice(0, 3).map(articleCard));
  } catch {
    root.replaceChildren(el('a', { class: 'text-link', href: '/journal.html' }, t('journalOpen')));
  }
}
