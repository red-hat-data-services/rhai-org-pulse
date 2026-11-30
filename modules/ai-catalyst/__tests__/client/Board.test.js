import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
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

    expect(wrapper.text()).not.toContain('Feasibility')

    const cards = wrapper.findAllComponents({ name: 'CandidateCard' })
    const cardByTitle = title => cards.find(c => c.find('h3').text() === title)

    const runnableCard = cardByTitle('Runnable POC')
    expect(runnableCard.find('[data-testid="feasibility-verdict"]').text()).toBe('Feasible')
    expect(runnableCard.find('[data-testid="feasibility-reason"]').text()).toBe('Runs locally via containerfile and demo script.')
    expect(runnableCard.find('[data-testid="feasibility-reason"]').classes()).toContain('line-clamp-2')
    expect(runnableCard.text()).toContain('Gate: Fail')

    const conflictCard = cardByTitle('Conflicting Verdict')
    expect(conflictCard.find('[data-testid="feasibility-verdict"]').text()).toBe('Not feasible')
    expect(conflictCard.find('[data-testid="feasibility-reason"]').text()).toBe('Needs proprietary weights that cannot be packaged.')
    expect(conflictCard.find('[data-testid="feasibility-reason"]').classes()).toContain('line-clamp-2')
    expect(conflictCard.text()).toContain('Gate: Pass')

    const unassessedCard = cardByTitle('Legacy Unassessed')
    expect(unassessedCard.find('[data-testid="feasibility-verdict"]').text()).toBe('Unassessed')
    expect(unassessedCard.find('[data-testid="feasibility-reason"]').text()).toBe('Pending manual build check.')
    expect(unassessedCard.find('[data-testid="feasibility-reason"]').classes()).toContain('line-clamp-2')
    expect(unassessedCard.text()).toContain('Gate: Pass')

    const sortOptions = wrapper.findAll('select').at(-1).findAll('option').map(o => o.element.value)
    expect(sortOptions).toEqual(['impact', 'stars', 'newest'])

    await runnableCard.find('h3').trigger('click')
    expect(navigateTo).toHaveBeenCalledWith('candidate-detail', { id: 'org/runnable', month: '2026-09' })

    await unassessedCard.find('h3').trigger('click')
    expect(navigateTo).toHaveBeenCalledWith('candidate-detail', { id: 'https://github.com/org/legacy-unassessed', month: '2026-09' })
  })

  it('restores selected month from route params and syncs month changes back to the URL', async () => {
    const updateParams = vi.fn()
    const params = ref({ month: '2026-05' })
    apiRequest.mockImplementation(async url => {
      if (url.endsWith('/boards')) {
        return {
          boards: [
            { month: '2026-09', candidateCount: 1 },
            { month: '2026-05', candidateCount: 1 },
          ],
        }
      }
      const month = url.includes('2026-05') ? '2026-05' : '2026-09'
      return {
        candidates: [{ uniqueId: `org/${month}`, title: `Project ${month}`, category: 'agentic-ai', source: 'github' }],
        pillars: [],
        total: 1,
      }
    })

    const wrapper = mount(Board, {
      global: {
        provide: {
          moduleNav: {
            navigateTo: vi.fn(),
            goBack: vi.fn(),
            updateParams,
            params,
          },
        },
      },
    })
    await flushPromises()

    expect(wrapper.find('select').element.value).toBe('2026-05')
    expect(wrapper.text()).toContain('Project 2026-05')

    params.value = {}
    await flushPromises()
    expect(wrapper.find('select').element.value).toBe('2026-09')
    expect(wrapper.text()).toContain('Project 2026-09')

    await wrapper.find('select').setValue('2026-05')
    await flushPromises()
    expect(updateParams).toHaveBeenCalledWith({ month: '2026-05' }, { push: false })
  })
})
