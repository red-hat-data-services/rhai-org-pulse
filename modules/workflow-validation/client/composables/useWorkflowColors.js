import { onMounted, onUnmounted, shallowRef } from 'vue'
import '../styles/workflow-colors.css'

const tones = ['pass', 'fail', 'skip', 'unknown', 'new', 'existing', 'error', 'info', 'purple', 'indigo']

/** Chart.js canvas colors use resolved values, including after a theme change. */
export function useWorkflowColors() {
  const colors = shallowRef(Object.fromEntries(tones.map(tone => [tone, '#64748b'])))
  let observer
  onMounted(() => {
    const root = document.documentElement
    function refresh() {
      const style = getComputedStyle(root)
      colors.value = Object.fromEntries(tones.map(tone => [
        tone, style.getPropertyValue(`--wv-${tone}`).trim() || colors.value[tone]
      ]))
    }
    refresh()
    observer = new MutationObserver(refresh)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
  })
  onUnmounted(() => observer?.disconnect())
  return colors
}
