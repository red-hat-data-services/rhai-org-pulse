import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('@shared/client/services/api.js', () => ({ apiRequest: vi.fn() }))

import { apiRequest } from '@shared/client/services/api.js'
import ShowcaseDetailView from '../../client/views/ShowcaseDetailView.vue'
import ArchitectureFlow from '../../client/components/ArchitectureFlow.vue'
import { _resetForTesting } from '../../client/composables/useShowcase.js'

beforeEach(() => {
  _resetForTesting()
  vi.clearAllMocks()
})

function mountDetail(slug = 'kagenti', params) {
  const nav = {
    navigateTo: vi.fn(),
    goBack: vi.fn(),
    params: params ?? { value: { slug } },
  }
  const wrapper = mount(ShowcaseDetailView, { global: { provide: { moduleNav: nav } } })
  return { wrapper, nav }
}

const baseEntry = {
  slug: 'kagenti',
  title: 'Kagenti',
  shortSummary: 'Multi-agent orchestration on OpenShift.',
  customerProblem: 'Customers want sub-agents in separate pods.',
  solutionSummary: 'A packaged agent orchestration POC.',
  openshiftStory: 'Runs across OpenShift workloads.',
  openSourceStory: 'The engine remains usable outside OpenShift.',
  ubiStory: 'Ships as a UBI-based image.',
  salesNotes: 'Good fit for distributed-agent customer asks.',
  strategyPillarKey: 'agentic-ai',
  lineage: 'both',
  publishedAt: '2026-12-01T10:00:00Z',
  demoVideoUrl: 'https://www.youtube.com/watch?v=abc123DEF-_',
  githubUrl: ['https://github.com/aicatalyst-team/kagenti'],
  quayUrl: ['https://quay.io/repository/aicatalyst/kagenti'],
  blogUrl: '',
  orgPulseUrl: '',
  otherResourceUrls: [],
}

const diagram = {
  description: 'Client calls the agent service on OpenShift',
  nodes: [
    { id: 'client', label: 'Client' },
    { id: 'agent', label: 'Agent service' },
    { id: 'store', label: 'Vector store' },
    { id: 'orphan', label: 'Audit sidecar' },
  ],
  edges: [
    { from: 'client', to: 'agent', label: 'HTTPS' },
    { from: 'agent', to: 'store', label: '' },
  ],
}

