import { spawn } from 'node:child_process';
import { delimiter, resolve } from 'node:path';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../js/config.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2];
if (
  ![
    'hosting',
    'all',
    'test',
    'hosting-test',
    'orders-test',
    'account-test',
    'admin-test',
    'premium-test',
  ].includes(mode)
) {
  throw new Error('Use emulator mode: hosting, all, or test');
}

// Локальная CLI не использует аккаунт разработчика, токены и production credentials.
const environment = {
  ...process.env,
  CI: 'true',
  NO_UPDATE_NOTIFIER: '1',
  XDG_CONFIG_HOME: resolve(projectRoot, '.firebase/cli-config'),
  FIREBASE_EMULATORS_PATH: resolve(projectRoot, '.firebase/emulator-binaries'),
};
delete environment.FIREBASE_TOKEN;
delete environment.GOOGLE_APPLICATION_CREDENTIALS;

const javaRoot = resolve(projectRoot, '.tools/java');
if (process.platform === 'win32' && existsSync(javaRoot)) {
  const runtime = readdirSync(javaRoot).find((directory) =>
    existsSync(resolve(javaRoot, directory, 'bin/java.exe')),
  );
  if (runtime) {
    const pathKey = Object.keys(environment).find((key) => key.toLowerCase() === 'path') || 'Path';
    environment[pathKey] =
      `${resolve(javaRoot, runtime, 'bin')}${delimiter}${environment[pathKey] || ''}`;
    environment.JAVA_HOME = resolve(javaRoot, runtime);
  }
}

const testing = [
  'test',
  'hosting-test',
  'orders-test',
  'account-test',
  'admin-test',
  'premium-test',
].includes(mode);
// Dev stays attached to the emulator process; only test modes use emulators:exec.
const command = testing ? 'emulators:exec' : 'emulators:start';
const services = [
  'all',
  'test',
  'orders-test',
  'account-test',
  'admin-test',
  'premium-test',
].includes(mode)
  ? 'auth,firestore,hosting'
  : 'hosting';
const args = [
  resolve(projectRoot, 'node_modules/firebase-tools/lib/bin/firebase.js'),
  command,
  '--only',
  services,
  '--project',
  testing ? `${CONFIG.emulators.projectId}-tests` : CONFIG.emulators.projectId,
  '--non-interactive',
];
if (testing) {
  const testConfiguration = JSON.parse(readFileSync(resolve(projectRoot, 'firebase.json'), 'utf8'));
  testConfiguration.hosting.public = '../public';
  testConfiguration.firestore.rules = resolve(projectRoot, 'firestore.rules');
  testConfiguration.firestore.indexes = resolve(projectRoot, 'firestore.indexes.json');
  testConfiguration.emulators.auth.port = 19099;
  testConfiguration.emulators.firestore.port = 18080;
  testConfiguration.emulators.firestore.websocketPort = 19150;
  testConfiguration.emulators.hosting.port = 15000;
  testConfiguration.emulators.hub = { host: '127.0.0.1', port: 14400 };
  testConfiguration.emulators.logging = { host: '127.0.0.1', port: 14500 };
  mkdirSync(resolve(projectRoot, '.firebase'), { recursive: true });
  const filename = resolve(projectRoot, '.firebase/test-config.json');
  writeFileSync(filename, JSON.stringify(testConfiguration));
  args.push('--config', filename);
  environment.TEST_HOSTING_ORIGIN = 'http://127.0.0.1:15000';
}
if (testing)
  args.push(
    mode === 'admin-test'
      ? 'node --test --test-concurrency=1 tests/admin*.test.mjs'
      : mode === 'premium-test'
        ? 'node --test --test-concurrency=1 tests/premium.test.mjs'
        : mode === 'account-test'
          ? 'node --test --test-concurrency=1 tests/account.test.mjs tests/account-ui.test.mjs'
          : mode === 'orders-test'
            ? 'node --test tests/orders.test.mjs'
            : mode === 'test'
              ? 'node --test --test-concurrency=1 tests/*.test.mjs'
              : 'node --test tests/hosting.test.mjs',
  );
const child = spawn(process.execPath, args, {
  cwd: projectRoot,
  env: environment,
  stdio: 'inherit',
});
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});

if (mode === 'all') {
  const waitForFirestore = async () => {
    const endpoint = `http://${CONFIG.emulators.host}:${CONFIG.emulators.firestorePort}`;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        await fetch(endpoint);
        return true;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    return false;
  };
  child.once('spawn', async () => {
    if (!(await waitForFirestore())) {
      console.error('Firestore emulator did not become ready; demo seed was not started.');
      child.kill();
      return;
    }
    const seed = spawn(process.execPath, ['scripts/seed-emulator.mjs', '--serve'], {
      cwd: projectRoot,
      env: environment,
      stdio: 'inherit',
    });
    seed.on('error', (error) => {
      console.error(`Demo seed failed: ${error.message}`);
      child.kill();
    });
    seed.on('exit', (code) => {
      if (code !== 0) {
        console.error(`Demo seed exited with code ${code}`);
        child.kill();
      }
    });
  });
}
