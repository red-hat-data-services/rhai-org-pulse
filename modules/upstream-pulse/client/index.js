import { withTracking } from '@shared/client'

export const routes = {
  'dashboard': withTracking('upstream-pulse', 'dashboard', () => import('./views/Dashboard.vue')),
  'insights': withTracking('upstream-pulse', 'insights', () => import('./views/Insights.vue')),
  'portfolio': withTracking('upstream-pulse', 'portfolio', () => import('./views/Portfolio.vue')),
  'org-detail': withTracking('upstream-pulse', 'org-detail', () => import('./views/OrgDetail.vue')),
  'project-detail': withTracking('upstream-pulse', 'project-detail', () => import('./views/ProjectDetail.vue')),
  'strategy': withTracking('upstream-pulse', 'strategy', () => import('./views/Strategy.vue')),
}
