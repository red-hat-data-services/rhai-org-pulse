import { defineAsyncComponent, defineComponent, h, markRaw, provide } from 'vue'
import WorkflowLoadProgress from './components/WorkflowLoadProgress.vue'
import { createWorkflowLoadProgress, WORKFLOW_LOAD_PROGRESS } from './composables/useWorkflowLoadProgress'
import { createJiraIssueDetailsLoader, JIRA_ISSUE_DETAILS } from './composables/useJiraIssueDetails'

function trackedView(label, load) {
  const view = defineAsyncComponent(load)
  return markRaw(defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      const progress = createWorkflowLoadProgress()
      provide(WORKFLOW_LOAD_PROGRESS, progress)
      provide(JIRA_ISSUE_DETAILS, createJiraIssueDetailsLoader())
      return label
        ? () => [h(WorkflowLoadProgress, { progress, label }), h(view, attrs)]
        : () => h(view, attrs)
    }
  }))
}

export const routes = {
  'recent-runs': trackedView(null, () => import('./views/RecentRunsView.vue')),
  'catalog': trackedView(null, () => import('./views/WorkflowCatalogView.vue')),
  'catalog-detail': trackedView(null, () => import('./views/WorkflowCatalogDetail.vue')),
  'overview': trackedView(null, () => import('./views/OverviewView.vue')),
  'runs': trackedView('Loading test runs…', () => import('./views/RunsView.vue')),
  'run-detail': trackedView(null, () => import('./views/RunDetailView.vue')),
  'compare': trackedView(null, () => import('./views/CompareView.vue')),
  'workflows': trackedView(null, () => import('./views/WorkflowsView.vue')),
  'workflow-history': trackedView(null, () => import('./views/WorkflowHistoryView.vue')),
  'activity': trackedView(null, () => import('./views/ActivityView.vue'))
}
