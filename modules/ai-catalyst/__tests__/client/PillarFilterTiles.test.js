import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import PillarFilterTiles from '../../client/components/PillarFilterTiles.vue'

const pillars = [
  { pillarKey: 'agentic-ai', title: 'Agentic AI', shortTitle: 'Agentic', summary: '', sortOrder: 1 },
  { pillarKey: 'model-inference', title: 'Model Inference', shortTitle: 'Inference', summary: '', sortOrder: 2 },
]
const entries = [
  { strategyPillarKey: 'agentic-ai' },
  { strategyPillarKey: 'agentic-ai' },
  { strategyPillarKey: 'model-inference' },
]

function mountTiles(props = {}) {
  return mount(PillarFilterTiles, {
    props: { pillars, entries, selectedPillar: null, totalCount: entries.length, ...props },
  })
}

describe('PillarFilterTiles', () => {
  it('renders a labeled compact select with the same filters and counts', () => {
    const wrapper = mountTiles()

    const select = wrapper.find('select[aria-label="Strategy pillar"]')
    expect(select.exists()).toBe(true)

    const options = select.findAll('option')
    expect(options[0].text()).toBe('All Pillars (3)')
    expect(options.map(o => o.attributes('value'))).toEqual(['', 'agentic-ai', 'model-inference'])
    expect(options[1].text()).toContain('(2)')
    expect(options[2].text()).toContain('(1)')
  })

  it('emits null for the all option and the pillar key otherwise', async () => {
    const wrapper = mountTiles({ selectedPillar: 'agentic-ai' })
    const select = wrapper.find('select[aria-label="Strategy pillar"]')
    expect(select.element.value).toBe('agentic-ai')

    await select.setValue('')
    expect(wrapper.emitted('update:selectedPillar')).toEqual([[null]])

    await select.setValue('model-inference')
    expect(wrapper.emitted('update:selectedPillar')).toEqual([[null], ['model-inference']])
  })

  it('keeps the desktop pill buttons alongside the compact select', () => {
    const wrapper = mountTiles()

    const pills = wrapper.findAll('button').map(b => b.text())
    expect(pills.some(t => t.includes('All Pillars'))).toBe(true)
    expect(pills.some(t => t.includes('Agentic AI'))).toBe(true)
    expect(pills.some(t => t.includes('Model Inference'))).toBe(true)
  })
})
