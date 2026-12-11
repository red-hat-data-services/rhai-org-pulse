import { withTracking } from '@shared/client'

export const routes = {
  'recent-runs': withTracking('workflow-validation', 'recent-runs', () => import('./views/RecentRunsView.vue')),
  'overview': withTracking('workflow-validation', 'overview', () => import('./views/OverviewView.vue')),
  'runs': withTracking('workflow-validation', 'runs', () => import('./views/RunsView.vue')),
  'run-detail': withTracking('workflow-validation', 'run-detail', () => import('./views/RunDetailView.vue')),
  'compare': withTracking('workflow-validation', 'compare', () => import('./views/CompareView.vue')),
  'workflows': withTracking('workflow-validation', 'workflows', () => import('./views/WorkflowsView.vue')),
  'workflow-history': withTracking('workflow-validation', 'workflow-history', () => import('./views/WorkflowHistoryView.vue')),
  'activity': withTracking('workflow-validation', 'activity', () => import('./views/ActivityView.vue'))
}
