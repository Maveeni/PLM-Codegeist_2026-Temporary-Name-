/**
 * Test-only import hook (never imported by the app).
 *  1. Sends @forge/api and @forge/kvs to in-memory fakes.
 *  2. Adds ".js" to imports such as './errors', which the Forge bundler allows
 *     but plain Node does not.
 */
import { registerHooks } from 'node:module';

const STUBS = {
  '@forge/api': new URL('./stubs/forge-api.mjs', import.meta.url).href,
  '@forge/kvs': new URL('./stubs/forge-kvs.mjs', import.meta.url).href,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (STUBS[specifier]) {
      return { url: STUBS[specifier], shortCircuit: true };
    }
    const needsExtension = specifier.startsWith('.') && !/\.m?js$/.test(specifier);
    return nextResolve(needsExtension ? `${specifier}.js` : specifier, context);
  },
});
