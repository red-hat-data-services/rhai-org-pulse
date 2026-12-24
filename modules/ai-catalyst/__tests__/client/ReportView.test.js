import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ReportView from '../../client/views/ReportView.vue'
import ReportHighlightCards from '../../client/components/ReportHighlightCards.vue'
import CategoryDonutChart from '../../client/components/CategoryDonutChart.vue'
import SourceBarChart from '../../client/components/SourceBarChart.vue'
import LanguageBarChart from '../../client/components/LanguageBarChart.vue'

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn()
}))

import { apiRequest } from '@shared/client/services/api'

const MOCK_BOARDS = {
  boards: [
    { month: '2026-06', candidateCount: 14 },
    { month: '2026-05', candidateCount: 10 }
  ]
}

const MOCK_CANDIDATES = [
  { uniqueId: 'a', title: 'ProjectA', impactScore: 8.5, feasibilityScore: 7.0, category: 'agentic-ai', source: 'github', language: 'Python', stars: 1200, itemType: 'repo' },
  { uniqueId: 'b', title: 'ProjectB', impactScore: 6.0, feasibilityScore: 8.0, category: 'model-inference', source: 'reddit', language: 'TypeScript', stars: null, itemType: 'trend' },
  { uniqueId: 'c', title: 'ProjectC', impactScore: 9.0, feasibilityScore: 9.0, category: 'agentic-ai', source: 'github', language: 'Python', stars: 5000, itemType: 'repo' },
  { uniqueId: 'd', title: 'ProjectD', impactScore: 5.0, feasibilityScore: 5.0, category: 'model-customization', source: 'hn', language: 'Go', stars: 300, itemType: 'repo' }
]

const MOCK_PILLARS = [
  { pillarKey: 'model-inference', title: 'Model Inference', shortTitle: 'Inference', color: '#3b82f6', sortOrder: 1 },
  { pillarKey: 'model-customization', title: 'Model Customization', shortTitle: 'Customization', color: '#a855f7', sortOrder: 2 },
  { pillarKey: 'agentic-ai', title: 'Agentic AI', shortTitle: 'Agentic', color: '#22c55e', sortOrder: 3 },
  { pillarKey: 'management-observability-security', title: 'Mgmt & Security', shortTitle: 'Mgmt', color: '#f59e0b', sortOrder: 4 },
  { pillarKey: 'data-science-engineering', title: 'Data Science & Engineering', shortTitle: 'Data Science', color: '#06b6d4', sortOrder: 5 }
]

function mountReport() {
  return mount(ReportView, {
    global: {
      provide: {
        moduleNav: {
          navigateTo: vi.fn(),
          goBack: vi.fn(),
          params: { value: {} }
        }
      }
    }
  })
}

describe('ReportView', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('renders header and loading state without a scatter chart skeleton', () => {
    apiRequest.mockReturnValue(new Promise(() => {}))
    const wrapper = mountReport()
    expect(wrapper.text()).toContain('Report overview')
    expect(wrapper.find('.animate-pulse').exists()).toBe(true)
    expect(wrapper.find('.h-96').exists()).toBe(false)
    expect(wrapper.findAll('.animate-pulse')).toHaveLength(3)
  })

  it('renders month selector and loads data without the scatter chart', async () => {
    apiRequest
      .mockResolvedValueOnce(MOCK_BOARDS)
      .mockResolvedValueOnce({ candidates: MOCK_CANDIDATES })

    const wrapper = mountReport()
    await flushPromises()

    expect(wrapper.find('select').exists()).toBe(true)
    expect(wrapper.text()).toContain('2026-06')
    expect(wrapper.find('[data-testid="scatter-chart"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="highlight-card"]')).toHaveLength(3)
    expect(apiRequest).toHaveBeenCalledTimes(2)
  })

  it('shows empty state when no candidates', async () => {
    apiRequest
      .mockResolvedValueOnce({ boards: [{ month: '2026-06', candidateCount: 0 }] })
      .mockResolvedValueOnce({ candidates: [] })

    const wrapper = mountReport()
    await flushPromises()

    expect(wrapper.text()).toContain('No candidates')
  })

  it('keeps the newest month data when an older request resolves later', async () => {
    const requests = []
    apiRequest.mockImplementation((url) => {
      if (url.endsWith('/boards')) return Promise.resolve(MOCK_BOARDS)
      let resolve
      const promise = new Promise((res) => { resolve = res })
      requests.push({ url, resolve })
      return promise
    })

    const wrapper = mountReport()
    await flushPromises()
    expect(requests).toHaveLength(1)

    await wrapper.find('select').setValue('2026-05')
    await flushPromises()
    expect(requests).toHaveLength(2)

    requests[1].resolve({
      candidates: [{ uniqueId: 'new', title: 'May project', impactScore: 8, feasibilityScore: 8, category: 'agentic-ai' }],
      pillars: [{ pillarKey: 'agentic-ai', title: 'Agentic AI', shortTitle: 'Agentic', color: '#22c55e' }]
    })
    await flushPromises()
    requests[0].resolve({
      candidates: [{ uniqueId: 'old', title: 'June project', impactScore: 9, feasibilityScore: 9, category: 'model-inference' }],
      pillars: [{ pillarKey: 'model-inference', title: 'Model Inference', shortTitle: 'Inference', color: '#3b82f6' }]
    })
    await flushPromises()

    expect(wrapper.text()).toContain('May project')
    expect(wrapper.text()).not.toContain('June project')
  })
})

