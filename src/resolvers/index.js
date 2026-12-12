import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { escalateCase, getAudit, getCase, getPatientHistory, logAction, parseAttachment } from './cases';
import { safeResolver } from './errors';

const resolver = new Resolver();

// Lab case resolvers. Inputs and outputs are documented in docs/backend-api.md.
// safeResolver turns any error into { ok: false, error: { code, message } }.
Object.entries({ parseAttachment, getCase, getPatientHistory, getAudit, logAction, escalateCase }).forEach(
  ([name, fn]) => resolver.define(name, safeResolver(name, fn))
);

resolver.define('getText', (req) => {
  console.log(req);
  return 'Hello, world!';
});

// Temporary smoke test: proves this app can write to and read from Forge storage.
// Call it from the frontend with: invoke('testStorage')
// It needs the `storage:app` scope in manifest.yml, otherwise it returns ok: false.
resolver.define('testStorage', async () => {
  const key = 'ronar-test';

  try {
    // Save a small object. The time lets us confirm we read back this exact write.
    await kvs.set(key, { test: 'hello', time: new Date().toISOString() });

    // Read the same key back from storage.
    const value = await kvs.get(key);

    console.log('[ronar-test] storage OK:', JSON.stringify(value));
    return { ok: true, value };
  } catch (error) {
    // A resolver that throws leaves the UI stuck loading, so return the error instead.
    console.error('[ronar-test] storage FAILED:', error.message);
    return { ok: false, error: error.message };
  }
});

export const handler = resolver.getDefinitions();
