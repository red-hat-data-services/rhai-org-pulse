import { withTracking } from '@shared/client'

export const routes = {
  'kanban': withTracking('customer-insights', 'kanban', () => import('./views/KanbanView.vue')),
  'dashboard': withTracking('customer-insights', 'dashboard', () => import('./views/DashboardView.vue')),
  'roadmap': withTracking('customer-insights', 'roadmap', () => import('./views/RoadmapView.vue')),
  'rfe-creator': withTracking('customer-insights', 'rfe-creator', () => import('./views/RfeCreatorView.vue')),
  'import': withTracking('customer-insights', 'import', () => import('./views/ImportView.vue')),
}

export { default as OnboardingModal } from './components/OnboardingModal.vue'
