import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../js/config.js';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2];
if (!['hosting', 'all', 'test'].includes(mode)) {
  throw new Error('Use emulator mode: hosting, all, or test');
}

// Локальная CLI не использует аккаунт разработчика, токены и production credentials.
const environment = {
  ...process.env,
  CI: 'true',
  NO_UPDATE_NOTIFIER: '1',
  XDG_CONFIG_HOME: resolve(projectRoot, '.firebase/cli-config'),
};
delete environment.FIREBASE_TOKEN;
delete environment.GOOGLE_APPLICATION_CREDENTIALS;

const command = mode === 'test' ? 'emulators:exec' : 'emulators:start';
const services = mode === 'all' ? 'auth,firestore,hosting' : 'hosting';
const args = [
  resolve(projectRoot, 'node_modules/firebase-tools/lib/bin/firebase.js'),
  command,
  '--only',
  services,
  '--project',
  CONFIG.emulators.projectId,
  '--non-interactive',
];
if (mode === 'test') args.push('node --test tests/hosting.test.mjs');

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