describe('ShowcaseDetailView diagram and links', () => {
  it('renders the diagram as escaped text, never as html', async () => {
    apiRequest.mockResolvedValue({
      entry: { ...baseEntry, diagram },
      pillar: null,
    })
    const { wrapper } = mountDetail()
    await flushPromises()

    const flow = wrapper.findComponent(ArchitectureFlow)
    expect(flow.exists()).toBe(true)
    expect(flow.text()).toContain('Client calls the agent service on OpenShift')
    expect(flow.text()).toContain('HTTPS')
    expect(flow.text()).toContain('Agent service')
    // The isolated node stays visible as a standalone component.
    expect(flow.text()).toContain('Audit sidecar')
    // Rendered as a native list, never as injected svg markup.
    expect(flow.find('ul').exists()).toBe(true)
    expect(wrapper.find('iframe').exists()).toBe(false)
    expect(wrapper.find('.mermaid').exists()).toBe(false)
  })

  it('announces edge direction for screen readers', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry, diagram }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()

    const items = wrapper.findAll('[aria-label^="Client connects"]')
    expect(items).toHaveLength(1)
    expect(items[0].attributes('aria-label')).toBe('Client connects to Agent service via HTTPS')
  })

  it('places the architecture section after the solution and before the stories', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry, diagram }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()

    const headings = wrapper.findAll('h2').map(h => h.text())
    expect(headings.indexOf('Architecture')).toBeGreaterThan(headings.indexOf('Solution'))
    expect(headings.indexOf('Architecture')).toBeLessThan(headings.indexOf('OpenShift Story'))
  })

  it('always offers the Showcase permalink for a valid slug, graph or not', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()

    const link = wrapper.findAll('a').find(a => a.attributes('href') === 'https://showcase.redhataicatalyst.com/p/kagenti')
    expect(link).toBeDefined()
    expect(link.attributes('rel')).toBe('noopener noreferrer')
  })

  it('keeps the permalink for underscore and mixed-case slugs, diagram absent', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry, slug: 'demo_v2' }, pillar: null })
    const { wrapper } = mountDetail('demo_v2')
    await flushPromises()

    expect(wrapper.findComponent(ArchitectureFlow).exists()).toBe(false)
    expect(wrapper.findAll('a').map(a => a.attributes('href')))
      .toContain('https://showcase.redhataicatalyst.com/p/demo_v2')

    apiRequest.mockResolvedValue({ entry: { ...baseEntry, slug: 'Demo_v2' }, pillar: null })
    const { wrapper: mixed } = mountDetail('Demo_v2')
    await flushPromises()

    expect(mixed.findAll('a').map(a => a.attributes('href')))
      .toContain('https://showcase.redhataicatalyst.com/p/Demo_v2')
  })

  it('omits the permalink when the slug is not a safe single segment', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry, slug: 'draft idea' }, pillar: null })
    const { wrapper } = mountDetail('draft idea')
    await flushPromises()

    const hrefs = wrapper.findAll('a').map(a => a.attributes('href'))
    expect(hrefs.some(h => h && h.includes('showcase.redhataicatalyst.com/p/'))).toBe(false)
  })

  it('renders only safe http(s) links', async () => {
    apiRequest.mockResolvedValue({
      entry: {
        ...baseEntry,
        demoVideoUrl: 'javascript:alert(1)',
        githubUrl: ['javascript:alert(1)', 'https://user:secret@github.com/org/repo', 'https://github.com/org/repo'],
        blogUrl: 'ftp://example.com/post',
        otherResourceUrls: ['https://example.com/doc'],
      },
      pillar: null,
    })
    const { wrapper } = mountDetail()
    await flushPromises()

    const hrefs = wrapper.findAll('a').map(a => a.attributes('href'))
    expect(hrefs).toContain('https://github.com/org/repo')
    expect(hrefs).toContain('https://example.com/doc')
    expect(hrefs.some(h => h && h.startsWith('javascript:'))).toBe(false)
    expect(hrefs.some(h => h && h.startsWith('ftp://'))).toBe(false)
    // URL userinfo can disguise a host; such links never render.
    expect(hrefs.some(h => h && h.includes('user:secret@'))).toBe(false)
    expect(wrapper.find('iframe').exists()).toBe(false)
    expect(wrapper.find('video').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Open demo')
  })

  it('offers an explicit demo link and embeds only after a click', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry, diagram }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()

    // No giant unloaded player before the prose: only compact links.
    expect(wrapper.find('iframe').exists()).toBe(false)
    const demoLink = wrapper.findAll('a').find(a => a.attributes('href') === 'https://www.youtube.com/watch?v=abc123DEF-_')
    expect(demoLink).toBeDefined()

    const playButton = wrapper.findAll('button').find(b => b.text() === 'Play demo here')
    await playButton.trigger('click')
    const iframe = wrapper.find('iframe')
    expect(iframe.exists()).toBe(true)
    expect(iframe.attributes('src')).toBe('https://www.youtube.com/embed/abc123DEF-_')
  })

  it('shows the published date when the server sends one', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry, publishedAt: '2026-12-01T10:00:00Z' }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()
    expect(wrapper.text()).toMatch(/Published /)

    apiRequest.mockResolvedValue({ entry: { ...baseEntry, publishedAt: null }, pillar: null })
    const { wrapper: undated } = mountDetail('other')
    await flushPromises()
    expect(undated.text()).not.toMatch(/Published /)
  })
})

