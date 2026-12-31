import { defineAsyncComponent, defineComponent, h, markRaw, provide } from 'vue'
import WorkflowLoadProgress from './components/WorkflowLoadProgress.vue'
import { createWorkflowLoadProgress, WORKFLOW_LOAD_PROGRESS } from './composables/useWorkflowLoadProgress'
import { createJiraIssueDetailsLoader, JIRA_ISSUE_DETAILS } from './composables/useJiraIssueDetails'

import { loadReleaseDefault } from './composables/useReleaseDefault'
import './styles/mobile-menu.css'

function trackedView(label, load, usesReleaseDefault = false) {
  const view = defineAsyncComponent(usesReleaseDefault
    ? async () => (await Promise.all([load(), loadReleaseDefault()]))[0]
    : load)
  return markRaw(defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      const progress = createWorkflowLoadProgress()
      provide(WORKFLOW_LOAD_PROGRESS, progress)
      provide(JIRA_ISSUE_DETAILS, createJiraIssueDetailsLoader())
      const renderView = () => h(view, { ...attrs, 'data-wv-mobile-menu': '' })
      return label
        ? () => [h(WorkflowLoadProgress, { progress, label }), renderView()]
        : renderView
    }
  }))
}

export const routes = {
  'recent-runs': trackedView(null, () => import('./views/RecentRunsView.vue'), true),
  'catalog': trackedView(null, () => import('./views/WorkflowCatalogView.vue'), true),
  'catalog-detail': trackedView(null, () => import('./views/WorkflowCatalogDetail.vue'), true),
  'overview': trackedView(null, () => import('./views/OverviewView.vue'), true),
  'runs': trackedView('Loading test runs…', () => import('./views/RunsView.vue'), true),
  'run-detail': trackedView(null, () => import('./views/RunDetailView.vue')),
  'compare': trackedView(null, () => import('./views/CompareView.vue'), true),
  'workflows': trackedView(null, () => import('./views/WorkflowsView.vue'), true),
  'workflow-history': trackedView(null, () => import('./views/WorkflowHistoryView.vue'), true),
  'activity': trackedView(null, () => import('./views/ActivityView.vue'), true),
  'about': trackedView(null, () => import('./views/AboutView.vue'))
}
