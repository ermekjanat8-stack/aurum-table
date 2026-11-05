import { CONFIG } from './config.js';
import { CONSENT_VERSION, getFirebase } from './firebase-config.js';
import { normalizeName, normalizePhone } from './validators.js';

export function createDatabase(getContext = getFirebase) {
  return {
    async getUserProfile(uid) {
      const { db, dbSdk } = await getContext();
      const snapshot = await dbSdk.getDoc(dbSdk.doc(db, 'users', uid));
      return snapshot.exists() ? { ...snapshot.data(), id: snapshot.id } : null;
    },
    async ensureUserProfile(user, { name, phone, consent } = {}) {
      const { db, dbSdk } = await getContext();
      return dbSdk.runTransaction(db, async (transaction) => {
        const reference = dbSdk.doc(db, 'users', user.uid);
        const current = await transaction.get(reference);
        if (current.exists()) return { ...current.data(), id: current.id };
        if (!consent)
          throw Object.assign(new Error('Profile consent is required'), {
            code: 'app/consent-required',
          });
        const profile = {
          uid: user.uid,
          name: normalizeName(name),
          email: user.email,
          phone: normalizePhone(phone),
          role: 'customer',
          bonusPoints: 0,
          membershipTier: 'none',
          blocked: false,
          lang: CONFIG.defaultLanguage,
          addresses: [],
          favorites: [],
          dietaryRestrictions: [],
          createdAt: dbSdk.serverTimestamp(),
          updatedAt: dbSdk.serverTimestamp(),
          consent: { version: CONSENT_VERSION, acceptedAt: dbSdk.serverTimestamp() },
        };
        transaction.set(reference, profile);
        return profile;
      });
    },
    async updateOwnProfile(patch) {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser)
        throw Object.assign(new Error('Sign in required'), { code: 'auth/user-token-expired' });
      if (Object.keys(patch).some((key) => !['name', 'phone', 'lang'].includes(key)))
        throw new Error('Unsupported profile field');
      const normalized = { ...patch };
      if ('name' in normalized) normalized.name = normalizeName(normalized.name);
      if ('phone' in normalized) normalized.phone = normalizePhone(normalized.phone);
      await dbSdk.updateDoc(dbSdk.doc(db, 'users', auth.currentUser.uid), {
        ...normalized,
        updatedAt: dbSdk.serverTimestamp(),
      });
    },
    async readPage(
      collectionName,
      { constraints = [], cursor = null, pageSize = CONFIG.catalog.pageSize } = {},
    ) {
      if (
        ![
          'restaurants',
          'dishes',
          'categories',
          'wines',
          'articles',
          'chefs',
          'orders',
          'reservations',
          'notifications',
        ].includes(collectionName)
      )
        throw new Error('Unsupported list');
      if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50)
        throw new Error('Page size must be 1..50');
      const { db, dbSdk } = await getContext();
      const clauses = [...constraints];
      if (cursor) clauses.push(dbSdk.startAfter(cursor));
      clauses.push(dbSdk.limit(pageSize));
      const snapshot = await dbSdk.getDocs(
        dbSdk.query(dbSdk.collection(db, collectionName), ...clauses),
      );
      return {
        items: snapshot.docs.map((document) => ({ ...document.data(), id: document.id })),
        cursor: snapshot.docs.at(-1) || null,
        hasMore: snapshot.size === pageSize,
      };
    },
  };
}

export const database = createDatabase();