describe('ShowcaseDetailView prose handling', () => {
  it('renders the unique UBI story alongside the other stories', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()

    const headings = wrapper.findAll('h2').map(h => h.text())
    expect(headings).toContain('UBI Story')
    expect(wrapper.text()).toContain('Ships as a UBI-based image.')
  })

  it('hides a section whose text duplicates an earlier section', async () => {
    apiRequest.mockResolvedValue({
      entry: {
        ...baseEntry,
        openSourceStory: baseEntry.openshiftStory,
        ubiStory: baseEntry.openshiftStory,
      },
      pillar: null,
    })
    const { wrapper } = mountDetail()
    await flushPromises()

    expect(wrapper.text().split('Runs across OpenShift workloads.')).toHaveLength(2)
    const headings = wrapper.findAll('h2').map(h => h.text())
    expect(headings).toContain('OpenShift Story')
    expect(headings).not.toContain('Open Source Story')
    expect(headings).not.toContain('UBI Story')
  })

  it('shows the summary once and hides prose that repeats it', async () => {
    apiRequest.mockResolvedValue({
      entry: { ...baseEntry, customerProblem: baseEntry.shortSummary },
      pillar: null,
    })
    const { wrapper } = mountDetail()
    await flushPromises()

    expect(wrapper.text().split('Multi-agent orchestration on OpenShift.')).toHaveLength(2)
    const headings = wrapper.findAll('h2').map(h => h.text())
    expect(headings).not.toContain('Customer Problem')
  })

  it('suppresses a placeholder summary', async () => {
    apiRequest.mockResolvedValue({ entry: { ...baseEntry, shortSummary: 'n/a' }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()

    expect(wrapper.text()).toContain('Kagenti')
    expect(wrapper.text()).not.toContain('n/a')
    const paragraphs = wrapper.findAll('p').map(p => p.text())
    expect(paragraphs).not.toContain('n/a')
  })

  it('hides placeholder prose but keeps the sections that carry real text', async () => {
    apiRequest.mockResolvedValue({
      entry: {
        ...baseEntry,
        customerProblem: 'n/a',
        openshiftStory: '   ',
        salesNotes: 'none',
      },
      pillar: null,
    })
    const { wrapper } = mountDetail()
    await flushPromises()

    const headings = wrapper.findAll('h2').map(h => h.text())
    expect(headings).not.toContain('Customer Problem')
    expect(headings).not.toContain('OpenShift Story')
    expect(headings).not.toContain('Sales Notes')
    expect(headings).toContain('Solution')
    expect(wrapper.text()).not.toContain('n/a')
  })
})

describe('ShowcaseDetailView request lifecycle', () => {
  it('renders the not-found state for a 404 and keeps the back button', async () => {
    const notFound = new Error('Entry not found')
    notFound.status = 404
    apiRequest.mockRejectedValue(notFound)
    const { wrapper, nav } = mountDetail('draft-idea')
    await flushPromises()

    expect(wrapper.text()).toContain('Entry not found.')
    expect(wrapper.text()).not.toContain('Retry')

    const back = wrapper.findAll('button').find(b => b.text() === 'Back to catalog')
    await back.trigger('click')
    expect(nav.goBack).toHaveBeenCalled()
  })

  it('offers retry for a failed fetch and recovers', async () => {
    apiRequest.mockRejectedValueOnce(new Error('Showcase feed unreachable'))
    apiRequest.mockResolvedValueOnce({ entry: { ...baseEntry }, pillar: null })
    const { wrapper } = mountDetail()
    await flushPromises()

    expect(wrapper.text()).toContain('Showcase feed unreachable')
    await wrapper.findAll('button').find(b => b.text() === 'Retry').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Kagenti')
    expect(wrapper.text()).not.toContain('Showcase feed unreachable')
  })

  it('clears the old slug immediately and ignores stale responses on slug change', async () => {
    const requests = []
    apiRequest.mockImplementation(url => new Promise(resolve => {
      requests.push({ url, resolve })
    }))

    const params = ref({ slug: 'first' })
    const { wrapper } = mountDetail(null, params)
    await flushPromises()

    params.value = { slug: 'second' }
    await flushPromises()
    expect(requests.map(r => r.url)).toEqual([
      '/modules/ai-catalyst/showcase/entries/first',
      '/modules/ai-catalyst/showcase/entries/second',
    ])

    // The newer slug wins even when it resolves first.
    requests[1].resolve({ entry: { ...baseEntry, slug: 'second', title: 'Second Entry' }, pillar: null })
    await flushPromises()
    expect(wrapper.text()).toContain('Second Entry')

    // The stale first response lands afterwards and must be ignored.
    requests[0].resolve({ entry: { ...baseEntry, slug: 'first', title: 'First Entry' }, pillar: null })
    await flushPromises()
    expect(wrapper.text()).toContain('Second Entry')
    expect(wrapper.text()).not.toContain('First Entry')
  })

  it('clears a rendered entry the moment a new slug starts loading', async () => {
    const requests = []
    apiRequest.mockImplementation(() => new Promise(resolve => {
      requests.push({ resolve })
    }))

    const params = ref({ slug: 'first' })
    const { wrapper } = mountDetail(null, params)
    await flushPromises()

    requests[0].resolve({ entry: { ...baseEntry, slug: 'first', title: 'First Entry' }, pillar: null })
    await flushPromises()
    expect(wrapper.text()).toContain('First Entry')

    params.value = { slug: 'second' }
    await flushPromises()
    expect(wrapper.text()).not.toContain('First Entry')
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(true)
  })
})
