import { getFirebase } from '../firebase-config.js';
import { seedDocuments } from '../demo-data.js';
import { CONFIG } from '../config.js';
import { catalogService } from './catalog.js';

export function assertDemoImport(context, hostname) {
  if (
    !CONFIG.demoMode ||
    !['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname) ||
    !context.emulated ||
    context.db.app.options.projectId !== CONFIG.emulators.projectId
  )
    throw Object.assign(new Error('Demo import is restricted to local dev'), {
      code: 'admin/demo-only',
    });
}
export async function seedDemo({
  getContext = getFirebase,
  service = catalogService,
  hostname = location.hostname,
} = {}) {
  const context = await getContext();
  assertDemoImport(context, hostname);
  if (!context.auth.currentUser)
    throw Object.assign(new Error('Sign in required'), { code: 'admin/permission' });
  const { db, dbSdk, auth } = context;
  const profile = await dbSdk.getDocFromServer(dbSdk.doc(db, 'users', auth.currentUser.uid));
  if (!profile.exists() || profile.data().role !== 'admin' || profile.data().blocked)
    throw Object.assign(new Error('Admin required'), { code: 'admin/permission' });
  const entries = seedDocuments().filter(({ path }) => {
    const [collection] = path.split('/');
    return path !== 'settings/catalogVersion' && !['wines', 'reviews'].includes(collection);
  });
  if (entries.length > CONFIG.catalog.seedDocumentLimit) throw new Error('Demo budget exceeded');
  let count = 0,
    skipped = 0;
  for (const { path, data } of entries) {
    const [collection, id] = path.split('/');
    const result = await service.save(collection, id, data, { createOnly: true });
    if (result?.skipped) skipped++;
    else count++;
  }
  return { count, skipped };
}
