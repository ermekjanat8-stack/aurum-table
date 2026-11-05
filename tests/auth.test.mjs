import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createAuthService, authErrorKey } from '../js/auth.js';
import { createDatabase } from '../js/db.js';
import { newClient, projectId, authHost } from './emulator-helpers.mjs';

const clients = [];
async function client(name) {
  const context = await newClient(name);
  clients.push(context);
  return context;
}
after(async () => {
  await Promise.all(clients.map((context) => context.cleanup()));
});
const registration = (email) => ({
  name: '  Гость   Демо  ',
  phone: '8 (701) 234-56-78',
  email,
  password: 'Aurum demo passphrase 123!',
  confirmPassword: 'Aurum demo passphrase 123!',
  consent: true,
});
async function actionCode(email, type) {
  const response = await fetch(`http://${authHost}/emulator/v1/projects/${projectId}/oobCodes`);
  assert.equal(response.status, 200);
  const { oobCodes } = await response.json();
  const item = oobCodes
    .filter((entry) => entry.email === email && entry.requestType === type)
    .at(-1);
  assert.ok(item, `Missing emulator action code: ${type}`);
  return item.oobCode;
}

test('Реальная регистрация в Auth Emulator создаёт защищённый профиль и подтверждает почту', async () => {
  const context = await client('registration-test');
  const service = createAuthService({ getContext: async () => context });
  const result = await service.register(registration('REGISTER@EXAMPLE.TEST'));
  assert.equal(result.user.email, 'register@example.test');
  assert.equal(result.profile.role, 'customer');
  assert.equal(result.profile.name, 'Гость Демо');
  assert.equal(result.profile.phone, '+77012345678');
  assert.equal(result.profile.bonusPoints, 0);
  assert.equal(result.profile.membershipTier, 'none');
  assert.equal(result.profile.createdAt.constructor.name, 'Timestamp');
  assert.equal(result.verificationSent, true);
  assert.equal(result.user.emailVerified, false);
  await service.applyVerification(await actionCode('register@example.test', 'VERIFY_EMAIL'));
  assert.equal((await service.refreshSession()).user.emailVerified, true);
  await assert.rejects(
    context.dbSdk.updateDoc(context.dbSdk.doc(context.db, 'users', result.user.uid), {
      role: 'admin',
    }),
    { code: 'permission-denied' },
  );
  await service.logout();
  assert.equal((await service.session()).user, null);
  await assert.rejects(
    service.login('register@example.test', 'incorrect passphrase'),
    (error) => authErrorKey(error) === 'authErrorCredentials',
  );
  assert.equal(
    (await service.login('register@example.test', registration('').password)).profile.role,
    'customer',
  );
  await service.logout();
});

test('Восстановление пароля проходит через настоящий OOB-код эмулятора, старый пароль перестаёт работать', async () => {
  const context = await client('reset-test');
  const service = createAuthService({ getContext: async () => context });
  await service.register(registration('reset@example.test'));
  await service.logout();
  await service.resetPassword('reset@example.test');
  const code = await actionCode('reset@example.test', 'PASSWORD_RESET');
  assert.equal(await service.checkResetCode(code), 'reset@example.test');
  const nextPassword = 'Another long demo passphrase 456!';
  await service.confirmReset(code, nextPassword);
  await assert.rejects(
    service.login('reset@example.test', registration('').password),
    (error) => authErrorKey(error) === 'authErrorCredentials',
  );
  assert.equal(
    (await service.login('reset@example.test', nextPassword)).user.email,
    'reset@example.test',
  );
  await assert.rejects(service.confirmReset(code, nextPassword));
  await service.logout();
});

test('Google-credential эмулируется локально; профиль создаётся только после явного заполнения и согласия', async () => {
  const context = await client('google-test');
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const token = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: 'demo-google-user', email: 'google@example.test', email_verified: true, name: 'Google Демо', aud: 'demo-client', iss: 'https://accounts.google.com', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 })}.`;
  const authSdk = {
    ...context.authSdk,
    signInWithPopup: async (auth, provider) => {
      assert.equal(provider.providerId, 'google.com');
      return context.authSdk.signInWithCredential(
        auth,
        context.authSdk.GoogleAuthProvider.credential(token),
      );
    },
  };
  const service = createAuthService({ getContext: async () => ({ ...context, authSdk }) });
  const signed = await service.loginWithGoogle();
  assert.equal(signed.user.email, 'google@example.test');
  assert.equal(signed.profile, null);
  await assert.rejects(
    service.completeProfile({ name: 'Google Демо', phone: '+77012345678', consent: false }),
    { code: 'app/validation' },
  );
  const completed = await service.completeProfile({
    name: 'Google Демо',
    phone: '+77012345678',
    consent: true,
  });
  assert.equal(completed.profile.role, 'customer');
  const database = createDatabase(async () => context);
  const [first, second] = await Promise.all([
    database.ensureUserProfile(signed.user, {
      name: 'Другое Имя',
      phone: '+77012345678',
      consent: true,
    }),
    database.ensureUserProfile(signed.user, {
      name: 'Третье Имя',
      phone: '+77012345678',
      consent: true,
    }),
  ]);
  assert.equal(first.name, 'Google Демо');
  assert.equal(second.name, 'Google Демо');
  await service.logout();
});
