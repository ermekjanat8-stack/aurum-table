import { getFirebase } from './firebase-config.js';
import { requireValidProfile, normalizeName, normalizePhone } from './validators.js';
import {
  ACCOUNT_LIMITS,
  ANONYMOUS_ADDRESS,
  accountError,
  repeatLines,
  savedAddress,
  validRestrictions,
} from './account-model.js';
import { hydrateOrder } from './order-model.js';

export function createAccountService(getContext = getFirebase) {
  async function context(expectedUid) {
    const value = await getContext();
    if (!value.auth.currentUser || (expectedUid && value.auth.currentUser.uid !== expectedUid))
      throw accountError('auth');
    return { ...value, uid: value.auth.currentUser.uid };
  }
  async function mutate(change) {
    const { uid, db, dbSdk } = await context();
    return dbSdk.runTransaction(db, async (transaction) => {
      const ref = dbSdk.doc(db, 'users', uid);
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists() || snapshot.data().blocked) throw accountError('auth');
      const patch = change(snapshot.data());
      transaction.update(ref, { ...patch, updatedAt: dbSdk.serverTimestamp() });
      return { ...snapshot.data(), ...patch };
    });
  }
  async function pageOrders(cursor, closing = false, expectedUid) {
    const { uid, db, dbSdk } = await context(expectedUid);
    const clauses = [
      dbSdk.where('userId', '==', uid),
      dbSdk.orderBy(closing ? dbSdk.documentId() : 'createdAt', closing ? 'asc' : 'desc'),
    ];
    if (cursor) clauses.push(dbSdk.startAfter(cursor));
    clauses.push(dbSdk.limit(ACCOUNT_LIMITS.pageSize));
    const snapshot = await dbSdk.getDocsFromServer(
      dbSdk.query(dbSdk.collection(db, 'orders'), ...clauses),
    );
    return {
      items: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })),
      cursor: snapshot.docs.at(-1) || null,
      hasMore: snapshot.size === ACCOUNT_LIMITS.pageSize,
    };
  }
  return {
    async policy() {
      const { db, dbSdk } = await context();
      const value = await dbSdk.getDocFromServer(dbSdk.doc(db, 'settings', 'ordering'));
      if (!value.exists()) throw accountError('validation');
      return value.data();
    },
    async profile() {
      const { uid, db, dbSdk } = await context();
      const snapshot = await dbSdk.getDocFromServer(dbSdk.doc(db, 'users', uid));
      if (!snapshot.exists()) throw accountError('auth');
      return snapshot.data();
    },
    saveProfile(input) {
      const name = normalizeName(input.name),
        phone = normalizePhone(input.phone);
      requireValidProfile({ name, phone, consent: true }, { withPassword: false });
      return mutate(() => ({ name, phone }));
    },
    saveRestrictions(values) {
      const dietaryRestrictions = validRestrictions(values);
      return mutate(() => ({ dietaryRestrictions }));
    },
    saveAddress(input) {
      const address = savedAddress(input);
      return mutate((profile) => {
        const addresses = [...profile.addresses],
          index = addresses.findIndex((value) => value.id === address.id);
        if (index < 0) addresses.push(address);
        else addresses[index] = address;
        if (addresses.length > ACCOUNT_LIMITS.addresses) throw accountError('address-limit');
        return { addresses };
      });
    },
    removeAddress(id) {
      return mutate((profile) => ({
        addresses: profile.addresses.filter((value) => value.id !== id),
      }));
    },
    defaultAddress(id) {
      return mutate((profile) => ({
        addresses: [
          ...profile.addresses.filter((value) => value.id === id),
          ...profile.addresses.filter((value) => value.id !== id),
        ],
      }));
    },
    toggleFavorite(key) {
      if (!/^(dish|restaurant):[\w-]{1,80}$/.test(key)) throw accountError('validation');
      return mutate((profile) => {
        const favorites = profile.favorites.includes(key)
          ? profile.favorites.filter((value) => value !== key)
          : [...profile.favorites, key];
        if (favorites.length > ACCOUNT_LIMITS.favorites) throw accountError('favorite-limit');
        return { favorites };
      });
    },
    orders: pageOrders,
    async repeat(order) {
      const { uid, db, dbSdk } = await context();
      if (order.userId !== uid) throw accountError('auth');
      const core = await dbSdk.getDocFromServer(dbSdk.doc(db, 'orders', order.id));
      if (!core.exists() || core.data().userId !== uid) throw accountError('auth');
      const details = await dbSdk.getDocFromServer(
        dbSdk.doc(db, 'orders', order.id, 'details', 'private'),
      );
      const saved = hydrateOrder(core.data(), details.data());
      const catalog = { dishes: [], restaurants: [] };
      for (const id of new Set(saved.items.map((line) => line.dishId))) {
        const item = await dbSdk.getDocFromServer(dbSdk.doc(db, 'dishes', id));
        if (!item.exists()) throw accountError('repeat-unavailable');
        catalog.dishes.push({ ...item.data(), id });
      }
      for (const id of new Set(catalog.dishes.map((dish) => dish.restaurantId))) {
        const item = await dbSdk.getDocFromServer(dbSdk.doc(db, 'restaurants', id));
        if (!item.exists()) throw accountError('repeat-unavailable');
        catalog.restaurants.push({ ...item.data(), id });
      }
      return { lines: repeatLines(saved, catalog), catalog };
    },
    async closeProfile(expectedUid) {
      const { uid, db, dbSdk } = await context(expectedUid);
      const profile = await this.profile();
      if (profile.closedAt) return;
      if (profile.role !== 'customer') throw accountError('staff');
      await dbSdk.updateDoc(dbSdk.doc(db, 'users', uid), {
        name: 'Удалённый пользователь',
        email: '',
        phone: '+70000000000',
        addresses: [],
        favorites: [],
        dietaryRestrictions: [],
        blocked: true,
        closedAt: dbSdk.serverTimestamp(),
        updatedAt: dbSdk.serverTimestamp(),
      });
    },
    async erasePersonalData(expectedUid) {
      const { uid, db, dbSdk } = await context(expectedUid);
      if (!(await this.profile()).closedAt) throw accountError('auth');
      // Каждая страница ограничена; после ошибки повтор безопасно продолжает очистку.
      let cursor = null,
        more;
      do {
        const page = await pageOrders(cursor, true, uid);
        for (const order of page.items) {
          const ref = dbSdk.doc(db, 'orders', order.id, 'details', 'private');
          const details = await dbSdk.getDocFromServer(ref);
          if (details.exists())
            await dbSdk.updateDoc(ref, {
              name: 'Удалённый пользователь',
              phone: '+70000000000',
              address: ANONYMOUS_ADDRESS,
              greetingCard: '',
              itemNotes: details.data().itemNotes.map(() => ''),
            });
          let messageCursor = null,
            hasMessages;
          do {
            const clauses = [dbSdk.orderBy(dbSdk.documentId()), dbSdk.limit(20)];
            if (messageCursor) clauses.push(dbSdk.startAfter(messageCursor));
            const messages = await dbSdk.getDocsFromServer(
              dbSdk.query(dbSdk.collection(db, 'orders', order.id, 'messages'), ...clauses),
            );
            if (messages.size) {
              const batch = dbSdk.writeBatch(db);
              for (const message of messages.docs) batch.delete(message.ref);
              await batch.commit();
            }
            messageCursor = messages.docs.at(-1);
            hasMessages = messages.size === 20;
          } while (hasMessages);
        }
        cursor = page.cursor;
        more = page.hasMore;
      } while (more);
      await dbSdk.deleteDoc(dbSdk.doc(db, 'carts', uid));
    },
  };
}
export const accountService = createAccountService();
