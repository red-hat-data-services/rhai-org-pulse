import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('@shared/client/services/api.js', () => ({
  apiRequest: vi.fn()
}))

import { apiRequest } from '@shared/client/services/api.js'
import CatalogView from '../../client/views/CatalogView.vue'
import ShowcaseCard from '../../client/components/ShowcaseCard.vue'
import { _resetForTesting } from '../../client/composables/useShowcase.js'

beforeEach(() => {
  _resetForTesting()
  vi.clearAllMocks()
})

function mountCatalog(navOverrides = {}) {
  const nav = {
    navigateTo: vi.fn(),
    goBack: vi.fn(),
    params: { value: {} },
    ...navOverrides,
  }
  const wrapper = mount(CatalogView, {
    global: {
      provide: {
        moduleNav: nav
      }
    }
  })
  return { wrapper, nav }
}

describe('CatalogView', () => {
  it('keeps the API order regardless of sort order values', async () => {
    apiRequest.mockResolvedValue({
      entries: [
        { slug: 'portal-first', title: 'Portal First', sortOrder: 20 },
        { slug: 'portal-second', title: 'Portal Second', sortOrder: 10 }
      ],
      pillars: []
    })

    const { wrapper } = mountCatalog()
    await flushPromises()

    const slugs = wrapper.findAllComponents(ShowcaseCard).map(c => c.props('entry').slug)
    expect(slugs).toEqual(['portal-first', 'portal-second'])
  })

  it('marks only the server-flagged entry as featured, wherever it sits', async () => {
    apiRequest.mockResolvedValue({
      entries: [
        { slug: 'plain', title: 'Plain', sortOrder: 1 },
        { slug: 'flagged', title: 'Flagged', sortOrder: 2, featured: true },
        { slug: 'other', title: 'Other', sortOrder: 3, featured: false }
      ],
      pillars: []
    })

    const { wrapper } = mountCatalog()
    await flushPromises()

    const featuredProps = wrapper.findAllComponents(ShowcaseCard).map(c => c.props('featured'))
    expect(featuredProps).toEqual([false, true, false])
    expect(wrapper.findAll('.bg-yellow-400')).toHaveLength(1)
    expect(wrapper.find('.bg-yellow-400').text()).toBe('Featured')
  })

  it('navigates to the detail view on card click and keyboard activation', async () => {
    apiRequest.mockResolvedValue({
      entries: [{ slug: 'kagenti', title: 'Kagenti', sortOrder: 1 }],
      pillars: []
    })

    const { wrapper, nav } = mountCatalog()
    await flushPromises()

    const card = wrapper.find('[role="button"]')
    await card.trigger('click')
    expect(nav.navigateTo).toHaveBeenCalledWith('showcase-detail', { slug: 'kagenti' })
    nav.navigateTo.mockClear()

    await card.trigger('keydown', { key: 'Enter' })
    expect(nav.navigateTo).toHaveBeenCalledWith('showcase-detail', { slug: 'kagenti' })
    nav.navigateTo.mockClear()

    await card.trigger('keydown', { key: ' ' })
    expect(nav.navigateTo).toHaveBeenCalledWith('showcase-detail', { slug: 'kagenti' })
  })

  it('renders text-first cards and never derives image fetches from repo links', async () => {
    apiRequest.mockResolvedValue({
      entries: [{ slug: 'a', title: 'Alpha', githubUrl: ['https://github.com/org/repo'], publishedAt: null }],
      pillars: []
    })

    const { wrapper } = mountCatalog()
    await flushPromises()

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.findComponent(ShowcaseCard).text()).toContain('Alpha')
  })

  it('shows the real poster and the published date when available', async () => {
    apiRequest.mockResolvedValue({
      entries: [{
        slug: 'b',
        title: 'Beta',
        posterImageUrl: 'https://example.com/poster.png',
        publishedAt: '2026-11-02T09:00:00Z',
      }],
      pillars: []
    })

    const { wrapper } = mountCatalog()
    await flushPromises()

    const img = wrapper.find('img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('https://example.com/poster.png')
    expect(wrapper.text()).toMatch(/Published /)
  })

  it('drops unsafe poster urls instead of rendering them', async () => {
    apiRequest.mockResolvedValue({
      entries: [{ slug: 'c', title: 'Gamma', posterImageUrl: 'javascript:alert(1)' }],
      pillars: []
    })

    const { wrapper } = mountCatalog()
    await flushPromises()

    expect(wrapper.find('img').exists()).toBe(false)
    const hrefs = wrapper.findAll('a').map(a => a.attributes('href'))
    expect(hrefs.some(h => h && h.startsWith('javascript:'))).toBe(false)
  })

  it('filters entries without changing their relative order', async () => {
    apiRequest.mockResolvedValue({
      entries: [
        { slug: 'a', title: 'Alpha', strategyPillarKey: 'agentic-ai', sortOrder: 1 },
        { slug: 'b', title: 'Beta', strategyPillarKey: 'model-inference', sortOrder: 2 },
        { slug: 'c', title: 'Gamma', strategyPillarKey: 'agentic-ai', sortOrder: 3 }
      ],
      pillars: [{ pillarKey: 'agentic-ai', title: 'Agentic AI' }, { pillarKey: 'model-inference', title: 'Model Inference' }]
    })

    const { wrapper } = mountCatalog()
    await flushPromises()

    const tiles = wrapper.findAll('button').filter(b => b.text().includes('Agentic AI'))
    await tiles[0].trigger('click')
    await flushPromises()

    const slugs = wrapper.findAllComponents(ShowcaseCard).map(c => c.props('entry').slug)
    expect(slugs).toEqual(['a', 'c'])
  })
})
