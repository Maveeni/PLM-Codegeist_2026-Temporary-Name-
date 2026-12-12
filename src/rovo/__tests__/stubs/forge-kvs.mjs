/** A fake @forge/kvs that keeps values in memory. */

export const store = new Map();

export const kvs = {
  get: async (key) => store.get(key),
  set: async (key, value) => {
    store.set(key, value);
  },
};

// storage.js imports this name. The Rovo actions never run a query.
export const WhereConditions = {};
