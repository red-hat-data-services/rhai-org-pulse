import { withTracking } from '@shared/client'

export const routes = {
  'registry': withTracking('releases', 'registry', () => import('./views/RegistryView.vue')),
  'schedule': withTracking('releases', 'schedule', () => import('./views/ScheduleHubView.vue')),
  'plan': withTracking('releases', 'plan', () => import('./views/PlanView.vue')),
  'execute': withTracking('releases', 'execute', () => import('./views/ExecuteView.vue')),
  'feature-detail': withTracking('releases', 'feature-detail', () => import('./views/FeatureDetailView.vue')),
  'deliver': withTracking('releases', 'deliver', () => import('./views/DeliverView.vue')),
  'reports': withTracking('releases', 'reports', () => import('./views/ReportsView.vue')),
  'audit': withTracking('releases', 'audit', () => import('./views/AuditView.vue')),
}
