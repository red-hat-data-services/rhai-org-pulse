import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import CandidateDetail from '../../client/views/CandidateDetail.vue'

vi.mock('@shared/client/services/api', () => ({ apiRequest: vi.fn() }))

import { apiRequest } from '@shared/client/services/api'

const nav = {
  navigateTo: vi.fn(),
  goBack: vi.fn(),
  params: { value: { id: 'org/project' } },
}

function mountWith(candidate) {
  apiRequest.mockResolvedValue(candidate)
  return mount(CandidateDetail, { global: { provide: { moduleNav: nav } } })
}

describe('CandidateDetail feed-field rendering', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('shows a reason shared with the gate only once', async () => {
    const reason = 'The required hardware is unavailable.'
    const wrapper = mountWith({
      title: 'Candidate',
      category: 'agentic-ai',
      feasible: false,
      feasibilityReason: reason,
      boardPassesGate: false,
      boardGateReason: ` ${reason} `,
    })
    await flushPromises()
    expect(wrapper.text().split(reason)).toHaveLength(2)
    expect(wrapper.text()).toContain('Gate: Fail')
  })

  it('does not claim a GPU or Dockerfile stance when the feed says unknown or blank', async () => {
    const wrapper = mountWith({
      title: 'HN item',
      itemType: 'trend',
      source: 'hackernews',
      link: 'https://news.ycombinator.com/item?id=1',
      gpuRequired: null,
      hasDockerfile: null,
      contributors: 0,
      openIssues: 0,
    })
    await flushPromises()

    const paragraphs = wrapper.findAll('p').map(p => p.text())
    expect(paragraphs.filter(t => t === '—')).toHaveLength(2)
    expect(paragraphs).toContain('0')
    // Both contributors and open issues are 0, not missing.
    expect(paragraphs.filter(t => t === '0')).toHaveLength(2)
    expect(wrapper.text()).toContain('Hacker News')
    expect(wrapper.text()).toContain('Hacker News Post')
  })

  it('renders run outcomes as text and only real http(s) values as links', async () => {
    const wrapper = mountWith({
      title: 'Project',
      source: 'github',
      link: 'https://github.com/org/project',
      pocRepo: 'FAILED: Requires PostgreSQL',
      pocImage: 'quay.io/aicatalyst/deepcloak:latest',
      pocReport: 'n/a',
      pocBlog: 'https://example.com/post',
    })
    await flushPromises()

    const hrefs = wrapper.findAll('a').map(a => a.attributes('href'))
    expect(hrefs).toContain('https://github.com/org/project')
    expect(hrefs).toContain('https://example.com/post')
    expect(hrefs.some(h => h.includes('FAILED'))).toBe(false)
    expect(hrefs.some(h => h.includes('quay.io'))).toBe(false)

    expect(wrapper.text()).toContain('POC Repo: FAILED: Requires PostgreSQL')
    expect(wrapper.text()).toContain('POC Image: quay.io/aicatalyst/deepcloak:latest')
    expect(wrapper.text()).not.toContain('POC Report')
  })

  it('styles review history decisions that arrive as verbs', async () => {
    const wrapper = mountWith({
      title: 'Project',
      source: 'github',
      pmReviewHistory: [
        { reviewer: 'reviewer', decision: 'Approve', timestamp: '2026-11-01' },
      ],
    })
    await flushPromises()

    const badge = wrapper.findAll('span').find(s => s.text() === 'Approve')
    expect(badge.classes().join(' ')).toContain('bg-green-100')
  })

  it.each([
    [true, 'Feasible', 'Builds cleanly with podman.', true],
    [false, 'Not feasible', 'Depends on closed vendor SDK.', true],
    [null, 'Unassessed', 'Queued for manual verification.', false],
  ])('renders feasibility verdict %s as %s with full reason and separate gate label', async (feasible, expectedLabel, reason, boardPassesGate) => {
    const wrapper = mountWith({
      title: 'Candidate With Verdict',
      category: 'agentic-ai',
      source: 'github',
      link: 'https://github.com/org/project',
      impactScore: 8.6,
      audienceValue: 9,
      feasibilityScore: 9.1,
      containerReadiness: 8,
      dependencyProfile: 7,
      reproductionConfidence: 8,
      complexitySweetSpot: 7,
      feasible,
      feasibilityReason: reason,
      boardPassesGate,
      boardGateReason: 'Repo feasibility 8.20 meets the >= 7 monthly board gate.',
    })
    await flushPromises()

    const verdict = wrapper.find('[data-testid="feasibility-verdict"]')
    expect(verdict.exists()).toBe(true)
    expect(verdict.text()).toBe(expectedLabel)

    const reasonEl = wrapper.find('[data-testid="feasibility-reason"]')
    expect(reasonEl.exists()).toBe(true)
    expect(reasonEl.text()).toBe(reason)
    expect(reasonEl.classes()).not.toContain('line-clamp-2')

    expect(wrapper.text()).toContain(boardPassesGate ? 'Gate: Pass' : 'Gate: Fail')
    expect(wrapper.text()).not.toContain('Repo feasibility 8.20')
    expect(wrapper.text()).toContain('Audience Value')
    expect(wrapper.text()).not.toContain('Container Readiness')
    expect(wrapper.text()).not.toContain('Dependency Profile')
    expect(wrapper.text()).not.toContain('Reproduction Confidence')
    expect(wrapper.text()).not.toContain('Complexity Sweet Spot')
  })

  it('keeps non-numeric gate explanations (including under repo-feasibility) while omitting numeric feasibility gate prose', async () => {
    const wrapper = mountWith({
      title: 'GPU Operator Autoscaler',
      category: 'model-inference',
      source: 'github',
      feasible: null,
      feasibilityReason: '',
      boardPassesGate: false,
      boardGateBasis: 'repo-feasibility',
      boardGateReason: 'Confirmed feasibility 2 weeks ago. The required hardware is now unavailable.',
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="feasibility-verdict"]').text()).toBe('Unassessed')
    expect(wrapper.text()).toContain('Gate: Fail')
    expect(wrapper.text()).toContain('Confirmed feasibility 2 weeks ago. The required hardware is now unavailable.')
  })

  it('reloads when route month changes and ignores stale out-of-order responses', async () => {
    const requests = []
    apiRequest.mockImplementation(url => new Promise(resolve => {
      requests.push({ url, resolve })
    }))
    const params = ref({ id: 'org/shared', month: '2026-06' })
    const wrapper = mount(CandidateDetail, {
      global: {
        provide: {
          moduleNav: { navigateTo: vi.fn(), goBack: vi.fn(), params },
        },
      },
    })
    await flushPromises()
    expect(requests.map(r => r.url)).toEqual(['/modules/ai-catalyst/candidates/org%2Fshared?month=2026-06'])

    requests[0].resolve({
      title: 'Shared Repo',
      category: 'agentic-ai',
      source: 'github',
      feasible: true,
      feasibilityReason: 'June pass',
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="feasibility-verdict"]').text()).toBe('Feasible')

    // Switch to September, then immediately to October before September resolves.
    params.value = { id: 'org/shared', month: '2026-09' }
    await flushPromises()
    params.value = { id: 'org/shared', month: '2026-10' }
    await flushPromises()
    expect(requests.map(r => r.url)).toEqual([
      '/modules/ai-catalyst/candidates/org%2Fshared?month=2026-06',
      '/modules/ai-catalyst/candidates/org%2Fshared?month=2026-09',
      '/modules/ai-catalyst/candidates/org%2Fshared?month=2026-10',
    ])

    // Resolve October first, then stale September later: October must win.
    requests[2].resolve({
      title: 'Shared Repo',
      category: 'agentic-ai',
      source: 'github',
      feasible: false,
      feasibilityReason: 'October failure',
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="feasibility-verdict"]').text()).toBe('Not feasible')
    expect(wrapper.find('[data-testid="feasibility-reason"]').text()).toBe('October failure')

    requests[1].resolve({
      title: 'Shared Repo',
      category: 'agentic-ai',
      source: 'github',
      feasible: true,
      feasibilityReason: 'Stale September',
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="feasibility-verdict"]').text()).toBe('Not feasible')
    expect(wrapper.find('[data-testid="feasibility-reason"]').text()).toBe('October failure')
  })

  it.each(['2026-06', ''])('passes a supplied board month (%j) when fetching candidate detail', async month => {
    apiRequest.mockResolvedValue({
      title: 'June Snapshot',
      category: 'agentic-ai',
      source: 'github',
      feasible: null,
      feasibilityReason: '',
    })
    mount(CandidateDetail, {
      global: {
        provide: {
          moduleNav: {
            navigateTo: vi.fn(),
            goBack: vi.fn(),
            params: { value: { id: 'org/shared', month } },
          },
        },
      },
    })
    await flushPromises()

    expect(apiRequest).toHaveBeenCalledWith(`/modules/ai-catalyst/candidates/org%2Fshared?month=${month}`)
  })
})
