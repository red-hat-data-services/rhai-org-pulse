import { withTracking } from '@shared/client'

export const routes = {
  'timeline': withTracking('okr-hub', 'timeline', () => import('./views/TimelineView.vue')),
  'reports': withTracking('okr-hub', 'reports', () => import('./views/ReportsView.vue')),
  'deep-dive': withTracking('okr-hub', 'deep-dive', () => import('./views/DeepDiveView.vue')),
}
