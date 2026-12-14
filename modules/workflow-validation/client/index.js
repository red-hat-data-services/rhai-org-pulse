import { defineAsyncComponent, defineComponent, h, markRaw, provide } from 'vue'
import WorkflowLoadProgress from './components/WorkflowLoadProgress.vue'
import { createWorkflowLoadProgress, WORKFLOW_LOAD_PROGRESS } from './composables/useWorkflowLoadProgress'

function trackedView(label, load) {
  const view = defineAsyncComponent(load)
  return markRaw(defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      const progress = createWorkflowLoadProgress()
      provide(WORKFLOW_LOAD_PROGRESS, progress)
      return () => [h(WorkflowLoadProgress, { progress, label }), h(view, attrs)]
    }
  }))
}

export const routes = {
  'recent-runs': trackedView('Loading recent runs…', () => import('./views/RecentRunsView.vue')),
  'overview': trackedView('Loading run overview…', () => import('./views/OverviewView.vue')),
  'runs': trackedView('Loading test runs…', () => import('./views/RunsView.vue')),
  'run-detail': trackedView('Loading test details…', () => import('./views/RunDetailView.vue')),
  'compare': trackedView('Loading comparison…', () => import('./views/CompareView.vue')),
  'workflows': trackedView('Loading workflow trends…', () => import('./views/WorkflowsView.vue')),
  'workflow-history': trackedView('Loading workflow history…', () => import('./views/WorkflowHistoryView.vue')),
  'activity': trackedView('Loading Jira issues…', () => import('./views/ActivityView.vue'))
}
