import { CONFIG } from './config.js';
import { getLanguage } from './i18n.js';

export const FIREBASE_SDK_VERSION = '10.14.1';
export const CONSENT_VERSION = '2026-11-06';

// Публичный web config проекта aurum-c8824. Секретов здесь нет.
export const firebaseWebConfig = Object.freeze({
  apiKey: 'AIzaSyA3FumiuWfYkFtCrUTA75lXS6z8VHbB7Y4',
  authDomain: 'aurum-c8824.firebaseapp.com',
  projectId: 'aurum-c8824',
  storageBucket: 'aurum-c8824.firebasestorage.app',
  messagingSenderId: '768508931962',
  appId: '1:768508931962:web:edac7eddc3a248f66770c3',
  measurementId: 'G-M5TNY4H1WY',
});

export function resolveFirebaseConfig(hostname) {
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname)) {
    return {
      emulated: true,
      options: {
        apiKey: 'demo-api-key',
        projectId: CONFIG.emulators.projectId,
        authDomain: `${CONFIG.emulators.projectId}.firebaseapp.com`,
        appId: '1:000000000000:web:aurum-table-demo',
      },
    };
  }
  if (
    !firebaseWebConfig?.apiKey ||
    !firebaseWebConfig?.projectId ||
    !firebaseWebConfig?.authDomain ||
    firebaseWebConfig.projectId.startsWith('demo-')
  ) {
    throw Object.assign(new Error('Firebase web configuration is required'), {
      code: 'app/not-configured',
    });
  }
  return { emulated: false, options: firebaseWebConfig };
}

let contextPromise;
export function getFirebase() {
  if (!contextPromise)
    contextPromise = initialize().catch((error) => {
      contextPromise = undefined;
      throw error;
    });
  return contextPromise;
}

async function initialize() {
  const configuration = resolveFirebaseConfig(location.hostname);
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
  const [appSdk, authSdk, dbSdk] = await Promise.all([
    import(`${base}firebase-app.js`),
    import(`${base}firebase-auth.js`),
    import(`${base}firebase-firestore.js`),
  ]);
  const app = appSdk.initializeApp(configuration.options);
  const auth = authSdk.initializeAuth(app, {
    persistence: authSdk.browserSessionPersistence,
    popupRedirectResolver: authSdk.browserPopupRedirectResolver,
  });
  const db = dbSdk.initializeFirestore(app, {
    localCache: dbSdk.memoryLocalCache(),
    experimentalForceLongPolling: configuration.emulated,
  });
  if (configuration.emulated) {
    authSdk.connectAuthEmulator(
      auth,
      `http://${CONFIG.emulators.host}:${CONFIG.emulators.authPort}`,
      { disableWarnings: true },
    );
    dbSdk.connectFirestoreEmulator(db, CONFIG.emulators.host, CONFIG.emulators.firestorePort);
  }
  auth.languageCode = getLanguage();
  return { app, auth, db, authSdk, dbSdk, emulated: configuration.emulated };
}
