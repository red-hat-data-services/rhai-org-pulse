import { withTracking } from '@shared/client'

export const routes = {
  'quality-analysis': withTracking('system-health', 'quality-analysis', () => import('./views/QualityAnalysisView.vue')),
  'component-maturity': withTracking('system-health', 'component-maturity', () => import('./views/ComponentMaturityView.vue')),
  'disconnected-repo-detail': withTracking('system-health', 'disconnected-repo-detail', () => import('./views/DisconnectedRepoDetailView.vue')),
  'odh-e2e-health': withTracking('system-health', 'odh-e2e-health', () => import('./views/OdhOperatorE2eHealthView.vue')),
  'e2e-run-detail': withTracking('system-health', 'e2e-run-detail', () => import('./views/E2eRunDetailView.vue')),
  'test-execution': withTracking('system-health', 'test-execution', () => import('./views/TestExecutionView.vue')),
  'test-execution-detail': withTracking('system-health', 'test-execution-detail', () => import('./views/TestExecutionDetailView.vue')),
  'promotion-gates': withTracking('system-health', 'promotion-gates', () => import('./views/PromotionGatesView.vue'))
}
