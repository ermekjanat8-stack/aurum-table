import { getFirebase } from './firebase-config.js';
import {
  calculateOrder,
  checkoutValues,
  cleanLines,
  lineKey,
  orderError,
  splitOrderPayload,
  hydrateOrder,
} from './order-model.js';
import { createAttemptLimiter } from './rate-limit.js';
import { createPayment } from './payments.js';

export async function requestFingerprint(lines, input, promoCode) {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ lines: cleanLines(lines), input, promoCode }),
  );
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, '0')).join('');
}
function publicPromo(snapshot, now = Date.now()) {
  if (!snapshot.exists()) throw orderError('promo');
  const value = snapshot.data();
  if (!value.active || value.startsAt.toMillis() > now || value.expiresAt.toMillis() <= now)
    throw orderError('promo');
  return value;
}
export function createOrderService(getContext = getFirebase) {
  const consume = createAttemptLimiter({ storage: null });
  return {
    async policy() {
      const { db, dbSdk } = await getContext();
      const snapshot = await dbSdk.getDocFromServer(dbSdk.doc(db, 'settings', 'ordering'));
      if (!snapshot.exists()) throw orderError('unavailable');
      return snapshot.data();
    },
    async promo(code, subtotal) {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser || !/^[A-Z0-9]{3,20}$/.test(code)) throw orderError('promo');
      consume('promo', { maximum: 5, windowMs: 60000 });
      const [snapshot, redeemed] = await Promise.all([
        dbSdk.getDocFromServer(dbSdk.doc(db, 'promos', code)),
        dbSdk.getDocFromServer(
          dbSdk.doc(db, 'promoRedemptions', `${auth.currentUser.uid}_${code}`),
        ),
      ]);
      const promo = publicPromo(snapshot);
      if (redeemed.exists() || subtotal < promo.minSubtotal) throw orderError('promo');
      return { ...promo, code };
    },
    async createOrder({ id, lines, input, promoCode = '', giftCard = null, expectedTotal }) {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser) throw orderError('auth');
      cleanLines(lines);
      if (!/^[a-f0-9-]{36}$/.test(id)) throw orderError('validation');
      const uid = auth.currentUser.uid;
      const fingerprint = await requestFingerprint(lines, input, promoCode);
      return dbSdk
        .runTransaction(db, async (transaction) => {
          const reference = dbSdk.doc(db, 'orders', id);
          const existing = await transaction.get(reference);
          if (existing.exists()) {
            if (existing.data().requestFingerprint !== fingerprint)
              throw orderError('intent-changed');
            const savedCart = await transaction.get(dbSdk.doc(db, 'carts', uid));
            const savedDetails = await transaction.get(
              dbSdk.doc(db, 'orders', id, 'details', 'private'),
            );
            return {
              id,
              ...hydrateOrder(existing.data(), savedDetails.data()),
              remainingItems: savedCart.exists() ? savedCart.data().items : [],
            };
          }
          const policyDoc = await transaction.get(dbSdk.doc(db, 'settings', 'ordering'));
          const profileDoc = await transaction.get(dbSdk.doc(db, 'users', uid));
          const cartDoc = await transaction.get(dbSdk.doc(db, 'carts', uid));
          if (!policyDoc.exists() || !profileDoc.exists() || profileDoc.data().blocked)
            throw orderError('auth');
          const policy = policyDoc.data(),
            profile = profileDoc.data();
          const catalog = { restaurants: [], dishes: [] };
          for (const dishId of new Set(lines.map((line) => line.dishId))) {
            const snapshot = await transaction.get(dbSdk.doc(db, 'dishes', dishId));
            if (!snapshot.exists()) throw orderError('unavailable');
            catalog.dishes.push({ ...snapshot.data(), id: snapshot.id });
          }
          for (const restaurantId of new Set(catalog.dishes.map((dish) => dish.restaurantId))) {
            const snapshot = await transaction.get(dbSdk.doc(db, 'restaurants', restaurantId));
            if (!snapshot.exists()) throw orderError('unavailable');
            catalog.restaurants.push({ ...snapshot.data(), id: snapshot.id });
          }
          let promo = null;
          if (promoCode) {
            if (!/^[A-Z0-9]{3,20}$/.test(promoCode)) throw orderError('promo');
            promo = publicPromo(await transaction.get(dbSdk.doc(db, 'promos', promoCode)));
            const redeemed = await transaction.get(
              dbSdk.doc(db, 'promoRedemptions', `${uid}_${promoCode}`),
            );
            if (redeemed.exists()) throw orderError('promo');
          }
          let giftCardUsed = 0;
          let giftCardRecord = null;
          if (giftCard?.hash) {
            if (!/^[a-f0-9]{64}$/.test(giftCard.hash)) throw orderError('gift-card');
            const cardRef = dbSdk.doc(db, 'giftCards', giftCard.hash);
            const cardSnap = await transaction.get(cardRef);
            if (
              !cardSnap.exists() ||
              !cardSnap.data().active ||
              cardSnap.data().expiresAt.toMillis() <= Date.now()
            )
              throw orderError('gift-card');
            giftCardRecord = { ref: cardRef, data: cardSnap.data(), hash: giftCard.hash };
          }
          const values = checkoutValues(input, policy);
          const quote = calculateOrder(lines, catalog, policy, {
            promo,
            candle: values.candle,
            tip: values.tip,
          });
          const paymentIntent = createPayment({
            method: values.paymentMethod,
            orderId: id,
            amount: quote.total,
          });
          if (paymentIntent.status !== 'pending') throw orderError('validation');
          if (giftCardRecord) {
            giftCardUsed = Math.min(giftCardRecord.data.balance, quote.total);
            if (!Number.isInteger(giftCardUsed) || giftCardUsed <= 0) throw orderError('gift-card');
          }
          if (
            quote.groups.some(
              (group) =>
                group.subtotal <
                catalog.restaurants.find((restaurant) => restaurant.id === group.restaurantId)
                  .minOrder,
            )
          )
            throw orderError('minimum');
          if (quote.items.some((item) => item.alcohol) && !values.ageConfirmed)
            throw orderError('age');
          if (
            !Number.isInteger(values.bonusRequested) ||
            values.bonusRequested < 0 ||
            values.bonusRequested > profile.bonusPoints
          )
            throw orderError('validation');
          if (quote.total - giftCardUsed !== expectedTotal)
            throw Object.assign(orderError('price-changed'), { catalog, quote });
          const { deliveryMillis, ...details } = values;
          const data = {
            ...quote,
            ...details,
            userId: uid,
            restaurantId: quote.groups.length === 1 ? quote.restaurantIds[0] : '',
            promoCode,
            bonusUsed: 0,
            giftCardUsed,
            giftCardHash: giftCardRecord?.hash || '',
            total: quote.total - giftCardUsed,
            deliveryAt:
              values.deliveryMode === 'asap'
                ? dbSdk.serverTimestamp()
                : dbSdk.Timestamp.fromMillis(deliveryMillis),
            paymentStatus: 'unpaid',
            status: 'new',
            courierId: null,
            courierCoords: null,
            createdAt: dbSdk.serverTimestamp(),
            requestFingerprint: fingerprint,
          };
          const remainingItems = (cartDoc.exists() ? cleanLines(cartDoc.data().items) : [])
            .map((line) => ({
              ...line,
              quantity:
                line.quantity -
                (lines.find((item) => lineKey(item) === lineKey(line))?.quantity || 0),
            }))
            .filter((line) => line.quantity > 0);
          const records = splitOrderPayload(data, policy);
          transaction.set(reference, records.core);
          transaction.set(dbSdk.doc(db, 'orders', id, 'details', 'private'), records.details);
          transaction.set(dbSdk.doc(db, 'carts', uid), {
            items: remainingItems,
            updatedAt: dbSdk.serverTimestamp(),
          });
          if (promoCode)
            transaction.set(dbSdk.doc(db, 'promoRedemptions', `${uid}_${promoCode}`), {
              userId: uid,
              orderId: id,
              promoCode,
              createdAt: dbSdk.serverTimestamp(),
            });
          if (giftCardRecord) {
            const redemption = dbSdk.doc(db, 'giftCardRedemptions', `${giftCardRecord.hash}_${id}`);
            transaction.update(giftCardRecord.ref, {
              balance: giftCardRecord.data.balance - giftCardUsed,
              lastRedemptionId: id,
              updatedAt: dbSdk.serverTimestamp(),
            });
            transaction.set(redemption, {
              hash: giftCardRecord.hash,
              userId: uid,
              orderId: id,
              amount: giftCardUsed,
              createdAt: dbSdk.serverTimestamp(),
            });
          }
          return { id, ...data, remainingItems };
        })
        .catch(async (failure) => {
          // Параллельный commit того же intent может дать permission-denied вместо ABORTED:
          // принимаем только уже сохранённый собственный заказ с тем же fingerprint.
          try {
            const receipt = await dbSdk.getDocFromServer(dbSdk.doc(db, 'orders', id));
            if (receipt.exists() && receipt.data().requestFingerprint === fingerprint) {
              const [details, savedCart] = await Promise.all([
                dbSdk.getDocFromServer(dbSdk.doc(db, 'orders', id, 'details', 'private')),
                dbSdk.getDocFromServer(dbSdk.doc(db, 'carts', uid)),
              ]);
              return {
                id,
                ...hydrateOrder(receipt.data(), details.data()),
                remainingItems: savedCart.exists() ? savedCart.data().items : [],
              };
            }
          } catch {
            /* Нет подтверждённого результата: исходная ошибка остаётся у формы. */
          }
          throw failure;
        });
    },
    watchOrder(id, next, error) {
      let stopped = false,
        unsubscribe = () => {},
        revision = 0,
        detailsPromise = null;
      getContext()
        .then(({ db, dbSdk }) => {
          if (stopped) return;
          unsubscribe = dbSdk.onSnapshot(
            dbSdk.doc(db, 'orders', id),
            (snapshot) => {
              const current = ++revision;
              if (!snapshot.exists()) {
                if (!stopped) next(null);
                return;
              }
              detailsPromise ||= dbSdk.getDocFromServer(
                dbSdk.doc(db, 'orders', id, 'details', 'private'),
              );
              detailsPromise
                .then((details) => {
                  if (!stopped && current === revision)
                    next({ ...hydrateOrder(snapshot.data(), details.data()), id: snapshot.id });
                })
                .catch((failure) => {
                  detailsPromise = null;
                  if (!stopped) error(failure);
                });
            },
            error,
          );
        })
        .catch(error);
      return () => {
        stopped = true;
        unsubscribe();
      };
    },
    async messages(id, cursor = null) {
      const { db, dbSdk } = await getContext();
      const clauses = [dbSdk.orderBy('createdAt', 'desc'), dbSdk.limit(20)];
      if (cursor) clauses.push(dbSdk.startAfter(cursor));
      const snapshot = await dbSdk.getDocsFromServer(
        dbSdk.query(dbSdk.collection(db, 'orders', id, 'messages'), ...clauses),
      );
      return {
        items: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })),
        cursor: snapshot.docs.at(-1) || null,
        hasMore: snapshot.size === 20,
      };
    },
    async sendMessage(id, text) {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser || !text.trim() || text.trim().length > 1000)
        throw orderError('validation');
      consume('message', { maximum: 5, windowMs: 60000 });
      await dbSdk.addDoc(dbSdk.collection(db, 'orders', id, 'messages'), {
        userId: auth.currentUser.uid,
        senderType: 'customer',
        text: text.trim(),
        createdAt: dbSdk.serverTimestamp(),
      });
    },
  };
}
export const orderService = createOrderService();
