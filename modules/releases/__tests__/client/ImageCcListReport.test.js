import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@shared/client/services/api', () => ({ apiRequest: vi.fn() }))
vi.mock('@shared/client/composables/useImpersonation', () => ({
  useImpersonation: () => ({ isImpersonating: { value: false } })
}))

import { apiRequest } from '@shared/client/services/api'
import ImageCcListReport from '../../client/reports/ImageCcListReport.vue'

const snapshot = {
  source: { project: 'prodsec/product-definitions', branch: 'master', commitSha: 'abc123def456', fetchedAt: '2026-12-18T10:00:00.000Z' },
  modules: [{ id: 'openshift-ai', imageCount: 2, wildcardCount: 1 }],
  aliases: {
    '+rhoai': {
      entries: ['jkoehler', 'lphiri', 'ugiordan'],
      expandedPeople: ['jkoehler', 'lphiri', 'ugiordan'],
      sourceLocation: { file: 'data/openshift/cc_lists.json', line: 3, url: 'https://gitlab.example/alias' }
    },
    '+rhoai-agentops': {
      entries: ['dsaridak', 'czaccari', 'ibaranau'],
      expandedPeople: ['dsaridak', 'czaccari', 'ibaranau'],
      sourceLocation: { file: 'data/openshift/cc_lists.json', line: 4, url: 'https://gitlab.example/agentops-alias' }
    }
  },
  filters: { modules: ['openshift-ai'], jiraComponents: ['AIPCC Ecosystems', 'Pipelines', 'Serving'] },
  rows: [
    {
      id: 'openshift-ai:image-a', module: 'openshift-ai', image: 'image-a', jiraComponent: 'Pipelines', jiraSubComponent: null, jiraComponentDisplay: 'Pipelines',
      cc: {
        nonEmbargoed: {
          sourceType: 'image override', storedValue: ['alice', '+rhoai'], expandedPeople: ['alice', 'jkoehler', 'lphiri', 'ugiordan'], unknownAliases: [],
          aliasDetails: [{ name: '+rhoai', entries: ['jkoehler', 'lphiri', 'ugiordan'], expandedPeople: ['jkoehler', 'lphiri', 'ugiordan'], sourceLocation: { url: 'https://gitlab.example/alias' } }],
          sourceLocation: { file: 'data/openshift/ps_modules.json', line: 20, url: 'https://gitlab.example/non-embargoed' }
        },
        embargoed: {
          sourceType: 'image override', storedValue: ['+rhoai', '+rhoai-agentops'], expandedPeople: ['jkoehler', 'lphiri', 'ugiordan', 'dsaridak', 'czaccari', 'ibaranau'], unknownAliases: [],
          aliasDetails: [
            { name: '+rhoai', entries: ['jkoehler', 'lphiri', 'ugiordan'], expandedPeople: ['jkoehler', 'lphiri', 'ugiordan'], sourceLocation: { url: 'https://gitlab.example/alias' } },
            { name: '+rhoai-agentops', entries: ['dsaridak', 'czaccari', 'ibaranau'], expandedPeople: ['dsaridak', 'czaccari', 'ibaranau'], sourceLocation: { url: 'https://gitlab.example/agentops-alias' } }
          ],
          sourceLocation: { file: 'data/openshift/ps_modules.json', line: 30, url: 'https://gitlab.example/embargoed' }
        }
      }
    },
    {
      id: 'openshift-ai:image-b', module: 'openshift-ai', image: 'image-b', jiraComponent: 'Serving', jiraSubComponent: null, jiraComponentDisplay: 'Serving',
      cc: {
        nonEmbargoed: { sourceType: 'module default', storedValue: [], expandedPeople: [], unknownAliases: [], aliasDetails: [], sourceLocation: { file: 'data/openshift/ps_modules.json', line: 5, url: 'https://gitlab.example/default' } },
        embargoed: { sourceType: 'module default', storedValue: ['+rhoai'], expandedPeople: ['jkoehler', 'lphiri', 'ugiordan'], unknownAliases: [], aliasDetails: [], sourceLocation: { file: 'data/openshift/ps_modules.json', line: 30, url: 'https://gitlab.example/embargoed' } }
      }
    }
  ],
  capabilities: { demoMode: false, canCreateMergeRequest: true }
}

snapshot.rows.push({
  ...structuredClone(snapshot.rows[0]),
  id: 'openshift-ai:rhai/base-image-*-rhel9',
  image: 'rhai/base-image-*-rhel9',
  isWildcard: true,
  jiraComponent: 'AIPCC Ecosystems',
  jiraComponentDisplay: 'AIPCC Ecosystems'
})

