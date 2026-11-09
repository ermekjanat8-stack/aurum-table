import { getFirebase } from './firebase-config.js';

export function createNotificationService(getContext = getFirebase) {
  return {
    async list(uid) {
      const { db, dbSdk } = await getContext();
      const snapshot = await dbSdk.getDocsFromServer(
        dbSdk.query(
          dbSdk.collection(db, 'notifications'),
          dbSdk.where('userId', '==', uid),
          dbSdk.orderBy('createdAt', 'desc'),
          dbSdk.limit(20),
        ),
      );
      return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    },
    async create({ type, entityId, season = '' }) {
      const { auth, db, dbSdk } = await getContext();
      const uid = auth.currentUser?.uid;
      if (!uid) throw new Error('notification/auth');
      const id = crypto.randomUUID();
      await dbSdk.setDoc(dbSdk.doc(db, 'notifications', id), {
        userId: uid,
        type,
        entityId,
        ...(season ? { season } : {}),
        createdAt: dbSdk.serverTimestamp(),
        read: false,
      });
      return id;
    },
    async markRead(id) {
      const { auth, db, dbSdk } = await getContext();
      if (!auth.currentUser) throw new Error('notification/auth');
      await dbSdk.updateDoc(dbSdk.doc(db, 'notifications', id), { read: true });
    },
  };
}

export const notificationService = createNotificationService();
