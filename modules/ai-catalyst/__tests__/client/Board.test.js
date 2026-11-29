import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import Board from '../../client/views/Board.vue'

vi.mock('@shared/client/services/api', () => ({
  apiRequest: vi.fn()
}))

import { apiRequest } from '@shared/client/services/api'

describe('Board', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('renders loading state initially', () => {
    apiRequest.mockReturnValue(new Promise(() => {}))
    const wrapper = mount(Board, {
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
    expect(wrapper.find('.animate-pulse').exists()).toBe(true)
  })

  it('renders header text', () => {
    apiRequest.mockReturnValue(new Promise(() => {}))
    const wrapper = mount(Board, {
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
    expect(wrapper.text()).toContain('Monthly Board')
  })

  it('shows empty state when no candidates', async () => {
    apiRequest
      .mockResolvedValueOnce({ boards: [{ month: '2026-06', candidateCount: 0 }] })
      .mockResolvedValueOnce({ candidates: [], total: 0, month: '2026-06', filtered: 0 })

    const wrapper = mount(Board, {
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

    await flushPromises()
    expect(wrapper.text()).toContain('No candidates found')
  })

  it('renders categories from the board pillar registry', async () => {
    apiRequest
      .mockResolvedValueOnce({ boards: [{ month: '2026-09', candidateCount: 1 }] })
      .mockResolvedValueOnce({
        candidates: [{ uniqueId: 'data-1', title: 'Data Project', category: 'data-science-engineering' }],
        pillars: [{
          pillarKey: 'data-science-engineering',
          title: 'Data Science & Engineering',
          shortTitle: 'Data Science',
          color: '#06b6d4'
        }],
        total: 1
      })

    const wrapper = mount(Board, {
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

    await flushPromises()
    expect(wrapper.text()).toContain('Data Science')
  })

  it('does not issue a duplicate initial candidate request', async () => {
    apiRequest
      .mockResolvedValueOnce({ boards: [{ month: '2026-09', candidateCount: 1 }] })
      .mockResolvedValueOnce({ candidates: [], pillars: [], total: 0 })

    mount(Board, {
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

    await flushPromises()
    expect(apiRequest).toHaveBeenCalledTimes(2)
  })

  it('ignores a stale month response and clears the previous category filter', async () => {
    const requests = []
    apiRequest.mockImplementation((url) => {
      if (url.endsWith('/boards')) {
        return Promise.resolve({
          boards: [
            { month: '2026-09', candidateCount: 1 },
            { month: '2026-08', candidateCount: 1 }
          ]
        })
      }
      let resolve
      const promise = new Promise((res) => { resolve = res })
      requests.push({ url, resolve })
      return promise
    })

    const wrapper = mount(Board, {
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

    await flushPromises()
    expect(requests).toHaveLength(1)
    requests[0].resolve({
      candidates: [{ uniqueId: 'newest', title: 'September project', category: 'model-inference' }],
      pillars: [{ pillarKey: 'model-inference', shortTitle: 'Inference', color: '#3b82f6' }],
      total: 1
    })
    await flushPromises()

    const categoryButton = wrapper.findAll('button').find(button => button.text() === 'Inference')
    await categoryButton.trigger('click')
    await flushPromises()
    expect(requests).toHaveLength(2)
    expect(wrapper.text()).toContain('Inference')

    await wrapper.find('select').setValue('2026-08')
    await flushPromises()
    expect(requests).toHaveLength(3)
    expect(requests[2].url).toBe('/modules/ai-catalyst/boards/2026-08?sort=impact')

    requests[2].resolve({
      candidates: [{ uniqueId: 'august', title: 'August project', category: 'data-science-engineering' }],
      pillars: [{ pillarKey: 'data-science-engineering', shortTitle: 'Data Science', color: '#06b6d4' }],
      total: 1
    })
    await flushPromises()
    requests[1].resolve({
      candidates: [{ uniqueId: 'stale', title: 'Stale project', category: 'model-inference' }],
      pillars: [{ pillarKey: 'model-inference', shortTitle: 'Inference', color: '#3b82f6' }],
      total: 1
    })
    await flushPromises()

    expect(wrapper.text()).toContain('August project')
    expect(wrapper.text()).not.toContain('Stale project')
    expect(wrapper.text()).toContain('Data Science')
  })

  it('renders feasibility verdicts, clamped reasons, distinct gate labels, and remaining sort options', async () => {
    const navigateTo = vi.fn()
    apiRequest
      .mockResolvedValueOnce({ boards: [{ month: '2026-09', candidateCount: 3 }] })
      .mockResolvedValueOnce({
        candidates: [
          {
            uniqueId: 'org/runnable',
            title: 'Runnable POC',
            link: 'https://github.com/org/runnable',
            category: 'model-inference',
            source: 'github',
            impactScore: 9.0,
            feasibilityScore: 4.0,
            feasible: true,
            feasibilityReason: 'Runs locally via containerfile and demo script.',
            boardPassesGate: false,
          },
          {
            uniqueId: 'org/conflict',
            title: 'Conflicting Verdict',
            link: 'https://github.com/org/conflict',
            category: 'agentic-ai',
            source: 'github',
            impactScore: 8.5,
            feasibilityScore: 9.2,
            feasible: false,
            feasibilityReason: 'Needs proprietary weights that cannot be packaged.',
            boardPassesGate: true,
          },
          {
            uniqueId: '',
            title: 'Legacy Unassessed',
            link: 'https://github.com/org/legacy-unassessed',
            category: 'agentic-ai',
            source: 'hn',
            impactScore: 7.0,
            feasibilityScore: 8.0,
            feasible: null,
            feasibilityReason: 'Pending manual build check.',
            boardPassesGate: true,
          },
        ],
        pillars: [],
        total: 3,
      })

    const wrapper = mount(Board, {
      global: {
        provide: {
          moduleNav: { navigateTo, goBack: vi.fn(), params: { value: {} } },
        },
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('Feasible')
    expect(wrapper.text()).toContain('Not feasible')
    expect(wrapper.text()).toContain('Unassessed')
    expect(wrapper.text()).toContain('Gate: Pass')
    expect(wrapper.text()).toContain('Gate: Fail')
    expect(wrapper.text()).not.toContain('Feasibility')

    const reasonEls = wrapper.findAll('[data-testid="feasibility-reason"]')
    expect(reasonEls.map(el => el.text())).toEqual([
      'Runs locally via containerfile and demo script.',
      'Needs proprietary weights that cannot be packaged.',
      'Pending manual build check.',
    ])
    expect(reasonEls.every(el => el.classes().includes('line-clamp-2'))).toBe(true)

    const sortOptions = wrapper.findAll('select').at(-1).findAll('option').map(o => o.element.value)
    expect(sortOptions).toEqual(['impact', 'stars', 'newest'])

    await wrapper.findAll('h3')[0].trigger('click')
    expect(navigateTo).toHaveBeenCalledWith('candidate-detail', { id: 'org/runnable', month: '2026-09' })

    await wrapper.findAll('h3')[2].trigger('click')
    expect(navigateTo).toHaveBeenCalledWith('candidate-detail', { id: 'https://github.com/org/legacy-unassessed', month: '2026-09' })
  })
})