describe('ReportHighlightCards', () => {
  it('renders three stat cards without Sweet Spot', () => {
    const wrapper = mount(ReportHighlightCards, {
      props: { candidates: MOCK_CANDIDATES }
    })
    const cards = wrapper.findAll('[data-testid="highlight-card"]')
    expect(cards).toHaveLength(3)
    expect(wrapper.text()).not.toContain('Sweet Spot')
  })

  it('computes correct total count', () => {
    const wrapper = mount(ReportHighlightCards, {
      props: { candidates: MOCK_CANDIDATES }
    })
    expect(wrapper.text()).toContain('4')
    expect(wrapper.text()).toContain('projects discovered')
  })

  it('shows highest impact candidate without feasibility score and emits select on click', async () => {
    const wrapper = mount(ReportHighlightCards, {
      props: { candidates: MOCK_CANDIDATES }
    })
    expect(wrapper.text()).toContain('ProjectC')
    expect(wrapper.text()).toContain('Impact: 9')
    expect(wrapper.text()).not.toContain('Feasibility:')

    const highestCard = wrapper.findAll('[data-testid="highlight-card"]')[1]
    await highestCard.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[MOCK_CANDIDATES[2]]])
  })

  it('shows dominant category', () => {
    const wrapper = mount(ReportHighlightCards, {
      props: { candidates: MOCK_CANDIDATES }
    })
    expect(wrapper.text()).toContain('Agentic')
  })
})

describe('CategoryDonutChart', () => {
  it('renders chart container', () => {
    const wrapper = mount(CategoryDonutChart, {
      props: { candidates: MOCK_CANDIDATES }
    })
    expect(wrapper.find('[data-testid="category-donut"]').exists()).toBe(true)
  })

  it('shows total count', () => {
    const wrapper = mount(CategoryDonutChart, {
      props: { candidates: MOCK_CANDIDATES }
    })
    expect(wrapper.text()).toContain('4')
  })

  it('includes runtime pillars in donut labels and colors', () => {
    const candidates = [...MOCK_CANDIDATES, {
      uniqueId: 'e', title: 'DataScienceProject', impactScore: 8, feasibilityScore: 8,
      category: 'data-science-engineering', source: 'github', language: 'Python', stars: 10
    }]
    const wrapper = mount(CategoryDonutChart, {
      props: { candidates, pillars: MOCK_PILLARS }
    })
    expect(wrapper.vm.chartData.labels).toContain('Data Science')
    expect(wrapper.vm.chartData.datasets[0].backgroundColor).toContain('#06b6d4')
  })
})

describe('SourceBarChart', () => {
  it('renders chart container', () => {
    const wrapper = mount(SourceBarChart, {
      props: { candidates: MOCK_CANDIDATES }
    })
    expect(wrapper.find('[data-testid="source-bar"]').exists()).toBe(true)
  })
})

describe('LanguageBarChart', () => {
  it('renders chart container', () => {
    const wrapper = mount(LanguageBarChart, {
      props: { candidates: MOCK_CANDIDATES }
    })
    expect(wrapper.find('[data-testid="language-bar"]').exists()).toBe(true)
  })

  it('groups rare languages as Other', () => {
    const manyCandidates = [
      { language: 'Python' }, { language: 'Python' }, { language: 'Python' },
      { language: 'TypeScript' }, { language: 'TypeScript' },
      { language: 'Go' }, { language: 'Go' },
      { language: 'Rust' }, { language: 'Java' },
      { language: 'C++' }, { language: 'Ruby' },
      { language: 'Elixir' }, { language: 'Dart' }
    ]
    const wrapper = mount(LanguageBarChart, {
      props: { candidates: manyCandidates }
    })
    // Check that the component computes "Other" group
    const chartData = wrapper.vm.chartData
    expect(chartData.labels).toContain('Other')
    expect(chartData.labels).toHaveLength(7) // Top 6 + Other
  })
})
