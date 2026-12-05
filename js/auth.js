import { getFirebase } from './firebase-config.js';
import { createDatabase } from './db.js';
import { createAttemptLimiter } from './rate-limit.js';
import { isEmail, isStrongPassword, normalizeEmail, requireValidProfile } from './validators.js';

function browserStorage() {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

export function createAuthService({
  getContext = getFirebase,
  store = createDatabase(getContext),
  consume = createAttemptLimiter({ storage: browserStorage() }),
} = {}) {
  async function session() {
    const { auth, authSdk } = await getContext();
    const user = auth.currentUser;
    if (!user) return { user: null, profile: null };
    const profile = await store.getUserProfile(user.uid);
    if (profile?.blocked && !profile.closedAt) {
      await authSdk.signOut(auth);
      throw Object.assign(new Error('Account is blocked'), { code: 'app/blocked' });
    }
    return { user, profile };
  }
  return {
    session,
    observe(onChange, onError = () => {}) {
      let stopped = false,
        unsubscribe = () => {},
        sequence = 0;
      getContext()
        .then(({ auth, authSdk }) => {
          if (stopped) return;
          unsubscribe = authSdk.onIdTokenChanged(
            auth,
            async () => {
              const current = ++sequence;
              try {
                const state = await session();
                if (!stopped && current === sequence) onChange(state);
              } catch (error) {
                if (!stopped && current === sequence) onError(error);
              }
            },
            onError,
          );
        })
        .catch((error) => {
          if (!stopped) onError(error);
        });
      return () => {
        stopped = true;
        sequence += 1;
        unsubscribe();
      };
    },
    async register(input) {
      const values = requireValidProfile(input);
      consume('register', { maximum: 3, windowMs: 15 * 60000 });
      const { auth, authSdk } = await getContext();
      const { user } = await authSdk.createUserWithEmailAndPassword(
        auth,
        values.email,
        input.password,
      );
      try {
        await authSdk.updateProfile(user, { displayName: values.name });
        await store.ensureUserProfile(user, values);
      } catch (error) {
        await authSdk.deleteUser(user).catch(() => {});
        throw error;
      }
      let verificationSent = true;
      try {
        await authSdk.sendEmailVerification(user);
      } catch {
        verificationSent = false;
      }
      return { ...(await session()), verificationSent };
    },
    async login(email, password) {
      const normalized = normalizeEmail(email);
      if (!isEmail(normalized) || typeof password !== 'string' || !password.length)
        throw Object.assign(new Error('Invalid sign-in fields'), { code: 'app/login-validation' });
      consume('login');
      const { auth, authSdk } = await getContext();
      await authSdk.signInWithEmailAndPassword(auth, normalized, password);
      return session();
    },
    async loginWithGoogle() {
      consume('google');
      const { auth, authSdk } = await getContext();
      const provider = new authSdk.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await authSdk.signInWithPopup(auth, provider);
      return session();
    },
    async loginWithApple() {
      consume('apple');
      const { auth, authSdk } = await getContext();
      const provider = new authSdk.OAuthProvider('apple.com');
      provider.addScope('email');
      provider.addScope('name');
      await authSdk.signInWithPopup(auth, provider);
      return session();
    },
    async completeProfile(input) {
      const values = requireValidProfile(input, { withPassword: false });
      const { auth, authSdk } = await getContext();
      if (!auth.currentUser)
        throw Object.assign(new Error('Sign in required'), { code: 'auth/user-token-expired' });
      await store.ensureUserProfile(auth.currentUser, values);
      await authSdk.updateProfile(auth.currentUser, { displayName: values.name });
      return session();
    },
    async logout() {
      const { auth, authSdk } = await getContext();
      await authSdk.signOut(auth);
    },
    async reauthenticate(password, provider = 'password') {
      const { auth, authSdk } = await getContext();
      const user = auth.currentUser;
      if (!user)
        throw Object.assign(new Error('Sign in required'), { code: 'auth/user-token-expired' });
      if (provider === 'google')
        await authSdk.reauthenticateWithPopup(user, new authSdk.GoogleAuthProvider());
      else if (provider === 'apple') {
        const apple = new authSdk.OAuthProvider('apple.com');
        const result = await authSdk.reauthenticateWithPopup(user, apple);
        const credential = authSdk.OAuthProvider.credentialFromResult(result);
        if (!credential?.accessToken)
          throw Object.assign(new Error('Apple authorization token is missing'), {
            code: 'auth/invalid-credential',
          });
        await authSdk.revokeAccessToken(auth, credential.accessToken);
      } else
        await authSdk.reauthenticateWithCredential(
          user,
          authSdk.EmailAuthProvider.credential(user.email, password),
        );
      await user.getIdToken(true);
    },
    async deleteCurrentUser(expectedUid) {
      const { auth, authSdk } = await getContext();
      if (!auth.currentUser || (expectedUid && auth.currentUser.uid !== expectedUid))
        throw Object.assign(new Error('Sign in required'), { code: 'auth/user-token-expired' });
      if (!(await store.getUserProfile(auth.currentUser.uid))?.closedAt)
        throw Object.assign(new Error('Personal data must be erased first'), {
          code: 'app/validation',
        });
      await authSdk.deleteUser(auth.currentUser);
    },
    async resetPassword(email) {
      const normalized = normalizeEmail(email);
      if (!isEmail(normalized))
        throw Object.assign(new Error('Invalid email'), { code: 'auth/invalid-email' });
      consume('reset', { maximum: 3, windowMs: 15 * 60000 });
      const { auth, authSdk } = await getContext();
      try {
        await authSdk.sendPasswordResetEmail(auth, normalized);
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
    },
    async requestVerification() {
      consume('verification', { maximum: 3, windowMs: 60 * 60000 });
      const { auth, authSdk } = await getContext();
      if (!auth.currentUser)
        throw Object.assign(new Error('Sign in required'), { code: 'auth/user-token-expired' });
      await authSdk.sendEmailVerification(auth.currentUser);
    },
    async refreshSession() {
      const { auth, authSdk } = await getContext();
      if (auth.currentUser) {
        await authSdk.reload(auth.currentUser);
        await auth.currentUser.getIdToken(true);
      }
      return session();
    },
    async applyVerification(code) {
      const { auth, authSdk } = await getContext();
      await authSdk.applyActionCode(auth, code);
      if (auth.currentUser) {
        await authSdk.reload(auth.currentUser);
        await auth.currentUser.getIdToken(true);
      }
    },
    async checkResetCode(code) {
      const { auth, authSdk } = await getContext();
      return authSdk.verifyPasswordResetCode(auth, code);
    },
    async confirmReset(code, password) {
      if (!isStrongPassword(password))
        throw Object.assign(new Error('Invalid password'), { code: 'auth/weak-password' });
      consume('confirm-reset', { maximum: 3, windowMs: 15 * 60000 });
      const { auth, authSdk } = await getContext();
      await authSdk.confirmPasswordReset(auth, code, password);
    },
  };
}

export const authService = createAuthService();

export function authErrorKey(error) {
  if (
    [
      'auth/invalid-credential',
      'auth/wrong-password',
      'auth/user-not-found',
      'auth/invalid-login-credentials',
    ].includes(error?.code)
  )
    return 'authErrorCredentials';
  return (
    {
      'app/not-configured': 'authErrorConfig',
      'app/blocked': 'authErrorBlocked',
      'app/rate-limit': 'authErrorRate',
      'auth/too-many-requests': 'authErrorRate',
      'app/login-validation': 'authErrorLoginFields',
      'app/validation': 'authErrorFields',
      'app/consent-required': 'validationConsent',
      'auth/invalid-email': 'validationEmail',
      'auth/weak-password': 'validationPassword',
      'auth/password-does-not-meet-requirements': 'validationPassword',
      'auth/email-already-in-use': 'authErrorEmailUsed',
      'auth/account-exists-with-different-credential': 'authErrorAccountExists',
      'auth/app-not-authorized': 'authErrorConfig',
      'auth/invalid-api-key': 'authErrorConfig',
      'auth/popup-blocked': 'authErrorPopup',
      'auth/popup-closed-by-user': 'authErrorPopupClosed',
      'auth/cancelled-popup-request': 'authErrorPopupClosed',
      'auth/network-request-failed': 'authErrorNetwork',
      unavailable: 'authErrorNetwork',
      'auth/user-disabled': 'authErrorBlocked',
      'auth/invalid-action-code': 'authErrorActionCode',
      'auth/expired-action-code': 'authErrorActionCode',
      'auth/user-token-expired': 'authErrorSession',
      'auth/requires-recent-login': 'authErrorSession',
      'auth/operation-not-allowed': 'authErrorProvider',
      'auth/unauthorized-domain': 'authErrorDomain',
      'permission-denied': 'authErrorPermission',
    }[error?.code] || 'authErrorUnexpected'
  );
}
