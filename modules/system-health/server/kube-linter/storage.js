const REPORTS_KEY = 'system-health/kube-linter/reports.json';
const REPORTS_ALTERNATE_KEY = 'system-health/kube-linter/reports-alternate.json';
const LAST_FETCH_KEY = 'system-health/kube-linter/last-fetch.json';
const LAST_FETCH_ALTERNATE_KEY = 'system-health/kube-linter/last-fetch-alternate.json';

// Core writes storage files in place. Alternate slots so a failed or in-progress
// write can never truncate the last published record. No pointer file is needed.
function createRecord(storage, keys) {
  async function latest() {
    const copies = await Promise.all(keys.map(async (key, index) => {
      let value;
      try {
        value = await storage.readFromStorage(key);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return null; // A torn JSON write isn't a published record.
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      const { storageRevision: revision = 0, ...data } = value;
      return Number.isSafeInteger(revision) && revision >= 0 ? { index, revision, data } : null;
    }));
    return copies.reduce((best, copy) => copy && (!best || copy.revision > best.revision) ? copy : best, null);
  }

  return {
    async read() { return (await latest())?.data ?? null; },
    // The scheduler serializes writes; readers can continue using the other slot.
    async write(data) {
      const current = await latest();
      const next = current ? 1 - current.index : 0;
      await storage.writeToStorage(keys[next], { ...data, storageRevision: (current?.revision ?? 0) + 1 });
    }
  };
}

function createKubeLinterStorage(storage) {
  return {
    reports: createRecord(storage, [REPORTS_KEY, REPORTS_ALTERNATE_KEY]),
    lastFetch: createRecord(storage, [LAST_FETCH_KEY, LAST_FETCH_ALTERNATE_KEY])
  };
}

module.exports = { REPORTS_KEY, REPORTS_ALTERNATE_KEY, LAST_FETCH_KEY, LAST_FETCH_ALTERNATE_KEY, createKubeLinterStorage };
