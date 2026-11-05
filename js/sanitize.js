const PURIFY_URL = 'https://cdn.jsdelivr.net/npm/dompurify@3.4.17/dist/purify.es.mjs';
let purifierPromise;

export function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character],
  );
}

export function sanitizeWith(purifier, markup) {
  const fragment = purifier.sanitize(String(markup), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['p', 'h2', 'h3', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'blockquote', 'br'],
    ALLOWED_ATTR: ['href', 'title'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
  });
  for (const link of fragment.querySelectorAll('a')) {
    const href = link.getAttribute('href') || '';
    if (!/^(https?:\/\/|\/(?!\/)|#)/i.test(href)) link.removeAttribute('href');
    if (/^https?:\/\//i.test(href)) {
      link.setAttribute('rel', 'noopener noreferrer');
      link.setAttribute('target', '_blank');
    }
  }
  return fragment;
}

export async function sanitizeHtml(markup) {
  if (!purifierPromise)
    purifierPromise = import(PURIFY_URL)
      .then((module) => module.default)
      .catch((error) => {
        purifierPromise = undefined;
        throw error;
      });
  return sanitizeWith(await purifierPromise, markup);
}
