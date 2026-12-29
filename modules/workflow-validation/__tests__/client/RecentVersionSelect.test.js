import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import RecentVersionSelect from '../../client/components/RecentVersionSelect.vue'
describe('Recent Runs version selector', () => {
  it('shows sorted unique choices, selects several, and clears to All versions', async () => {
    const wrapper = mount(RecentVersionSelect, { props: { options: ['3.6.0-ea.1', '3.5.2', '3.6.0', '3.6.0 EA1', '3.6'], modelValue: [] } })
    await wrapper.get('button').trigger('click')
    expect(wrapper.findAll('label').slice(1).map(label => label.text())).toEqual(['All versions', '3.6.0', '3.6.0-ea.1', '3.5.2'])
    const inputs = wrapper.findAll('input')
    await inputs[1].setValue(true)
    await wrapper.setProps({ modelValue: wrapper.emitted('update:modelValue').at(-1)[0] })
    await inputs[3].setValue(true)
    expect(wrapper.emitted('update:modelValue').at(-1)[0]).toEqual(['3.6.0', '3.5.2'])
    await wrapper.setProps({ modelValue: ['3.6.0', '3.5.2'] })
    await inputs[0].setValue(true)
    expect(wrapper.emitted('update:modelValue').at(-1)[0]).toEqual([])
    wrapper.unmount()
  })
  it('keeps individual labels when every selected patch belongs to the same phase', () => {
    const versions = ['3.6.0', '3.6.1']
    const wrapper = mount(RecentVersionSelect, { props: { options: versions, modelValue: versions } })
    expect(wrapper.get('button').text()).toBe('3.6.1, 3.6 GA▾')
    wrapper.unmount()
  })
  it('limits the selection to 50 and lets users clear one before selecting another', async () => {
    const versions = Array.from({ length: 51 }, (_, index) => `3.6.${index}`)
    const wrapper = mount(RecentVersionSelect, { props: { options: versions, modelValue: versions.slice(0, 50) } })
    await wrapper.get('button').trigger('click')
    const checkbox = version => wrapper.findAll('label').find(label => label.text() === version).get('input')
    expect(checkbox('3.6.50').element.disabled).toBe(true)
    expect(checkbox('3.6.49').element.disabled).toBe(false)
    await checkbox('3.6.49').setValue(false)
    await wrapper.setProps({ modelValue: wrapper.emitted('update:modelValue').at(-1)[0] })
    expect(checkbox('3.6.50').element.disabled).toBe(false)
    await checkbox('3.6.50').setValue(true)
    expect(wrapper.emitted('update:modelValue').at(-1)[0]).toHaveLength(50)
    wrapper.unmount()
  })
  it('gives each instance distinct label and popup associations', async () => {
    const wrapper = mount({ components: { RecentVersionSelect }, template: '<div><RecentVersionSelect /><RecentVersionSelect /></div>' })
    const triggers = wrapper.findAll('button')
    expect(new Set(triggers.map(trigger => trigger.attributes('aria-labelledby'))).size).toBe(2)
    expect(new Set(triggers.map(trigger => trigger.attributes('aria-controls'))).size).toBe(2)
    for (const trigger of triggers) {
      await trigger.trigger('click')
      const popup = wrapper.findAll('[role="group"]').find(group => group.attributes('id') === trigger.attributes('aria-controls'))
      expect(popup.attributes('aria-labelledby')).toBe(trigger.attributes('aria-labelledby'))
    }
    wrapper.unmount()
  })
  it('opens with ArrowDown and closes with Escape or outside focus', async () => {
    const wrapper = mount(RecentVersionSelect, { attachTo: document.body, props: { options: ['3.6.0'] } })
    await wrapper.get('button').trigger('keydown.down')
    expect(document.activeElement).toBe(wrapper.get('input').element)
    await wrapper.get('input').trigger('keydown.esc')
    expect(wrapper.get('button').attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(wrapper.get('button').element)
    await wrapper.get('button').trigger('click')
    document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('input').exists()).toBe(false)
    wrapper.unmount()
  })
})
