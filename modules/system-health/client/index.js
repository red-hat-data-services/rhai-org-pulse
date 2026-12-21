import { defineAsyncComponent } from 'vue'

export const routes = {
  'component-build-release-check-detail': defineAsyncComponent(() => import('./views/ComponentBuildReleaseCheckDetailView.vue')),
  'quality-analysis': defineAsyncComponent(() => import('./views/QualityAnalysisView.vue')),
  'component-maturity': defineAsyncComponent(() => import('./views/ComponentMaturityView.vue')),
  'disconnected-repo-detail': defineAsyncComponent(() => import('./views/DisconnectedRepoDetailView.vue')),
  'odh-e2e-health': defineAsyncComponent(() => import('./views/OdhOperatorE2eHealthView.vue')),
  'e2e-run-detail': defineAsyncComponent(() => import('./views/E2eRunDetailView.vue')),
  'component-build-release-check': defineAsyncComponent(() => import('./views/ComponentBuildReleaseCheckView.vue')),
  'test-execution': defineAsyncComponent(() => import('./views/TestExecutionView.vue')),
  'test-execution-detail': defineAsyncComponent(() => import('./views/TestExecutionDetailView.vue')),
  'promotion-gates': defineAsyncComponent(() => import('./views/PromotionGatesView.vue'))
}
