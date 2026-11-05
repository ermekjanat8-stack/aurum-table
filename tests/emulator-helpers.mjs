import { initializeApp, deleteApp } from 'firebase/app';
import * as authSdk from 'firebase/auth';
import * as dbSdk from 'firebase/firestore';
import { resolveFirebaseConfig } from '../js/firebase-config.js';

dbSdk.setLogLevel('silent');

export const projectId = process.env.GCLOUD_PROJECT;
if (projectId !== 'demo-aurum-table-tests')
  throw new Error('Run tests through npm test with the isolated demo project');
for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
  if (!/^127\.0\.0\.1:\d+$/.test(process.env[name] || ''))
    throw new Error(`Unsafe or missing emulator: ${name}`);
}
export const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
export const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;

export async function newClient(name) {
  const app = initializeApp({ ...resolveFirebaseConfig('127.0.0.1').options, projectId }, name);
  const auth = authSdk.initializeAuth(app, { persistence: authSdk.inMemoryPersistence });
  authSdk.connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  const db = dbSdk.initializeFirestore(app, { experimentalForceLongPolling: true });
  const [host, port] = firestoreHost.split(':');
  dbSdk.connectFirestoreEmulator(db, host, Number(port));
  return {
    app,
    auth,
    db,
    authSdk,
    dbSdk,
    emulated: true,
    cleanup: async () => {
      await dbSdk.terminate(db);
      await deleteApp(app);
    },
  };
}
