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
  modules: [{ id: 'openshift-ai', imageCount: 2 }],
  aliases: {
    '+rhoai': {
      entries: ['security-user'],
      expandedPeople: ['security-user'],
      sourceLocation: { file: 'data/openshift/cc_lists.json', line: 3, url: 'https://gitlab.example/alias' }
    }
  },
  filters: { modules: ['openshift-ai'], jiraComponents: ['Pipelines', 'Serving'] },
  rows: [
    {
      id: 'openshift-ai:image-a', module: 'openshift-ai', image: 'image-a', jiraComponent: 'Pipelines', jiraSubComponent: null, jiraComponentDisplay: 'Pipelines',
      cc: {
        nonEmbargoed: {
          sourceType: 'image override', storedValue: ['alice', '+rhoai'], expandedPeople: ['alice', 'security-user'], unknownAliases: [],
          aliasDetails: [{ name: '+rhoai', entries: ['security-user'], expandedPeople: ['security-user'], sourceLocation: { url: 'https://gitlab.example/alias' } }],
          sourceLocation: { file: 'data/openshift/ps_modules.json', line: 20, url: 'https://gitlab.example/non-embargoed' }
        },
        embargoed: {
          sourceType: 'module default', storedValue: ['+rhoai'], expandedPeople: ['security-user'], unknownAliases: [],
          aliasDetails: [{ name: '+rhoai', entries: ['security-user'], expandedPeople: ['security-user'], sourceLocation: { url: 'https://gitlab.example/alias' } }],
          sourceLocation: { file: 'data/openshift/ps_modules.json', line: 30, url: 'https://gitlab.example/embargoed' }
        }
      }
    },
    {
      id: 'openshift-ai:image-b', module: 'openshift-ai', image: 'image-b', jiraComponent: 'Serving', jiraSubComponent: null, jiraComponentDisplay: 'Serving',
      cc: {
        nonEmbargoed: { sourceType: 'module default', storedValue: [], expandedPeople: [], unknownAliases: [], aliasDetails: [], sourceLocation: { file: 'data/openshift/ps_modules.json', line: 5, url: 'https://gitlab.example/default' } },
        embargoed: { sourceType: 'module default', storedValue: ['+rhoai'], expandedPeople: ['security-user'], unknownAliases: [], aliasDetails: [], sourceLocation: { file: 'data/openshift/ps_modules.json', line: 30, url: 'https://gitlab.example/embargoed' } }
      }
    }
  ],
  capabilities: { demoMode: false, canCreateMergeRequest: true }
}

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
    expect(wrapper.text()).toContain('alice')

    await wrapper.get('[role="tablist"] button:nth-child(2)').trigger('click')
    expect(wrapper.text()).toContain('module default')

    const selects = wrapper.findAll('select')
    await selects[1].setValue('Serving')
    expect(wrapper.text()).not.toContain('image-a')
    expect(wrapper.text()).toContain('image-b')

    await wrapper.get('input[type="search"]').setValue('missing')
    expect(wrapper.text()).toContain('No images match these filters')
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

    expect(wrapper.text()).toContain('Showing 1–25 of 30 images')
    expect(wrapper.text()).toContain('image-25')
    expect(wrapper.text()).not.toContain('image-26')

    await wrapper.get('[data-testid="pagination-next-top"]').trigger('click')
    expect(wrapper.text()).toContain('Showing 26–30 of 30 images')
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
    await wrapper.findAll('button').find(button => button.text() === 'Edit').trigger('click')

    expect(wrapper.text()).toContain('This image')
    expect(wrapper.text()).toContain('This Jira component')
    expect(wrapper.text()).toContain('Whole module')
    expect(wrapper.text()).toContain('An alias')
    const token = wrapper.get('input[type="password"]')
    await token.setValue('one-time-token')
    await wrapper.get('button[aria-label="Close editor"]').trigger('click')

    await wrapper.findAll('button').find(button => button.text() === 'Edit').trigger('click')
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
    expect(wrapper.findAll('a').some(link => link.attributes('href') === 'https://gitlab.example/non-embargoed')).toBe(false)
    expect(wrapper.findAll('button').find(button => button.text() === 'Edit').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
