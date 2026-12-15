import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkflowLoadProgress from '../../client/components/WorkflowLoadProgress.vue'
import { createWorkflowLoadProgress } from '../../client/composables/useWorkflowLoadProgress'

describe('Workflow Validation load progress', () => {
  let wrapper
  let progress
  const bar = () => wrapper.find('[role="progressbar"]')
  const timePasses = async ms => {
    await vi.advanceTimersByTimeAsync(ms)
    await nextTick()
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] })
    progress = createWorkflowLoadProgress()
    wrapper = mount(WorkflowLoadProgress, { props: { progress } })
  })

  afterEach(() => {
    wrapper.unmount()
    vi.useRealTimers()
  })

  it('keeps the bar hidden for a fast cache hit', async () => {
    const load = Promise.withResolvers()
    const request = progress.track('cached-page', () => load.promise)
    await timePasses(100)
    expect(bar().exists()).toBe(false)
    load.resolve('cached')
    await expect(request).resolves.toBe('cached')
    expect(bar().exists()).toBe(false)
  })

  it('uses completed wait times and shows elapsed time when the estimate runs out', async () => {
    const status = wrapper.get('[role="status"]')
    expect(status.text()).toBe('')
    const first = Promise.withResolvers()
    const request = progress.track('recent-estimate', () => first.promise)
    await timePasses(400)
    expect(bar().attributes('aria-valuetext')).toBe('About 5 s left')
    expect(status.text()).toBe('Loading Workflow Validation data… About 5 s left')
    await timePasses(1800)
    expect(status.text()).toBe('Loading Workflow Validation data… About 5 s left')
    first.resolve()
    await request
    await nextTick()
    expect(bar().exists()).toBe(false)
    expect(status.text()).toBe('')

    const second = Promise.withResolvers()
    const repeat = progress.track('recent-estimate', () => second.promise)
    await timePasses(400)
    expect(bar().attributes('aria-valuetext')).toBe('About 2 s left')
    await timePasses(2000)
    expect(status.text()).toBe('Taking longer than estimated. 2 s elapsed')
    expect(bar().attributes('aria-valuetext')).toBe('2 s elapsed')
    second.resolve()
    await repeat
    await nextTick()
    expect(bar().exists()).toBe(false)
  })

  it('continues while another request is pending and clears on cancel or failure', async () => {
    const controller = new AbortController()
    const first = Promise.withResolvers()
    const second = Promise.withResolvers()
    const request = progress.track('parallel-one', () => first.promise, controller.signal)
    const other = progress.track('parallel-two', () => second.promise).catch(error => error.message)
    await timePasses(400)
    controller.abort()
    await nextTick()
    expect(bar().exists()).toBe(true)
    second.reject(new Error('Request failed'))
    await expect(other).resolves.toBe('Request failed')
    await nextTick()
    expect(bar().exists()).toBe(false)
    first.resolve()
    await request
    await flushPromises()
    expect(bar().exists()).toBe(false)
  })

  it('keeps the inline bar visible between requests until the results finish loading', async () => {
    await wrapper.setProps({ inline: true, loading: true })
    await timePasses(400)
    expect(bar().exists()).toBe(false)
    const options = Promise.withResolvers()
    const first = progress.track('load-options', () => options.promise)
    await timePasses(400)
    const indicator = bar().element
    expect(indicator).toBeTruthy()

    options.resolve()
    await first
    await timePasses(100)
    expect(bar().element).toBe(indicator)
    expect(bar().attributes('aria-valuetext')).toMatch(/About \d+ s left/)

    const results = Promise.withResolvers()
    const second = progress.track('load-results', () => results.promise)
    await nextTick()
    expect(bar().element).toBe(indicator)
    await wrapper.setProps({ loading: false })
    expect(bar().exists()).toBe(false)
    results.resolve()
    await second
  })
})
