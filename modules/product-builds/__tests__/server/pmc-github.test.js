import { describe, it, expect, vi, beforeEach } from 'vitest'

const { createGithubClient, clearPmcCaches } = require('../../server/release-epic')._testExports

const SHA = 'a'.repeat(40)
const NEXT_SHA = 'b'.repeat(40)
const repo = 'red-hat-data-services/aipcc-product-management-configs'

function fakeGithub(handlers, getToken = () => 'installation-token') {
  const calls = []
  const fetchFn = vi.fn(async (url, options) => {
    const path = new URL(url).pathname + new URL(url).search
    calls.push({ path, options })
    const result = handlers(path, options)
    if (result === undefined) throw new Error(`Unexpected GitHub request: ${path}`)
    return {
      ok: result.status === undefined || result.status === 200,
      status: result.status || 200,
      json: async () => result.body,
      text: async () => result.body,
    }
  })
  return { client: createGithubClient({ repository: repo, getToken, fetchFn }), calls }
}

describe('GitHub PMC reads', () => {
  beforeEach(clearPmcCaches)
  it('pins directory and YAML reads to one SHA and refreshes the installation token', async () => {
    let token = 'first-token'
    const { client, calls } = fakeGithub((path) => {
      if (path.endsWith('/commits/main')) return { body: { sha: SHA } }
      if (path.endsWith(`/contents?ref=${SHA}`)) return { body: [{ type: 'dir', path: 'rhaiis' }] }
      if (path.endsWith(`/contents/rhaiis?ref=${SHA}`)) return { body: [
        { type: 'file', path: 'rhaiis/owners.yaml' },
        { type: 'dir', path: 'rhaiis/3.6' },
      ] }
      if (path.includes('/contents/') && path.endsWith(`?ref=${SHA}`)) return { body: `content of ${path}` }
    }, () => token)

    const catalog = await client.repositoryCatalog('main')
    expect(catalog).toMatchObject({ sha: SHA, products: [{ key: 'rhaiis', branches: [{ branch: '3.6' }] }] })
    token = 'refreshed-token'
    const snapshot = await client.snapshot('main')
    expect(snapshot.sha).toBe(SHA)
    expect(snapshot.files).toHaveProperty('owners-groups.yaml')
    expect(snapshot.files).toHaveProperty('rhaiis/owners.yaml')
    expect(snapshot.files).toHaveProperty('rhaiis/3.6/config.yaml')
    expect(calls.filter(call => call.path.includes('/contents/')).every(call => call.path.endsWith(`?ref=${SHA}`))).toBe(true)
    expect(calls.at(-1).options.headers.Authorization).toBe('Bearer refreshed-token')
    expect(calls.find(call => call.path.includes('/config.yaml')).options.headers.Accept).toBe('application/vnd.github.raw+json')
    expect(calls.filter(call => call.path.endsWith('/commits/main'))).toHaveLength(1)
  })

  it('force refreshes a ref and reads the new commit rather than stale files', async () => {
    let current = SHA
    const { client, calls } = fakeGithub((path) => {
      if (path.endsWith('/commits/main')) return { body: { sha: current } }
      if (path.includes('/contents/')) return { body: 'yaml' }
    })
    const paths = ['owners-groups.yaml']
    expect((await client.selective('main', paths)).sha).toBe(SHA)
    current = NEXT_SHA
    expect((await client.selective('main', paths)).sha).toBe(SHA)
    expect((await client.selective('main', paths, true)).sha).toBe(NEXT_SHA)
    expect(calls.filter(call => call.path.endsWith('/commits/main'))).toHaveLength(2)
    expect(calls.some(call => call.path.endsWith(`?ref=${NEXT_SHA}`))).toBe(true)
  })

  it('ignores only missing optional RHEL AI config families', async () => {
    const { client } = fakeGithub(path => {
      if (path.endsWith('/commits/main')) return { body: { sha: SHA } }
      if (path.includes('/config-disk-images.yaml')) return { status: 404 }
      if (path.includes('/owners.yaml')) return { status: 404 }
      if (path.includes('/contents/')) return { body: 'yaml' }
    })
    expect((await client.selective('main', [
      'rhelai/3.6/config-containers.yaml',
      'rhelai/3.6/config-disk-images.yaml',
    ])).files).toHaveProperty('rhelai/3.6/config-containers.yaml')
    await expect(client.selective('main', ['rhelai/owners.yaml'])).rejects.toThrow(/HTTP 404/)
  })

  it('fetches GitHub PRs and distinguishes merged from closed', async () => {
    const { client, calls } = fakeGithub(path => {
      if (!path.includes('/pulls?')) return
      return { body: [
        { number: 42, title: 'RHAI-123: release', state: 'closed', merged_at: '2026-10-16T00:00:00Z', html_url: `https://github.com/${repo}/pull/42`, head: { ref: 'RHAI-123' }, created_at: '2026-10-15T00:00:00Z' },
        { number: 43, state: 'closed', merged_at: null, head: { ref: 'other' } },
      ] }
    })
    const prs = await client.listPullRequests()
    expect(prs).toMatchObject([
      { number: 42, state: 'merged', url: `https://github.com/${repo}/pull/42`, source_branch: 'RHAI-123' },
      { number: 43, state: 'closed' },
    ])
    expect(calls[0].path).toContain('state=all')
    expect(calls[0].path).toContain('sort=updated')
    expect(await client.listPullRequests()).toEqual(prs)
    expect(calls).toHaveLength(1)
  })

  it('paginates PRs until the first short page', async () => {
    const { client, calls } = fakeGithub(path => {
      const page = new URL(`https://api.github.com${path}`).searchParams.get('page')
      if (page === '1') return { body: Array.from({ length: 100 }, (_, index) => ({ number: index + 1, state: 'open' })) }
      if (page === '2') return { body: [{ number: 101, state: 'closed' }] }
    })
    expect((await client.listPullRequests()).map(item => item.number)).toHaveLength(101)
    expect(calls).toHaveLength(2)
  })

  it('fails without a token and does not fall back to GitLab', async () => {
    const { client, calls } = fakeGithub(() => { throw new Error('should not fetch') }, () => null)
    await expect(client.resolveRef('main')).rejects.toThrow(/GITHUB_TOKEN/)
    expect(calls).toHaveLength(0)
    expect(() => createGithubClient({ repository: 'not-a-repo' })).toThrow(/PMC_GITHUB_REPOSITORY/)
  })
})
