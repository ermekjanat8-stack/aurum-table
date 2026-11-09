import { getFirebase } from '../firebase-config.js';
import {
  CATALOG_COLLECTIONS,
  PUBLIC_COLLECTIONS,
  normalizeCatalogRecord,
  validateId,
  adminCatalogError,
} from './catalog-model.js';

const revision = (value) =>
  value?.toMillis instanceof Function
    ? value.toMillis()
    : value?.seconds !== undefined
      ? value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1000000)
      : (value ?? null);
export function createCatalogService(getContext = getFirebase) {
  async function context(collection, write = false) {
    if (!CATALOG_COLLECTIONS.includes(collection)) throw adminCatalogError('validation');
    const value = await getContext(),
      user = value.auth.currentUser;
    if (!user) throw adminCatalogError('forbidden');
    const snapshot = await value.dbSdk.getDocFromServer(
      value.dbSdk.doc(value.db, 'users', user.uid),
    );
    const profile = snapshot.exists() ? snapshot.data() : null;
    if (
      !profile ||
      profile.blocked ||
      !['admin', 'manager'].includes(profile.role) ||
      (profile.role === 'manager' &&
        (!['restaurants', 'dishes', 'categories', 'chefs'].includes(collection) ||
          (write && !['dishes', 'categories'].includes(collection))))
    )
      throw adminCatalogError('forbidden');
    return { ...value, uid: user.uid, profile };
  }
  function permitted(profile, collection, data, id) {
    if (
      profile.role === 'manager' &&
      (collection === 'restaurants'
        ? id !== profile.restaurantId
        : data.restaurantId !== profile.restaurantId)
    )
      throw adminCatalogError('forbidden');
  }
  return {
    async list(
      collection,
      { cursor = null, pageSize = 20, restaurantId = null, search = '' } = {},
    ) {
      const { db, dbSdk, profile } = await context(collection);
      if (
        !Number.isInteger(pageSize) ||
        pageSize < 1 ||
        pageSize > 20 ||
        typeof search !== 'string' ||
        search.length > 100 ||
        /[\r\n\uf8ff]/u.test(search)
      )
        throw adminCatalogError('validation');
      if (collection === 'settings') {
        const item = await this.get('settings', 'ordering');
        return { items: item ? [item] : [], cursor: null, hasMore: false };
      }
      const clauses = [];
      if (profile.role === 'manager') {
        if (collection === 'restaurants')
          clauses.push(dbSdk.where(dbSdk.documentId(), '==', profile.restaurantId));
        else clauses.push(dbSdk.where('restaurantId', '==', profile.restaurantId));
      } else if (
        restaurantId &&
        ['dishes', 'categories', 'chefs', 'reviews'].includes(collection)
      ) {
        validateId(restaurantId, 'restaurants');
        clauses.push(dbSdk.where('restaurantId', '==', restaurantId));
      }
      const prefix = search.trim(),
        searchField = ['restaurants', 'dishes', 'chefs'].includes(collection)
          ? 'name'
          : collection === 'articles'
            ? 'title'
            : collection === 'categories'
              ? 'section'
              : dbSdk.documentId();
      if (prefix) {
        clauses.push(
          dbSdk.where(searchField, '>=', prefix),
          dbSdk.where(searchField, '<=', `${prefix}\uf8ff`),
          dbSdk.orderBy(searchField),
        );
        if (typeof searchField === 'string') clauses.push(dbSdk.orderBy(dbSdk.documentId()));
      } else clauses.push(dbSdk.orderBy(dbSdk.documentId()));
      if (cursor) clauses.push(dbSdk.startAfter(cursor));
      clauses.push(dbSdk.limit(pageSize));
      const snapshot = await dbSdk.getDocsFromServer(
        dbSdk.query(dbSdk.collection(db, collection), ...clauses),
      );
      return {
        items: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })),
        cursor: snapshot.docs.at(-1) || null,
        hasMore: snapshot.size === pageSize,
      };
    },
    async get(collection, id) {
      validateId(id, collection);
      const { db, dbSdk, profile } = await context(collection);
      const snapshot = await dbSdk.getDocFromServer(dbSdk.doc(db, collection, id));
      if (!snapshot.exists()) return null;
      permitted(profile, collection, snapshot.data(), id);
      return { ...snapshot.data(), id };
    },
    async save(
      collection,
      id,
      input,
      {
        expectedUpdatedAt = null,
        expectedVersion = null,
        createOnly = false,
        expectedExists,
        archive = false,
      } = {},
    ) {
      validateId(id, collection);
      const { db, dbSdk, profile, uid } = await context(collection, true);
      const normalized = normalizeCatalogRecord(collection, id, input),
        operationId = crypto.randomUUID();
      permitted(profile, collection, normalized, id);
      const outcome = await dbSdk.runTransaction(db, async (transaction) => {
        const reference = dbSdk.doc(db, collection, id),
          current = await transaction.get(reference);
        if (current.exists() && createOnly) return { ...current.data(), id, skipped: true };
        if (expectedExists === false && current.exists()) throw adminCatalogError('conflict');
        if (expectedExists === true && !current.exists()) throw adminCatalogError('not-found');
        if (current.exists()) {
          permitted(profile, collection, current.data(), id);
          if (revision(current.data().updatedAt) !== revision(expectedUpdatedAt))
            throw adminCatalogError('conflict');
          if (
            ['dishes', 'categories', 'chefs'].includes(collection) &&
            current.data().restaurantId !== normalized.restaurantId
          )
            throw adminCatalogError('forbidden');
          if (
            collection === 'dishes' &&
            (current.data().soldToday !== normalized.soldToday ||
              current.data().rating !== normalized.rating ||
              current.data().ratingCount !== normalized.ratingCount ||
              current.data().createdAt !== normalized.createdAt)
          )
            throw adminCatalogError('forbidden');
          if (
            collection === 'restaurants' &&
            (current.data().rating !== normalized.rating ||
              current.data().ratingCount !== normalized.ratingCount)
          )
            throw adminCatalogError('forbidden');
        } else if (collection === 'reviews') throw adminCatalogError('not-found');
        else if (collection === 'dishes' && normalized.soldToday !== 0)
          throw adminCatalogError('validation');
        if (['dishes', 'categories', 'chefs'].includes(collection)) {
          const parent = await transaction.get(
            dbSdk.doc(db, 'restaurants', normalized.restaurantId),
          );
          if (!parent.exists()) throw adminCatalogError('not-found');
        }
        const publicChange = PUBLIC_COLLECTIONS.includes(collection);
        const versionRef = dbSdk.doc(db, 'settings', 'catalogVersion');
        if (publicChange && expectedVersion !== null) {
          const version = await transaction.get(versionRef);
          if (!version.exists() || String(version.data().version) !== String(expectedVersion))
            throw adminCatalogError('conflict');
        }
        if (!current.exists() && collection === 'settings' && id !== 'ordering')
          throw adminCatalogError('validation');
        const data =
          collection === 'reviews'
            ? { ...current.data(), approved: normalized.approved }
            : { ...normalized };
        data.updatedAt = dbSdk.serverTimestamp();
        data.lastOperationId = operationId;
        transaction.set(reference, data);
        transaction.set(dbSdk.doc(db, 'auditLog', operationId), {
          actorId: uid,
          action: archive ? 'catalog.archive' : 'catalog.save',
          target: `${collection}/${id}`,
          operationId,
          createdAt: dbSdk.serverTimestamp(),
        });
        if (publicChange)
          transaction.set(versionRef, {
            version: operationId,
            lastOperationId: operationId,
            updatedAt: dbSdk.serverTimestamp(),
          });
        return { ...data, id };
      });
      if (outcome.skipped) return outcome;
      const result = await dbSdk.getDocFromServer(dbSdk.doc(db, collection, id));
      return { ...result.data(), id };
    },
    async archive(collection, id, options = {}) {
      if (
        !['restaurants', 'dishes', 'categories', 'chefs', 'articles', 'promos'].includes(collection)
      )
        throw adminCatalogError('validation');
      const current = await this.get(collection, id);
      if (!current) throw adminCatalogError('not-found');
      const key =
        collection === 'dishes'
          ? 'available'
          : collection === 'articles'
            ? 'status'
            : ['restaurants', 'promos'].includes(collection)
              ? 'active'
              : 'archived';
      return this.save(
        collection,
        id,
        { ...current, [key]: collection === 'articles' ? 'draft' : key === 'archived' },
        {
          expectedUpdatedAt: current.updatedAt || null,
          ...options,
          expectedExists: true,
          archive: true,
        },
      );
    },
  };
}
export const catalogService = createCatalogService();
