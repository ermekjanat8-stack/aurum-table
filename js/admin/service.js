import { getFirebase } from '../firebase-config.js';
import { confirmPayment as confirmManualPayment, refund as createRefund } from '../payments.js';
import { hydrateOrder } from '../order-model.js';
import {
  ACTIVE_STATUSES,
  STAFF_ROLES,
  adminError,
  dayKey,
  emptyStats,
  nextStats,
  transitionAllowed,
  validateConfirmation,
} from './order-model.js';

const supported = ['orders', 'users', 'auditLog', 'reviews'];
export function createAdminService(getContext = getFirebase) {
  async function context() {
    const value = await getContext(),
      user = value.auth.currentUser;
    if (!user) throw adminError('forbidden');
    const snapshot = await value.dbSdk.getDocFromServer(
      value.dbSdk.doc(value.db, 'users', user.uid),
    );
    const profile = snapshot.exists() ? { ...snapshot.data(), uid: user.uid } : null;
    if (!profile || profile.blocked || !STAFF_ROLES.includes(profile.role))
      throw adminError('forbidden');
    return { ...value, user, profile };
  }
  function clauses(dbSdk, profile, collection, filters, pageSize, cursor) {
    if (
      !supported.includes(collection) ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 20
    )
      throw adminError('validation');
    const result = [];
    if (collection === 'orders') {
      if (filters.status) result.push(dbSdk.where('status', '==', filters.status));
      const restaurantId = profile.role === 'manager' ? profile.restaurantId : filters.restaurantId;
      const courierId = profile.role === 'courier' ? profile.uid : filters.courierId;
      if (restaurantId) result.push(dbSdk.where('restaurantId', '==', restaurantId));
      if (courierId) result.push(dbSdk.where('courierId', '==', courierId));
    } else if (collection === 'users') {
      if (profile.role === 'operator' && filters.role !== 'courier') throw adminError('forbidden');
      if (!['admin', 'operator'].includes(profile.role)) throw adminError('forbidden');
      if (filters.role) result.push(dbSdk.where('role', '==', filters.role));
      if (typeof filters.blocked === 'boolean')
        result.push(dbSdk.where('blocked', '==', filters.blocked));
    } else if (profile.role !== 'admin') throw adminError('forbidden');
    if (collection === 'reviews' && filters.restaurantId)
      result.push(dbSdk.where('restaurantId', '==', filters.restaurantId));
    result.push(dbSdk.orderBy(dbSdk.documentId()));
    if (cursor) result.push(dbSdk.startAfter(cursor));
    result.push(dbSdk.limit(pageSize));
    return result;
  }
  const page = (snapshot) => ({
    items: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })),
    cursor: snapshot.docs.at(-1) || null,
    hasMore: snapshot.size === 20,
  });
  function audit(dbSdk, profile, operationId, action, target, extra = {}) {
    return {
      actorId: profile.uid,
      action,
      target,
      operationId,
      createdAt: dbSdk.serverTimestamp(),
      ...extra,
    };
  }
  async function mutateOrder(id, action, change) {
    const { db, dbSdk, profile } = await context(),
      operationId = crypto.randomUUID();
    return dbSdk.runTransaction(db, async (transaction) => {
      const ref = dbSdk.doc(db, 'orders', id),
        snapshot = await transaction.get(ref);
      if (!snapshot.exists()) throw adminError('validation');
      const order = { ...snapshot.data(), id };
      const { auditFields = {}, ...patch } = await change({
        transaction,
        order,
        profile,
        db,
        dbSdk,
        operationId,
      });
      transaction.update(ref, {
        ...patch,
        lastOperationId: operationId,
        updatedAt: dbSdk.serverTimestamp(),
      });
      transaction.set(
        dbSdk.doc(db, 'auditLog', operationId),
        audit(dbSdk, profile, operationId, action, `orders/${id}`, auditFields),
      );
      return { ...order, ...patch };
    });
  }
  return {
    async session() {
      const { user, profile } = await context();
      return { user, profile };
    },
    async list({ collection, cursor = null, filters = {}, pageSize = 20 }) {
      const { db, dbSdk, profile } = await context();
      if (collection === 'users' && filters.role === 'courier') {
        if (!['admin', 'operator'].includes(profile.role)) throw adminError('forbidden');
        if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 20)
          throw adminError('validation');
        const constraints = [dbSdk.orderBy(dbSdk.documentId()), dbSdk.limit(pageSize)];
        if (cursor) constraints.push(dbSdk.startAfter(cursor));
        const snapshot = await dbSdk.getDocsFromServer(
          dbSdk.query(dbSdk.collection(db, 'staffDirectory'), ...constraints),
        );
        const result = page(snapshot);
        return {
          ...result,
          items: result.items.map((item) => ({ ...item, role: 'courier', blocked: !item.active })),
          hasMore: snapshot.size === pageSize,
        };
      }
      const snapshot = await dbSdk.getDocsFromServer(
        dbSdk.query(
          dbSdk.collection(db, collection),
          ...clauses(dbSdk, profile, collection, filters, pageSize, cursor),
        ),
      );
      return { ...page(snapshot), hasMore: snapshot.size === pageSize };
    },
    async exportDatabase() {
      const { db, dbSdk, profile } = await context();
      if (profile.role !== 'admin') throw adminError('forbidden');
      const collections = [
        'articles',
        'categories',
        'chefs',
        'dishes',
        'membershipRequests',
        'orders',
        'payments',
        'promos',
        'reservations',
        'restaurants',
        'reviews',
        'stats',
        'auditLog',
        'staffDirectory',
        'users',
      ];
      const output = { exportedAt: new Date().toISOString(), truncated: false, collections: {} };
      let count = 0;
      for (const name of collections) {
        const records = [];
        let cursor = null;
        while (count < 400) {
          const constraints = [dbSdk.orderBy(dbSdk.documentId()), dbSdk.limit(50)];
          if (cursor) constraints.push(dbSdk.startAfter(cursor));
          const snapshot = await dbSdk.getDocsFromServer(
            dbSdk.query(dbSdk.collection(db, name), ...constraints),
          );
          records.push(...snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
          count += snapshot.size;
          if (snapshot.size < 50) break;
          cursor = snapshot.docs.at(-1);
        }
        output.collections[name] = records;
        if (count >= 400) {
          output.truncated = true;
          break;
        }
      }
      return output;
    },
    async runMaintenance() {
      const { db, dbSdk, profile } = await context();
      if (!['admin', 'operator', 'manager'].includes(profile.role)) throw adminError('forbidden');
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      const constraints = [dbSdk.where('status', '==', 'new')];
      if (profile.role === 'manager')
        constraints.unshift(dbSdk.where('restaurantId', '==', profile.restaurantId));
      constraints.push(dbSdk.orderBy('createdAt'), dbSdk.limit(50));
      const snapshot = await dbSdk.getDocsFromServer(
        dbSdk.query(dbSdk.collection(db, 'orders'), ...constraints),
      );
      let cancelled = 0;
      for (const item of snapshot.docs) {
        const createdAt = item.data().createdAt?.toMillis?.();
        if (createdAt && createdAt < cutoff) {
          await this.transition({
            id: item.id,
            expectedStatus: 'new',
            status: 'cancelled',
            reason: 'Автообслуживание: заказ не подтверждён 24 часа',
          });
          cancelled++;
        }
      }
      const reservationConstraints = [dbSdk.where('status', '==', 'confirmed')];
      if (profile.role === 'manager')
        reservationConstraints.unshift(dbSdk.where('restaurantId', '==', profile.restaurantId));
      reservationConstraints.push(dbSdk.orderBy('startsAt'), dbSdk.limit(50));
      const reservations = await dbSdk.getDocsFromServer(
        dbSdk.query(dbSdk.collection(db, 'reservations'), ...reservationConstraints),
      );
      let markedNoShow = 0;
      for (const reservation of reservations.docs) {
        if (reservation.data().startsAt.toMillis() >= Date.now()) continue;
        const operationId = crypto.randomUUID();
        await dbSdk.runTransaction(db, async (transaction) => {
          const reference = dbSdk.doc(db, 'reservations', reservation.id);
          const current = await transaction.get(reference);
          if (
            !current.exists() ||
            current.data().status !== 'confirmed' ||
            current.data().startsAt.toMillis() >= Date.now()
          )
            return;
          transaction.update(reference, {
            status: 'no_show',
            lastOperationId: operationId,
            updatedAt: dbSdk.serverTimestamp(),
          });
          transaction.set(
            dbSdk.doc(db, 'auditLog', operationId),
            audit(
              dbSdk,
              profile,
              operationId,
              'reservation.status',
              `reservations/${reservation.id}`,
              {
                status: 'no_show',
              },
            ),
          );
          markedNoShow++;
        });
      }
      return { cancelled, markedNoShow, checked: snapshot.size + reservations.size };
    },
    watchActive(filters, next, error) {
      let stop = () => {},
        closed = false;
      context()
        .then(({ db, dbSdk, profile }) => {
          if (closed) return;
          const selected = { ...filters, status: filters.status || 'new' };
          if (!ACTIVE_STATUSES.includes(selected.status)) throw adminError('validation');
          stop = dbSdk.onSnapshot(
            dbSdk.query(
              dbSdk.collection(db, 'orders'),
              ...clauses(dbSdk, profile, 'orders', selected, 20, null),
            ),
            (snapshot) => {
              if (!closed) next(page(snapshot));
            },
            (failure) => {
              if (!closed) error(failure);
            },
          );
        })
        .catch((failure) => {
          if (!closed) error(failure);
        });
      return () => {
        closed = true;
        stop();
      };
    },
    async details(id) {
      const { db, dbSdk } = await context();
      const [core, privateData] = await Promise.all([
        dbSdk.getDocFromServer(dbSdk.doc(db, 'orders', id)),
        dbSdk.getDocFromServer(dbSdk.doc(db, 'orders', id, 'details', 'private')),
      ]);
      if (!core.exists() || !privateData.exists()) throw adminError('validation');
      return { id, ...hydrateOrder(core.data(), privateData.data()) };
    },
    async transition({ id, expectedStatus, status, reason = '' }) {
      const { db, dbSdk, profile } = await context(),
        operationId = crypto.randomUUID(),
        day = dayKey();
      const attempt = (closedOwner = false) =>
        dbSdk.runTransaction(db, async (transaction) => {
          const ref = dbSdk.doc(db, 'orders', id),
            snapshot = await transaction.get(ref);
          if (!snapshot.exists()) throw adminError('validation');
          const order = { ...snapshot.data(), id };
          if (order.status !== expectedStatus) throw adminError('stale');
          if (!transitionAllowed(profile, order, status)) throw adminError('forbidden');
          if (status === 'cancelled' && (reason.trim().length < 3 || reason.trim().length > 300))
            throw adminError('validation');
          if (status === 'on_way' && !order.courierId) throw adminError('validation');
          if (status === 'delivered' && order.paymentStatus !== 'paid') throw adminError('unpaid');
          const statsRef = dbSdk.doc(db, 'stats', `daily_${day}`);
          let bonus = 0,
            ownerRef;
          const dishes = [],
            restaurants = [];
          if (order.status === 'new' && status === 'preparing') {
            const policy = await transaction.get(dbSdk.doc(db, 'settings', 'ordering')),
              details = await transaction.get(dbSdk.doc(db, 'orders', id, 'details', 'private'));
            for (const line of order.items) {
              const item = await transaction.get(dbSdk.doc(db, 'dishes', line.dishId));
              if (!item.exists()) throw adminError('stock');
              dishes.push({ ...item.data(), id: item.id });
            }
            for (const restaurantId of order.restaurantIds) {
              const item = await transaction.get(dbSdk.doc(db, 'restaurants', restaurantId));
              if (!item.exists()) throw adminError('stock');
              restaurants.push({ ...item.data(), id: item.id });
            }
            validateConfirmation(order, dishes, restaurants, policy.data(), details.data());
          }
          if (status === 'delivered') {
            ownerRef = dbSdk.doc(db, 'users', order.userId);
            bonus = closedOwner ? 0 : Math.floor(order.total / 100);
          }
          const patch = {
            status,
            statsDay: day,
            lastOperationId: operationId,
            updatedAt: dbSdk.serverTimestamp(),
          };
          if (status === 'preparing') patch.confirmedAt = dbSdk.serverTimestamp();
          if (status === 'cancelled') patch.cancelReason = reason.trim();
          if (status === 'delivered') {
            patch.deliveredAt = dbSdk.serverTimestamp();
            patch.bonusAwarded = bonus;
          }
          for (const dish of dishes)
            transaction.update(dbSdk.doc(db, 'dishes', dish.id), {
              soldToday:
                dish.soldToday + order.items.find((line) => line.dishId === dish.id).quantity,
              lastOperationId: operationId,
              updatedAt: dbSdk.serverTimestamp(),
            });
          if (dishes.length)
            transaction.set(dbSdk.doc(db, 'settings', 'catalogVersion'), {
              version: operationId,
              lastOperationId: operationId,
              updatedAt: dbSdk.serverTimestamp(),
            });
          if (status === 'delivered' && bonus)
            transaction.update(ownerRef, {
              bonusPoints: dbSdk.increment(bonus),
              lastOperationId: operationId,
              updatedAt: dbSdk.serverTimestamp(),
            });
          const delta = nextStats(emptyStats(day), order, status, bonus);
          const totals = {};
          for (const key of ['confirmed', 'delivered', 'cancelled', 'revenue', 'bonusPoints'])
            totals[key] = dbSdk.increment(delta[key]);
          transaction.set(
            statsRef,
            { ...totals, day, lastOperationId: operationId, updatedAt: dbSdk.serverTimestamp() },
            { merge: true },
          );
          transaction.update(ref, patch);
          transaction.set(
            dbSdk.doc(db, 'auditLog', operationId),
            audit(dbSdk, profile, operationId, 'order.transition', `orders/${id}`, {
              fromStatus: order.status,
              toStatus: status,
              day,
            }),
          );
          return { ...order, ...patch };
        });
      try {
        return await attempt();
      } catch (error) {
        // Закрытый профиль скрыт от диспетчера; нулевая попытка разрешается Rules только ему.
        if (status === 'delivered' && error.code === 'permission-denied') return attempt(true);
        throw error;
      }
    },
    confirmPayment({ id, amount }) {
      return mutateOrder(
        id,
        'order.payment',
        async ({ transaction, order, profile, db, dbSdk, operationId }) => {
          if (!['admin', 'operator'].includes(profile.role)) throw adminError('forbidden');
          if (
            order.paymentStatus !== 'unpaid' ||
            ['cancelled', 'delivered'].includes(order.status) ||
            Number(amount) !== order.total
          )
            throw adminError('validation');
          const details = await transaction.get(dbSdk.doc(db, 'orders', id, 'details', 'private'));
          if (!['cash', 'terminal'].includes(details.data().paymentMethod))
            throw adminError('validation');
          const payment = confirmManualPayment(
            {
              provider: 'manual',
              method: details.data().paymentMethod,
              orderId: id,
              amount: order.total,
              status: 'pending',
            },
            { role: profile.role, amount: Number(amount) },
          );
          transaction.set(dbSdk.doc(db, 'payments', operationId), {
            orderId: id,
            userId: order.userId,
            amount: Number(amount),
            kind: payment.status === 'paid' ? 'received' : payment.status,
            method: details.data().paymentMethod,
            createdAt: dbSdk.serverTimestamp(),
            actorId: profile.uid,
            operationId,
          });
          return { paymentStatus: payment.status };
        },
      );
    },
    refundPayment({ id, amount, reason }) {
      return mutateOrder(id, 'order.refund', async ({ order, profile }) => {
        const payment = createRefund(
          { provider: 'manual', orderId: id, amount: order.total, status: order.paymentStatus },
          { role: profile.role, amount: Number(amount), reason },
        );
        return {
          paymentStatus: 'refunded',
          auditFields: { amount: Number(amount), reason: payment.reason },
        };
      });
    },
    assignCourier({ id, courierId }) {
      return mutateOrder(id, 'order.assign', async ({ transaction, order, profile, db, dbSdk }) => {
        if (
          !['admin', 'operator'].includes(profile.role) ||
          !ACTIVE_STATUSES.includes(order.status)
        )
          throw adminError('forbidden');
        const courier = await transaction.get(dbSdk.doc(db, 'staffDirectory', courierId));
        if (!courier.exists() || !courier.data().active) throw adminError('validation');
        return { courierId, courierCoords: null };
      });
    },
    updateCoordinates({ id, lat, lng }) {
      return mutateOrder(id, 'order.coordinates', async ({ order, profile, dbSdk }) => {
        if (
          order.status !== 'on_way' ||
          !(
            (profile.role === 'courier' && order.courierId === profile.uid) ||
            ['admin', 'operator'].includes(profile.role)
          )
        )
          throw adminError('forbidden');
        if (
          !Number.isFinite(Number(lat)) ||
          !Number.isFinite(Number(lng)) ||
          Math.abs(Number(lat)) > 90 ||
          Math.abs(Number(lng)) > 180
        )
          throw adminError('validation');
        if (order.coordsUpdatedAt && Date.now() - order.coordsUpdatedAt.toMillis() < 20000)
          throw adminError('coordinate-rate');
        return {
          courierCoords: { lat: Number(lat), lng: Number(lng) },
          coordsUpdatedAt: dbSdk.serverTimestamp(),
        };
      });
    },
    async setBlocked({ uid, blocked }) {
      const { db, dbSdk, profile } = await context(),
        operationId = crypto.randomUUID();
      if (profile.role !== 'admin' || uid === profile.uid || typeof blocked !== 'boolean')
        throw adminError('forbidden');
      return dbSdk.runTransaction(db, async (transaction) => {
        const ref = dbSdk.doc(db, 'users', uid),
          snapshot = await transaction.get(ref);
        if (!snapshot.exists() || snapshot.data().role !== 'customer' || snapshot.data().closedAt)
          throw adminError('forbidden');
        transaction.update(ref, {
          blocked,
          lastOperationId: operationId,
          updatedAt: dbSdk.serverTimestamp(),
        });
        transaction.set(
          dbSdk.doc(db, 'auditLog', operationId),
          audit(dbSdk, profile, operationId, 'user.block', `users/${uid}`),
        );
      });
    },
    async saveCourier({ uid, name, phone, active }) {
      const { db, dbSdk, profile } = await context(),
        operationId = crypto.randomUUID();
      if (
        profile.role !== 'admin' ||
        !uid ||
        name.trim().length < 2 ||
        name.trim().length > 80 ||
        !/^\+7\d{10}$/.test(phone) ||
        typeof active !== 'boolean'
      )
        throw adminError('validation');
      const batch = dbSdk.writeBatch(db);
      batch.set(dbSdk.doc(db, 'staffDirectory', uid), {
        uid,
        name: name.trim(),
        phone,
        active,
        lastOperationId: operationId,
        updatedAt: dbSdk.serverTimestamp(),
      });
      batch.set(
        dbSdk.doc(db, 'auditLog', operationId),
        audit(dbSdk, profile, operationId, 'courier.save', `staffDirectory/${uid}`),
      );
      await batch.commit();
    },
    async dashboard({ days = 7 } = {}) {
      const { db, dbSdk, profile } = await context();
      if (profile.role !== 'admin' || ![7, 30].includes(days)) throw adminError('forbidden');
      const today = dayKey(),
        from = dayKey(Date.now() - (days - 1) * 86400000);
      const snapshot = await dbSdk.getDocsFromServer(
        dbSdk.query(
          dbSdk.collection(db, 'stats'),
          dbSdk.where('day', '>=', from),
          dbSdk.where('day', '<=', today),
          dbSdk.orderBy('day'),
          dbSdk.limit(days),
        ),
      );
      const items = snapshot.docs.map((item) => item.data()),
        totals = emptyStats(today);
      for (const item of items)
        for (const key of ['confirmed', 'delivered', 'cancelled', 'revenue', 'bonusPoints'])
          totals[key] += item[key];
      return { items, totals };
    },
    async messages(id, cursor = null) {
      const { db, dbSdk } = await context();
      const constraints = [dbSdk.orderBy('createdAt', 'desc'), dbSdk.limit(20)];
      if (cursor) constraints.push(dbSdk.startAfter(cursor));
      return page(
        await dbSdk.getDocsFromServer(
          dbSdk.query(dbSdk.collection(db, 'orders', id, 'messages'), ...constraints),
        ),
      );
    },
    async sendMessage(id, text) {
      const { db, dbSdk, profile } = await context();
      if (
        !['admin', 'operator'].includes(profile.role) ||
        !text.trim() ||
        text.trim().length > 1000
      )
        throw adminError('validation');
      const operationId = crypto.randomUUID(),
        message = dbSdk.doc(dbSdk.collection(db, 'orders', id, 'messages')),
        batch = dbSdk.writeBatch(db);
      batch.set(message, {
        userId: profile.uid,
        senderType: 'staff',
        text: text.trim(),
        createdAt: dbSdk.serverTimestamp(),
        lastOperationId: operationId,
      });
      batch.set(
        dbSdk.doc(db, 'auditLog', operationId),
        audit(dbSdk, profile, operationId, 'order.message', `orders/${id}`, {
          messageId: message.id,
        }),
      );
      await batch.commit();
    },
  };
}
export const adminService = createAdminService();
