import { afterEach, describe, expect, it, vi } from 'vitest'
import client from '../../../server/product-definitions/gitlab-client.js'
import routes from '../../../server/product-definitions/routes.js'

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  client._setFetch(global.fetch)
  vi.restoreAllMocks()
})

describe('Product Definitions GitLab client', () => {
  it('resolves the latest master SHA before fetching every source file', async () => {
    const fetchMock = vi.fn(async url => {
      if (url.includes('/repository/branches/master')) return json({ commit: { id: 'latest-master-sha' } })
      return new Response('{}', { status: 200 })
    })
    client._setFetch(fetchMock)

    const result = await client.fetchCurrentSources('read-token')
    const sourceRequests = fetchMock.mock.calls.filter(([url]) => url.includes('/repository/files/'))

    expect(result.commitSha).toBe('latest-master-sha')
    expect(sourceRequests.length).toBeGreaterThan(0)
    expect(sourceRequests.every(([url]) => url.includes('ref=latest-master-sha'))).toBe(true)
    expect(sourceRequests.every(([, options]) => options.headers['PRIVATE-TOKEN'] === 'read-token')).toBe(true)
  })

  it('detects direct upstream write access without exposing the token', async () => {
    const fetchMock = vi.fn(async url => {
      if (url.endsWith('/user')) return json({ id: 7, username: 'developer', name: 'Dev User' })
      return json({
        id: 99,
        path_with_namespace: 'prodsec/product-definitions',
        web_url: 'https://gitlab.example/prodsec/product-definitions',
        permissions: { project_access: { access_level: 30 } }
      })
    })
    client._setFetch(fetchMock)

    const result = await client.inspectIdentityAndAccess('super-secret')
    expect(result.canWriteUpstream).toBe(true)
    expect(result.user).toEqual({ id: 7, username: 'developer', name: 'Dev User' })
    expect(JSON.stringify(result)).not.toContain('super-secret')
    expect(fetchMock.mock.calls.every(([, options]) => options.headers['PRIVATE-TOKEN'] === 'super-secret')).toBe(true)
  })

  it('creates a personal fork and waits for asynchronous import completion', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({ id: 200, import_status: 'started' }))
      .mockResolvedValueOnce(json({ id: 200, import_status: 'started' }))
      .mockResolvedValueOnce(json({ id: 200, import_status: 'finished', path_with_namespace: 'viewer/product-definitions', forked_from_project: { id: 99 } }))
    client._setFetch(fetchMock)

    const fork = await client.findOrCreateFork(
      'token',
      { id: 99, path: 'product-definitions' },
      { username: 'viewer' },
      { intervalMs: 0, maxAttempts: 3 }
    )
    expect(fork.path_with_namespace).toBe('viewer/product-definitions')
    expect(fetchMock.mock.calls[1][1].method).toBe('POST')
  })

  it('reuses an identical deterministic branch after a retry', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ message: 'Branch already exists' }, 400))
      .mockResolvedValueOnce(new Response('updated-content', { status: 200 }))
    client._setFetch(fetchMock)

    const result = await client.ensureBranchCommit({
      token: 'token', projectId: 99, branch: 'org-pulse/image-cc-request123', baseSha: 'abc',
      file: 'data/file.json', content: 'updated-content', message: 'Update CC list'
    })
    expect(result).toEqual({ commit: null, reused: true })
  })

  it('rejects a deterministic branch containing different content', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ message: 'Branch already exists' }, 400))
      .mockResolvedValueOnce(new Response('different-content', { status: 200 }))
    client._setFetch(fetchMock)

    await expect(client.ensureBranchCommit({
      token: 'token', projectId: 99, branch: 'org-pulse/image-cc-request123', baseSha: 'abc',
      file: 'data/file.json', content: 'updated-content', message: 'Update CC list'
    })).rejects.toMatchObject({ status: 409, code: 'branch_conflict' })
  })

  it('uses stable, sanitized branch names for idempotent requests', () => {
    expect(client.deterministicBranch('ABC-123_unsafe/value')).toBe('org-pulse/image-cc-abc-123unsafevalue')
    expect(() => client.deterministicBranch('bad')).toThrow('valid client request ID')
  })

  it('creates a direct-project merge request without calling approve or merge APIs', async () => {
    const fetchMock = vi.fn(async (url, options) => {
      const method = options.method || 'GET'
      if (url.endsWith('/user')) return json({ id: 7, username: 'developer', name: 'Dev User' })
      if (/\/projects\/prodsec%2Fproduct-definitions$/.test(url)) {
        return json({
          id: 99, path: 'product-definitions', path_with_namespace: 'prodsec/product-definitions',
          permissions: { project_access: { access_level: 30 } }
        })
      }
      if (url.includes('/repository/commits') && method === 'POST') return json({ id: 'commit-sha' }, 201)
      if (url.includes('/merge_requests?')) return json([])
      if (url.endsWith('/merge_requests') && method === 'POST') {
        return json({ iid: 12, web_url: 'https://gitlab.example/prodsec/product-definitions/-/merge_requests/12' }, 201)
      }
      throw new Error(`Unexpected request ${method} ${url}`)
    })
    client._setFetch(fetchMock)

    const result = await client.submitMergeRequest({
      token: 'token', baseSha: 'abc', clientRequestId: '12345678-abcd',
      file: 'data/file.json', content: '{"updated":true}', commitMessage: 'Update CC list',
      title: 'Update CC list', description: 'Created by Org Pulse'
    })
    expect(result).toMatchObject({ iid: 12, forked: false, reused: false })
    expect(fetchMock.mock.calls.some(([url]) => /\/(approve|merge)$/.test(url))).toBe(false)
  })

  it('rejects preview work when master changed after the report loaded', async () => {
    expect(() => routes.assertBaseSha('new-master-sha', 'old-master-sha')).toThrowError(expect.objectContaining({
      status: 409, code: 'stale_base'
    }))
  })
})
