import { CONFIG } from '../config.js';
import { ALLERGENS, DIETS, CUISINES, SECTIONS } from '../catalog.js';
import { DEFAULT_ORDERING } from '../order-model.js';

export const CATALOG_COLLECTIONS = [
  'restaurants',
  'dishes',
  'categories',
  'chefs',
  'promos',
  'settings',
  'reviews',
  'articles',
];
export const PUBLIC_COLLECTIONS = [
  'restaurants',
  'dishes',
  'categories',
  'chefs',
  'reviews',
  'articles',
];
export const adminCatalogError = (code) =>
  Object.assign(new Error(code), { code: `admin/${code}` });
const fail = () => {
  throw adminCatalogError('validation');
};
const field = (name, type = 'text', extra = {}) => ({
  name,
  labelKey: `adminField${name.replace(/(^|\.)(\w)/g, (_, separator, letter) => letter.toUpperCase())}`,
  type,
  ...extra,
});
const options = (values, prefix) =>
  values.map((value) => ({
    value,
    labelKey: `${prefix}${value[0].toUpperCase()}${value.slice(1)}`,
  }));
const identity = [field('name', 'text', { required: true, max: 100 })];
export const EDITOR_FIELDS = Object.freeze({
  restaurants: [
    ...identity,
    field('active', 'checkbox'),
    field('stars', 'number', { min: 1, max: 3 }),
    field('cuisine', 'select', { options: options(CUISINES, 'cuisine') }),
    field('priceLevel', 'number', { min: 1, max: 3 }),
    field('deliveryMinutes', 'number', { min: 10, max: 180 }),
    field('deliveryFee', 'number', { min: 0, max: 50000 }),
    field('minOrder', 'number', { min: 0, max: 1000000 }),
    field('district', 'text', { max: 100 }),
    field('motto', 'text', { max: 200 }),
    field('story', 'textarea', { max: 4000 }),
    field('chefId', 'text', { max: 80 }),
    field('cover', 'image', { publicIdField: 'coverPublicId' }),
    field('videoCover', 'text'),
    field('gallery', 'lines'),
    field('workingHours.open', 'time'),
    field('workingHours.close', 'time'),
    field('yearFounded', 'number', { min: 1900, max: 2100 }),
    field('starYear', 'number', { min: 1900, max: 2100 }),
    field('acceptsReservations', 'checkbox'),
    field('acceptsChefHome', 'checkbox'),
    field('tablesPerSlot', 'number', { min: 0, max: 100 }),
    field('reservationDepositPercent', 'number', { min: 0, max: 100 }),
    field('order', 'number', { min: 0, max: 10000 }),
  ],
  dishes: [
    field('restaurantId', 'text', { required: true, max: 80 }),
    ...identity,
    field('section', 'select', { options: options(SECTIONS, 'section') }),
    field('price', 'number', { required: true, min: 1, max: 1000000 }),
    field('weight', 'number', { min: 1, max: 10000 }),
    field('description', 'textarea', { max: 2000 }),
    field('ingredients', 'lines'),
    field('finish', 'textarea', { max: 1000 }),
    field('allergensReviewed', 'checkbox'),
    field('allergens', 'multi', { options: options(ALLERGENS, 'allergen') }),
    field('dietary', 'multi', { options: options(DIETS, 'diet') }),
    field('seasons', 'multi', {
      options: options(['winter', 'spring', 'summer', 'autumn'], 'season'),
    }),
    field('available', 'checkbox'),
    field('dailyLimit', 'number', { min: 0, max: 10000 }),
    field('soldToday', 'number', { readOnly: true, min: 0, max: 10000 }),
    field('isSignature', 'checkbox'),
    field('isTastingMenu', 'checkbox'),
    field('alcohol', 'checkbox'),
    field('image', 'image', { publicIdField: 'imagePublicId' }),
    ...['kcal', 'protein', 'fat', 'carbs'].map((key) =>
      field(`nutrition.${key}`, 'number', { min: 0, max: 10000, step: 'any' }),
    ),
    field('cookTime', 'number', { min: 1, max: 180 }),
    field('options', 'options', { maxItems: 3 }),
    field('courses', 'courses', { maxItems: 9 }),
    field('pairingNotes', 'textarea', { max: 1000 }),
    field('tags', 'lines'),
    field('order', 'number', { min: 0, max: 10000 }),
  ],
  categories: [
    field('restaurantId', 'text', { required: true, max: 80 }),
    field('section', 'select', { options: options(SECTIONS, 'section') }),
    field('order', 'number', { min: 0, max: 10000 }),
    field('archived', 'checkbox'),
  ],
  chefs: [
    field('restaurantId', 'text', { required: true, max: 80 }),
    ...identity,
    field('bio', 'textarea', { max: 4000 }),
    field('quotes', 'lines'),
    field('photo', 'image', { publicIdField: 'photoPublicId' }),
    field('awards', 'lines'),
    field('gallery', 'lines'),
    field('signatureDishIds', 'lines'),
    field('archived', 'checkbox'),
  ],
  articles: [
    field('title', 'text', { required: true, max: 140 }),
    field('cover', 'image'),
    field('excerpt', 'textarea', { required: true, max: 280 }),
    field('body', 'textarea', { required: true, max: 12000 }),
    field('tags', 'lines'),
    field('author', 'text', { required: true, max: 100 }),
    field('readingMinutes', 'number', { min: 1, max: 30 }),
    field('publishedAt', 'datetime-local', { required: true }),
    field('status', 'select', { options: options(['draft', 'published'], 'articleStatus') }),
  ],
  promos: [
    field('active', 'checkbox'),
    field('percent', 'number', { required: true, min: 1, max: 50 }),
    field('maxDiscount', 'number', { min: 0, max: 1000000 }),
    field('minSubtotal', 'number', { min: 0, max: 1000000 }),
    field('startsAt', 'datetime-local', { required: true }),
    field('expiresAt', 'datetime-local', { required: true }),
  ],
  settings: [
    field('manualSeason', 'select', {
      options: options(['auto', 'winter', 'spring', 'summer', 'autumn'], 'seasonMode'),
    }),
    ...['south', 'north', 'west', 'east'].map((key) =>
      field(`zone.${key}`, 'number', {
        min: key === 'south' || key === 'north' ? -90 : -180,
        max: key === 'south' || key === 'north' ? 90 : 180,
        step: 'any',
      }),
    ),
    field('center.lat', 'number', { min: -90, max: 90, step: 'any' }),
    field('center.lng', 'number', { min: -180, max: 180, step: 'any' }),
    field('openMinute', 'number', { min: 0, max: 1380, step: 60 }),
    field('closeMinute', 'number', { min: 60, max: 1440, step: 60 }),
    field('candlePrice', 'number', { min: 0, max: 50000 }),
    field('alcoholEnabled', 'checkbox'),
    field('paymentMethods', 'multi', {
      options: [
        { value: 'cash', labelKey: 'paymentCash' },
        { value: 'terminal', labelKey: 'paymentTerminal' },
      ],
    }),
  ],
  reviews: [field('approved', 'checkbox')],
});
export function validateId(id, collection) {
  if (
    typeof id !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(id) ||
    (collection === 'promos' && !/^[A-Z0-9]{3,20}$/.test(id)) ||
    (collection === 'settings' && id !== 'ordering')
  )
    fail();
  return id;
}
export function validateImageUrl(input, cloudName = CONFIG.cloudinary.cloudName) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (!value || value.length > 600) fail();
  if (
    /^\/assets\/(img|icons)\/[a-zA-Z0-9_./-]+\.(svg|png|jpe?g|webp|avif)$/i.test(value) &&
    !value.includes('..') &&
    !value.includes('//')
  )
    return value;
  if (!/^[a-zA-Z0-9_-]{1,50}$/.test(cloudName)) fail();
  let url;
  try {
    url = new URL(value);
  } catch {
    fail();
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'res.cloudinary.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !url.pathname.startsWith(`/${cloudName}/image/upload/`) ||
    url.pathname.includes('..') ||
    !/^\/[a-zA-Z0-9_./,-]+$/.test(url.pathname) ||
    !/\.(webp|png|jpe?g|avif)$/i.test(url.pathname)
  )
    fail();
  return url.href;
}
const text = (value, minimum, maximum) => {
  if (
    typeof value !== 'string' ||
    value.trim().length < minimum ||
    value.trim().length > maximum ||
    [...value].some(
      (character) => /\p{Cc}/u.test(character) && !['\n', '\r', '\t'].includes(character),
    )
  )
    fail();
  return value.trim();
};
const number = (value, min, max, integer = true) => {
  const result = typeof value === 'number' ? value : Number(value);
  if (
    !Number.isFinite(result) ||
    (integer && !Number.isSafeInteger(result)) ||
    result < min ||
    result > max
  )
    fail();
  return result;
};
const bool = (value) => {
  if (typeof value !== 'boolean') fail();
  return value;
};
const list = (value, max = 30, itemMax = 200) => {
  const result =
    typeof value === 'string'
      ? value
          .split(/\r?\n/)
          .map((item) => item.trim())
          .filter(Boolean)
      : value;
  if (!Array.isArray(result) || result.length > max) fail();
  return result.map((item) => text(item, 1, itemMax));
};
const known = (value, values) => {
  const result = list(value, values.length, 40);
  if (new Set(result).size !== result.length || result.some((item) => !values.includes(item)))
    fail();
  return result;
};
const date = (value) => {
  const result = value?.toDate instanceof Function ? value.toDate() : new Date(value);
  if (!Number.isFinite(result.getTime())) fail();
  return result;
};
function imageList(value) {
  return list(value, 12, 600).map((url) => validateImageUrl(url));
}
function nested(input) {
  const result = { ...input };
  for (const key of Object.keys(result).filter((key) => key.includes('.'))) {
    const [parent, child, ...extra] = key.split('.');
    if (extra.length || !['nutrition', 'workingHours', 'zone', 'center'].includes(parent)) fail();
    result[parent] = { ...result[parent], [child]: result[key] };
    delete result[key];
  }
  return result;
}
export function newRecord(collection, restaurantId = '') {
  switch (collection) {
    case 'restaurants':
      return {
        name: '',
        slug: '',
        stars: 1,
        cuisine: 'european',
        priceLevel: 1,
        deliveryMinutes: 45,
        deliveryFee: 0,
        minOrder: 0,
        rating: 0,
        ratingCount: 0,
        yearFounded: 2026,
        starYear: 2026,
        motto: '',
        story: '',
        district: '',
        chefId: '',
        cover: '/assets/img/aurum-noir.svg',
        videoCover: null,
        gallery: [],
        workingHours: { open: '12:00', close: '22:00' },
        acceptsReservations: false,
        acceptsChefHome: false,
        tablesPerSlot: 0,
        reservationDepositPercent: 0,
        active: true,
        order: 0,
      };
    case 'dishes':
      return {
        restaurantId,
        name: '',
        section: 'mains',
        price: 1,
        weight: 100,
        description: '',
        ingredients: [],
        finish: '',
        allergensReviewed: false,
        allergens: [],
        dietary: [],
        seasons: ['winter', 'spring', 'summer', 'autumn'],
        isSignature: false,
        isTastingMenu: false,
        alcohol: false,
        image: '/assets/img/plate-1.svg',
        nutrition: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
        cookTime: 20,
        options: [],
        courses: [],
        pairingWineIds: [],
        pairingNotes: '',
        tags: [],
        available: true,
        dailyLimit: 30,
        soldToday: 0,
        rating: 0,
        ratingCount: 0,
        order: 0,
        createdAt: new Date().toISOString(),
      };
    case 'categories':
      return { restaurantId, section: 'mains', order: 0, archived: false };
    case 'chefs':
      return {
        restaurantId,
        name: '',
        bio: '',
        quotes: [],
        photo: '/assets/img/chef-silhouette.svg',
        awards: [],
        gallery: [],
        signatureDishIds: [],
        archived: false,
      };
    case 'articles':
      return {
        title: '',
        slug: '',
        cover: '/assets/img/aurum-noir.svg',
        excerpt: '',
        body: '',
        tags: [],
        author: '',
        readingMinutes: 4,
        publishedAt: new Date(),
        status: 'draft',
      };
    case 'promos':
      return {
        active: true,
        percent: 10,
        maxDiscount: 10000,
        minSubtotal: 20000,
        limitPerUser: 1,
        startsAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000 * 30),
      };
    case 'settings':
      return structuredClone(DEFAULT_ORDERING);
    case 'reviews':
      return { approved: false };
    default:
      fail();
  }
}
export function normalizeCatalogRecord(collection, id, input) {
  if (!CATALOG_COLLECTIONS.includes(collection)) fail();
  validateId(id, collection);
  const values = nested(input),
    defaults = newRecord(collection, values.restaurantId || '');
  delete values.id;
  delete values.updatedAt;
  delete values.lastOperationId;
  if (collection === 'reviews') return { approved: bool(values.approved) };
  const allowed = new Set([
    ...Object.keys(defaults),
    ...({ restaurants: ['coverPublicId'], dishes: ['imagePublicId'], chefs: ['photoPublicId'] }[
      collection
    ] || []),
  ]);
  if (Object.keys(values).some((key) => !allowed.has(key))) fail();
  const result = { ...defaults, ...values };
  for (const name of [
    'name',
    'motto',
    'story',
    'district',
    'bio',
    'description',
    'finish',
    'pairingNotes',
  ])
    if (name in result)
      result[name] = text(
        result[name],
        name === 'name' ? 2 : 0,
        ['story', 'bio'].includes(name)
          ? 4000
          : ['description'].includes(name)
            ? 2000
            : name === 'name'
              ? 100
              : name === 'motto'
                ? 200
                : name === 'district'
                  ? 100
                  : 1000,
      );
  for (const key of ['restaurantId', 'chefId'])
    if (key in result) {
      result[key] = text(result[key], key === 'chefId' ? 0 : 1, 80);
      if (result[key] && !/^[\w-]+$/.test(result[key])) fail();
    }
  const integers = {
    stars: [1, 3],
    priceLevel: [1, 3],
    deliveryMinutes: [10, 180],
    deliveryFee: [0, 50000],
    minOrder: [0, 1000000],
    ratingCount: [0, 100000000],
    yearFounded: [1900, 2100],
    starYear: [1900, 2100],
    tablesPerSlot: [0, 100],
    reservationDepositPercent: [0, 100],
    order: [0, 10000],
    price: [1, 1000000],
    weight: [1, 10000],
    cookTime: [1, 180],
    dailyLimit: [0, 10000],
    soldToday: [0, 10000],
    percent: [1, 50],
    maxDiscount: [0, 1000000],
    minSubtotal: [0, 1000000],
    candlePrice: [0, 50000],
  };
  for (const [key, [min, max]] of Object.entries(integers))
    if (key in result) result[key] = number(result[key], min, max);
  if ('rating' in result) result.rating = number(result.rating, 0, 5, false);
  for (const key of [
    'active',
    'available',
    'isSignature',
    'isTastingMenu',
    'alcohol',
    'acceptsReservations',
    'acceptsChefHome',
    'archived',
    'alcoholEnabled',
  ])
    if (key in result) result[key] = bool(result[key]);
  for (const key of ['cover', 'image', 'photo'])
    if (key in result) result[key] = validateImageUrl(result[key]);
  for (const key of ['coverPublicId', 'imagePublicId', 'photoPublicId'])
    if (key in result) {
      result[key] = text(result[key], 0, 200);
      if (result[key] && !/^[\w/-]+$/.test(result[key])) fail();
    }
  if ('gallery' in result) result.gallery = imageList(result.gallery);
  if ('cuisine' in result && !CUISINES.includes(result.cuisine)) fail();
  if ('section' in result && !SECTIONS.includes(result.section)) fail();
  if (collection === 'categories' && id !== `${result.restaurantId}-${result.section}`) fail();
  if (collection === 'restaurants') {
    result.slug = id;
    if (result.videoCover !== null && result.videoCover !== '') {
      if (
        typeof result.videoCover !== 'string' ||
        !/^\/assets\/video\/[\w/-]+\.(webm|mp4)$/.test(result.videoCover) ||
        result.videoCover.includes('..')
      )
        fail();
    } else result.videoCover = null;
    if (
      !result.workingHours ||
      Object.keys(result.workingHours).some((key) => !['open', 'close'].includes(key)) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(result.workingHours.open) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(result.workingHours.close) ||
      result.workingHours.open >= result.workingHours.close
    )
      fail();
  }
  if (collection === 'dishes') {
    if (result.allergensReviewed !== true) fail();
    if (result.soldToday > result.dailyLimit) fail();
    result.ingredients = list(result.ingredients, 30, 120);
    result.allergens = known(result.allergens, ALLERGENS);
    result.dietary = known(result.dietary, DIETS);
    result.seasons = known(result.seasons, ['winter', 'spring', 'summer', 'autumn']);
    if (
      !result.nutrition ||
      Object.keys(result.nutrition).some(
        (key) => !['kcal', 'protein', 'fat', 'carbs'].includes(key),
      )
    )
      fail();
    result.nutrition = Object.fromEntries(
      ['kcal', 'protein', 'fat', 'carbs'].map((key) => [
        key,
        number(result.nutrition[key], 0, 10000, false),
      ]),
    );
    if (!Array.isArray(result.options) || result.options.length > 3) fail();
    result.options = result.options.map((option) => {
      if (!option || Object.keys(option).some((key) => !['id', 'name', 'price'].includes(key)))
        fail();
      return {
        id: validateId(option.id, 'options'),
        name: text(option.name, 1, 100),
        price: number(option.price, 0, 1000000),
      };
    });
    if (new Set(result.options.map((option) => option.id)).size !== result.options.length) fail();
    if (!Array.isArray(result.courses) || result.courses.length > 9) fail();
    result.courses = result.courses.map((course) => {
      if (!course || Object.keys(course).some((key) => !['name', 'minutes'].includes(key))) fail();
      return { name: text(course.name, 1, 120), minutes: number(course.minutes, 0, 240) };
    });
    result.tags = list(result.tags, 12, 40);
    result.pairingWineIds = list(result.pairingWineIds, 10, 80);
    for (const item of result.pairingWineIds) validateId(item, 'wines');
    result.createdAt = text(result.createdAt, 10, 40);
    if (!Number.isFinite(Date.parse(result.createdAt))) fail();
  }
  if (collection === 'chefs') {
    result.quotes = list(result.quotes, 10, 500);
    result.awards = list(result.awards, 20, 200);
    result.signatureDishIds = list(result.signatureDishIds, 12, 80);
    for (const item of result.signatureDishIds) validateId(item, 'dishes');
  }
  if (collection === 'articles') {
    result.title = text(result.title, 2, 140);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) fail();
    result.slug = id;
    result.cover = validateImageUrl(result.cover);
    result.excerpt = text(result.excerpt, 1, 280);
    result.body = text(result.body, 20, 12000);
    result.tags = list(result.tags, 8, 40);
    result.author = text(result.author, 2, 100);
    result.readingMinutes = number(result.readingMinutes, 1, 30);
    result.publishedAt = date(result.publishedAt);
    if (!['draft', 'published'].includes(result.status)) fail();
  }
  if (collection === 'promos') {
    result.startsAt = date(result.startsAt);
    result.expiresAt = date(result.expiresAt);
    if (result.startsAt >= result.expiresAt || result.limitPerUser !== 1) fail();
  }
  if (collection === 'settings') {
    if (
      !result.zone ||
      Object.keys(result.zone).some((key) => !['south', 'north', 'west', 'east'].includes(key)) ||
      !result.center ||
      Object.keys(result.center).some((key) => !['lat', 'lng'].includes(key))
    )
      fail();
    result.zone = {
      south: number(result.zone.south, -90, 90, false),
      north: number(result.zone.north, -90, 90, false),
      west: number(result.zone.west, -180, 180, false),
      east: number(result.zone.east, -180, 180, false),
    };
    result.center = {
      lat: number(result.center.lat, -90, 90, false),
      lng: number(result.center.lng, -180, 180, false),
    };
    if (
      result.zone.south >= result.zone.north ||
      result.zone.west >= result.zone.east ||
      result.center.lat < result.zone.south ||
      result.center.lat > result.zone.north ||
      result.center.lng < result.zone.west ||
      result.center.lng > result.zone.east
    )
      fail();
    result.openMinute = number(result.openMinute, 0, 1380);
    result.closeMinute = number(result.closeMinute, 60, 1440);
    if (
      result.openMinute % 60 ||
      result.closeMinute % 60 ||
      result.openMinute >= result.closeMinute ||
      result.utcOffsetMinutes !== 300 ||
      result.preorderDays !== 14 ||
      result.slotMinutes !== 60
    )
      fail();
    result.paymentMethods = known(result.paymentMethods, ['cash', 'terminal']);
    result.manualSeason = known(
      [result.manualSeason],
      ['auto', 'winter', 'spring', 'summer', 'autumn'],
    )[0];
    if (!result.paymentMethods.length) fail();
  }
  return result;
}