function mountReport() {
  return mount(ImageCcListReport, { attachTo: document.body })
}

beforeEach(() => {
  vi.clearAllMocks()
  apiRequest.mockResolvedValue(structuredClone(snapshot))
})

describe('ImageCcListReport', () => {
  it('loads both CC modes and filters images by component and search', async () => {
    const wrapper = mountReport()
    await flushPromises()

    expect(wrapper.text()).toContain('Image to CC List')
    expect(wrapper.text()).toContain('image-a')
    expect(wrapper.text()).toContain('+rhoai-agentops')
    expect(wrapper.text()).toContain('dsaridak')

    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs[0].text()).toBe('Embargoed CC')
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(tabs[0].classes()).toContain('bg-orange-600')

    await tabs[1].trigger('click')
    expect(wrapper.text()).toContain('alice')

    const selects = wrapper.findAll('select')
    await selects[1].setValue('Serving')
    expect(wrapper.text()).not.toContain('image-a')
    expect(wrapper.text()).toContain('image-b')

    await wrapper.get('input[type="search"]').setValue('missing')
    expect(wrapper.text()).toContain('No entries match these filters')
    wrapper.unmount()
  })

  it('matches a concrete image search against wildcard entries', async () => {
    const wrapper = mountReport()
    await flushPromises()

    await wrapper.get('input[type="search"]').setValue('rhai/base-image-cpu-rhel9')
    expect(wrapper.text()).toContain('rhai/base-image-*-rhel9')
    expect(wrapper.text()).toContain('Wildcard')
    expect(wrapper.text()).not.toContain('image-a')

    await wrapper.findAll('button').find(button => button.text() === 'Edit').trigger('click')
    expect(wrapper.text()).toContain('This wildcard pattern')
    await wrapper.get('button[aria-label="Close editor"]').trigger('click')

    await wrapper.get('input[type="search"]').setValue('rhai/unrelated-rhel9')
    expect(wrapper.text()).toContain('No entries match these filters')
    wrapper.unmount()
  })

  it('paginates large result sets and resets to the first page when filters change', async () => {
    const paginatedSnapshot = structuredClone(snapshot)
    paginatedSnapshot.rows = Array.from({ length: 30 }, (_, index) => ({
      ...structuredClone(snapshot.rows[0]),
      id: `openshift-ai:image-${String(index + 1).padStart(2, '0')}`,
      image: `image-${String(index + 1).padStart(2, '0')}`
    }))
    apiRequest.mockResolvedValueOnce(paginatedSnapshot)

    const wrapper = mountReport()
    await flushPromises()

    expect(wrapper.text()).toContain('Showing 1–25 of 30 entries')
    expect(wrapper.text()).toContain('image-25')
    expect(wrapper.text()).not.toContain('image-26')

    await wrapper.get('[data-testid="pagination-next-top"]').trigger('click')
    expect(wrapper.text()).toContain('Showing 26–30 of 30 entries')
    expect(wrapper.text()).toContain('image-26')
    expect(wrapper.text()).not.toContain('image-01')

    await wrapper.get('input[type="search"]').setValue('image-30')
    expect(wrapper.text()).toContain('Page 1 of 1')
    expect(wrapper.text()).toContain('image-30')
    wrapper.unmount()
  })

  it('opens all supported edit scopes and clears the one-time token on close', async () => {
    const wrapper = mountReport()
    await flushPromises()
    const imageRow = wrapper.findAll('tbody tr').find(row => row.text().includes('image-a'))
    await imageRow.get('button').trigger('click')

    expect(wrapper.text()).toContain('This image')
    expect(wrapper.text()).toContain('This Jira component')
    expect(wrapper.text()).toContain('Whole module')
    expect(wrapper.text()).toContain('An alias')
    const token = wrapper.get('input[type="password"]')
    await token.setValue('one-time-token')
    await wrapper.get('button[aria-label="Close editor"]').trigger('click')

    await imageRow.get('button').trigger('click')
    expect(wrapper.get('input[type="password"]').element.value).toBe('')
    wrapper.unmount()
  })

  it('retains rows but disables source links and edits after a failed refresh', async () => {
    apiRequest.mockResolvedValueOnce(structuredClone(snapshot)).mockRejectedValueOnce(new Error('GitLab unavailable'))
    const wrapper = mountReport()
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text().includes('Refresh from Git')).trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Visible values are stale')
    expect(wrapper.text()).toContain('image-a')
    expect(wrapper.findAll('a').some(link => link.attributes('href') === 'https://gitlab.example/embargoed')).toBe(false)
    expect(wrapper.findAll('button').find(button => button.text() === 'Edit').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
