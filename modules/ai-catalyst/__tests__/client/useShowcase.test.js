import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@shared/client/services/api.js', () => ({
  apiRequest: vi.fn(),
}));

import { apiRequest } from '@shared/client/services/api.js';
import { useShowcase, _resetForTesting } from '../../client/composables/useShowcase.js';

beforeEach(() => {
  _resetForTesting();
  vi.clearAllMocks();
});

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

describe('useShowcase list', () => {
  it('returns reactive state', () => {
    apiRequest.mockResolvedValue({ entries: [], pillars: [], fetchedAt: null, totalEntries: 0 });
    const { entries, pillars, meta, error } = useShowcase();

    expect(entries.value).toEqual([]);
    expect(pillars.value).toEqual([]);
    expect(meta.value).toEqual({ fetchedAt: null, totalEntries: 0 });
    expect(error.value).toBeNull();
  });

  it('loads the catalog on demand', async () => {
    const mockData = {
      entries: [{ slug: 'test', title: 'Test' }],
      pillars: [{ pillarKey: 'agentic-ai', title: 'Agentic AI' }],
      fetchedAt: '2026-06-22T10:00:00Z',
      totalEntries: 1,
    };
    apiRequest.mockResolvedValue(mockData);

    const { entries, pillars, meta, loadEntries } = useShowcase();

    await loadEntries();

    expect(apiRequest).toHaveBeenCalledWith('/modules/ai-catalyst/showcase/entries');
    expect(entries.value).toEqual(mockData.entries);
    expect(pillars.value).toEqual(mockData.pillars);
    expect(meta.value.totalEntries).toBe(1);
  });

  it('sets error on fetch failure and clears it on retry', async () => {
    apiRequest.mockRejectedValueOnce(new Error('Network error'));
    apiRequest.mockResolvedValueOnce({ entries: [{ slug: 'ok' }], pillars: [] });

    const { error, entries, loadEntries } = useShowcase();
    await loadEntries();

    expect(error.value).toBe('Network error');

    await loadEntries();

    expect(error.value).toBeNull();
    expect(entries.value).toEqual([{ slug: 'ok' }]);
  });

  it('ignores a stale list response that resolves after a newer one', async () => {
    const first = deferred();
    const second = deferred();
    apiRequest.mockImplementationOnce(() => first.promise);
    apiRequest.mockImplementationOnce(() => second.promise);

    const { entries, loading, loadEntries } = useShowcase();
    const stale = loadEntries();
    const fresh = loadEntries();

    second.resolve({ entries: [{ slug: 'fresh' }], pillars: [] });
    await fresh;
    expect(entries.value).toEqual([{ slug: 'fresh' }]);
    expect(loading.value).toBe(false);

    first.resolve({ entries: [{ slug: 'stale' }], pillars: [] });
    await stale;
    expect(entries.value).toEqual([{ slug: 'fresh' }]);
  });
});
