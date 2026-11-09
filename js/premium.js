import { getFirebase } from './firebase-config.js';
import { createAttemptLimiter } from './rate-limit.js';

const premiumError = (code) => Object.assign(new Error(code), { code: `premium/${code}` });
const hashCode = async (code) => {
  const bytes = new TextEncoder().encode(code.replaceAll('-', '').toUpperCase());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};
const randomCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return hex.match(/.{1,4}/gu).join('-');
};
function validBookingInput(input, restaurant, now = Date.now()) {
  if (!restaurant.active || !restaurant.acceptsReservations || !restaurant.tablesPerSlot)
    throw premiumError('unavailable');
  const start = new Date(input.startsAt);
  if (!Number.isFinite(start.getTime()) || start.getTime() <= now + 30 * 60 * 1000)
    throw premiumError('time');
  if (start.getTime() > now + 90 * 86400000) throw premiumError('time');
  const local = new Date(start.getTime() + 5 * 60 * 60 * 1000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const [openHour, openMinute] = restaurant.workingHours.open.split(':').map(Number);
  const [closeHour, closeMinute] = restaurant.workingHours.close.split(':').map(Number);
  if (
    minute % 30 !== 0 ||
    minute < openHour * 60 + openMinute ||
    minute + 30 > closeHour * 60 + closeMinute ||
    !Number.isInteger(input.guests) ||
    input.guests < 1 ||
    input.guests > 12 ||
    typeof input.name !== 'string' ||
    input.name.trim().length < 2 ||
    input.name.length > 80 ||
    typeof input.phone !== 'string' ||
    !/^\+7\d{10}$/.test(input.phone) ||
    typeof input.note !== 'string' ||
    input.note.length > 500
  )
    throw premiumError('validation');
  return start;
}

export function createPremiumService(getContext = getFirebase) {
  const consume = createAttemptLimiter({ storage: null });
  return {
    async listRestaurants() {
      const { db, dbSdk } = await getContext();
      const snapshot = await dbSdk.getDocs(
        dbSdk.query(
          dbSdk.collection(db, 'restaurants'),
          dbSdk.where('active', '==', true),
          dbSdk.limit(50),
        ),
      );
      return snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.acceptsReservations && item.tablesPerSlot > 0)
        .slice(0, 20);
    },
    async createReservation({
      id = crypto.randomUUID(),
      restaurantId,
      startsAt,
      guests,
      name,
      phone,
      note = '',
    }) {
      const { auth, db, dbSdk } = await getContext();
      const uid = auth.currentUser?.uid;
      if (!uid) throw premiumError('auth');
      const reservationId = id;
      if (!/^[a-f0-9-]{36}$/i.test(reservationId) || !/^[a-zA-Z0-9_-]{1,80}$/.test(restaurantId))
        throw premiumError('validation');
      const restaurantRef = dbSdk.doc(db, 'restaurants', restaurantId);
      const reservationRef = dbSdk.doc(db, 'reservations', reservationId);
      const slotStart = new Date(startsAt);
      if (!Number.isFinite(slotStart.getTime())) throw premiumError('time');
      const slotId = `${restaurantId}_${slotStart.getTime()}`;
      const slotRef = dbSdk.doc(db, 'slots', slotId);
      const input = { startsAt, guests, name, phone, note };
      return dbSdk.runTransaction(db, async (transaction) => {
        const [restaurantSnap, slotSnap, reservationSnap] = await Promise.all([
          transaction.get(restaurantRef),
          transaction.get(slotRef),
          transaction.get(reservationRef),
        ]);
        if (!restaurantSnap.exists() || reservationSnap.exists()) throw premiumError('conflict');
        const restaurant = restaurantSnap.data();
        const start = validBookingInput(input, restaurant);
        const capacity = restaurant.tablesPerSlot;
        const booked = slotSnap.exists() ? slotSnap.data().booked : 0;
        if (booked >= capacity) throw premiumError('full');
        const next = {
          restaurantId,
          startsAt: dbSdk.Timestamp.fromDate(start),
          capacity,
          booked: booked + 1,
          lastReservationId: reservationId,
          updatedAt: dbSdk.serverTimestamp(),
        };
        if (slotSnap.exists()) transaction.update(slotRef, next);
        else transaction.set(slotRef, next);
        transaction.set(reservationRef, {
          userId: uid,
          restaurantId,
          slotId,
          startsAt: next.startsAt,
          guests,
          name: name.trim(),
          phone,
          note: note.trim(),
          status: 'pending',
          createdAt: dbSdk.serverTimestamp(),
          updatedAt: dbSdk.serverTimestamp(),
        });
        return { id: reservationId, slotId, status: 'pending' };
      });
    },
    async reservations({ cursor = null, pageSize = 10 } = {}) {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser) throw premiumError('auth');
      const clauses = [
        dbSdk.where('userId', '==', auth.currentUser.uid),
        dbSdk.orderBy('startsAt', 'desc'),
        dbSdk.limit(Math.min(20, pageSize)),
      ];
      if (cursor) clauses.splice(2, 0, dbSdk.startAfter(cursor));
      const snapshot = await dbSdk.getDocs(
        dbSdk.query(dbSdk.collection(db, 'reservations'), ...clauses),
      );
      return {
        items: snapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
        cursor: snapshot.docs.at(-1) || null,
        hasMore: snapshot.size === Math.min(20, pageSize),
      };
    },
    async giftCardHistory() {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser) throw premiumError('auth');
      const snapshot = await dbSdk.getDocs(
        dbSdk.query(
          dbSdk.collection(db, 'giftCardRedemptions'),
          dbSdk.where('userId', '==', auth.currentUser.uid),
          dbSdk.orderBy('createdAt', 'desc'),
          dbSdk.limit(20),
        ),
      );
      return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    },
    async cancelReservation(id) {
      const { auth, db, dbSdk } = await getContext();
      const uid = auth.currentUser?.uid;
      if (!uid) throw premiumError('auth');
      const reservationRef = dbSdk.doc(db, 'reservations', id);
      await dbSdk.runTransaction(db, async (transaction) => {
        const reservationSnap = await transaction.get(reservationRef);
        if (!reservationSnap.exists()) throw premiumError('not-found');
        const reservation = reservationSnap.data();
        if (reservation.userId !== uid || reservation.status !== 'pending')
          throw premiumError('state');
        if (reservation.startsAt.toMillis() < Date.now() + 2 * 60 * 60 * 1000)
          throw premiumError('late-cancel');
        const slotRef = dbSdk.doc(db, 'slots', reservation.slotId);
        const slot = await transaction.get(slotRef);
        if (!slot.exists() || slot.data().booked < 1) throw premiumError('conflict');
        transaction.update(slotRef, {
          booked: slot.data().booked - 1,
          lastReservationId: id,
          updatedAt: dbSdk.serverTimestamp(),
        });
        transaction.update(reservationRef, {
          status: 'cancelled',
          updatedAt: dbSdk.serverTimestamp(),
        });
      });
    },
    async listStaffRecords({ collection, cursor = null, pageSize = 20 } = {}) {
      const { auth, db, dbSdk } = await getContext();
      const user = auth.currentUser;
      if (!user || !['reservations', 'membershipRequests'].includes(collection))
        throw premiumError('permission');
      const profile = await dbSdk.getDoc(dbSdk.doc(db, 'users', user.uid));
      if (!profile.exists() || profile.data().blocked) throw premiumError('permission');
      const role = profile.data().role;
      if (collection === 'membershipRequests' && role !== 'admin') throw premiumError('permission');
      if (collection === 'reservations' && !['admin', 'operator', 'manager'].includes(role))
        throw premiumError('permission');
      const clauses = [];
      if (collection === 'reservations' && role === 'manager')
        clauses.push(dbSdk.where('restaurantId', '==', profile.data().restaurantId));
      clauses.push(dbSdk.orderBy(collection === 'reservations' ? 'startsAt' : 'createdAt', 'desc'));
      if (cursor) clauses.push(dbSdk.startAfter(cursor));
      clauses.push(dbSdk.limit(Math.min(20, pageSize)));
      const snapshot = await dbSdk.getDocs(
        dbSdk.query(dbSdk.collection(db, collection), ...clauses),
      );
      return {
        items: snapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
        cursor: snapshot.docs.at(-1) || null,
        hasMore: snapshot.size === Math.min(20, pageSize),
      };
    },
    async setReservationStatus({ id, status }) {
      const { auth, db, dbSdk } = await getContext();
      const user = auth.currentUser;
      if (!user || !['confirmed', 'cancelled', 'completed', 'no_show'].includes(status))
        throw premiumError('permission');
      const profileSnap = await dbSdk.getDoc(dbSdk.doc(db, 'users', user.uid));
      if (
        !profileSnap.exists() ||
        !['admin', 'operator', 'manager'].includes(profileSnap.data().role)
      )
        throw premiumError('permission');
      const profile = { uid: user.uid, ...profileSnap.data() };
      const reference = dbSdk.doc(db, 'reservations', id);
      const operationId = crypto.randomUUID();
      await dbSdk.runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw premiumError('not-found');
        const record = snapshot.data();
        if (profile.role === 'manager' && record.restaurantId !== profile.restaurantId)
          throw premiumError('permission');
        if (
          (status === 'confirmed' && record.status !== 'pending') ||
          (status === 'cancelled' && !['pending', 'confirmed'].includes(record.status)) ||
          (status === 'completed' && record.status !== 'confirmed') ||
          (status === 'no_show' && record.status !== 'confirmed')
        )
          throw premiumError('state');
        if (status === 'cancelled') {
          const slotRef = dbSdk.doc(db, 'slots', record.slotId);
          const slot = await transaction.get(slotRef);
          if (!slot.exists() || slot.data().booked < 1) throw premiumError('conflict');
          transaction.update(slotRef, {
            booked: slot.data().booked - 1,
            lastReservationId: id,
            updatedAt: dbSdk.serverTimestamp(),
          });
        }
        transaction.update(reference, {
          status,
          lastOperationId: operationId,
          updatedAt: dbSdk.serverTimestamp(),
        });
        transaction.set(dbSdk.doc(db, 'auditLog', operationId), {
          actorId: profile.uid,
          action: 'reservation.status',
          target: `reservations/${id}`,
          operationId,
          status,
          createdAt: dbSdk.serverTimestamp(),
        });
      });
    },
    async requestMembership({ tier, period }) {
      const { auth, db, dbSdk } = await getContext();
      const uid = auth.currentUser?.uid;
      if (!uid) throw premiumError('auth');
      if (!['silver', 'gold', 'black'].includes(tier) || !['month', 'year'].includes(period))
        throw premiumError('validation');
      const reference = dbSdk.doc(db, 'membershipRequests', uid);
      const activeMembership = dbSdk.doc(db, 'memberships', uid);
      await dbSdk.runTransaction(db, async (transaction) => {
        const [requestSnap, membershipSnap] = await Promise.all([
          transaction.get(reference),
          transaction.get(activeMembership),
        ]);
        if (membershipSnap.exists() && membershipSnap.data().status === 'active')
          throw premiumError('already-active');
        if (requestSnap.exists() && requestSnap.data().status === 'pending')
          throw premiumError('pending');
        transaction.set(reference, {
          userId: uid,
          tier,
          period,
          status: 'pending',
          createdAt: dbSdk.serverTimestamp(),
          updatedAt: dbSdk.serverTimestamp(),
        });
      });
    },
    async resolveMembership({ uid, approved }) {
      const { auth, db, dbSdk } = await getContext();
      const user = auth.currentUser;
      if (!user) throw premiumError('permission');
      const adminSnap = await dbSdk.getDoc(dbSdk.doc(db, 'users', user.uid));
      if (!adminSnap.exists() || adminSnap.data().role !== 'admin')
        throw premiumError('permission');
      const requestRef = dbSdk.doc(db, 'membershipRequests', uid);
      const profileRef = dbSdk.doc(db, 'users', uid);
      const membershipRef = dbSdk.doc(db, 'memberships', uid);
      const operationId = crypto.randomUUID();
      await dbSdk.runTransaction(db, async (transaction) => {
        const [requestSnap, profileSnap] = await Promise.all([
          transaction.get(requestRef),
          transaction.get(profileRef),
        ]);
        if (
          !requestSnap.exists() ||
          !profileSnap.exists() ||
          requestSnap.data().status !== 'pending'
        )
          throw premiumError('state');
        const request = requestSnap.data();
        const resultStatus = approved ? 'approved' : 'declined';
        transaction.update(requestRef, {
          status: resultStatus,
          lastOperationId: operationId,
          updatedAt: dbSdk.serverTimestamp(),
        });
        if (approved) {
          const startedAt = Date.now();
          const renewDate = new Date(startedAt);
          if (request.period === 'month') renewDate.setUTCMonth(renewDate.getUTCMonth() + 1);
          else renewDate.setUTCFullYear(renewDate.getUTCFullYear() + 1);
          transaction.set(membershipRef, {
            userId: uid,
            tier: request.tier,
            status: 'active',
            startedAt: dbSdk.serverTimestamp(),
            renewsAt: dbSdk.Timestamp.fromDate(renewDate),
            managerId: user.uid,
            lastOperationId: operationId,
            updatedAt: dbSdk.serverTimestamp(),
          });
          transaction.update(profileRef, {
            membershipTier: request.tier,
            lastOperationId: operationId,
            updatedAt: dbSdk.serverTimestamp(),
          });
        }
        transaction.set(dbSdk.doc(db, 'auditLog', operationId), {
          actorId: user.uid,
          action: approved ? 'membership.approve' : 'membership.decline',
          target: `membershipRequests/${uid}`,
          operationId,
          status: resultStatus,
          createdAt: dbSdk.serverTimestamp(),
        });
      });
    },
    async previewGiftCard(code) {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser) throw premiumError('auth');
      consume('gift-card', { maximum: 5, windowMs: 60000 });
      const normalized = String(code || '')
        .trim()
        .toUpperCase();
      if (!/^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/.test(normalized)) throw premiumError('gift-card');
      const hash = await hashCode(normalized);
      const snapshot = await dbSdk.getDocFromServer(dbSdk.doc(db, 'giftCards', hash));
      if (
        !snapshot.exists() ||
        !snapshot.data().active ||
        snapshot.data().expiresAt.toMillis() <= Date.now()
      )
        throw premiumError('gift-card');
      return { hash, balance: snapshot.data().balance, expiresAt: snapshot.data().expiresAt };
    },
    async issueGiftCard({ amount, userId = '', expiresAt }) {
      const { auth, db, dbSdk } = await getContext();
      const profile = await dbSdk.getDoc(dbSdk.doc(db, 'users', auth.currentUser?.uid || ''));
      if (!profile.exists() || profile.data().role !== 'admin') throw premiumError('permission');
      if (
        !Number.isInteger(amount) ||
        amount < 1000 ||
        amount > 1000000 ||
        !Number.isFinite(expiresAt)
      )
        throw premiumError('validation');
      const code = randomCode();
      const hash = await hashCode(code);
      const operationId = crypto.randomUUID();
      const batch = dbSdk.writeBatch(db);
      batch.set(dbSdk.doc(db, 'giftCards', hash), {
        balance: amount,
        initialBalance: amount,
        active: true,
        recipientUserId: userId,
        expiresAt: dbSdk.Timestamp.fromMillis(expiresAt),
        createdBy: auth.currentUser.uid,
        createdAt: dbSdk.serverTimestamp(),
        updatedAt: dbSdk.serverTimestamp(),
        lastOperationId: operationId,
      });
      batch.set(dbSdk.doc(db, 'auditLog', operationId), {
        actorId: auth.currentUser.uid,
        action: 'gift-card.issue',
        target: `giftCards/${hash}`,
        operationId,
        createdAt: dbSdk.serverTimestamp(),
      });
      await batch.commit();
      return code;
    },
  };
}

export const premiumService = createPremiumService();
