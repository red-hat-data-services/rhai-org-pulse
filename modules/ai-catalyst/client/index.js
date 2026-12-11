import { withTracking } from '@shared/client'

export const routes = {
  'board': withTracking('ai-catalyst', 'board', () => import('./views/Board.vue')),
  'candidate-detail': withTracking('ai-catalyst', 'candidate-detail', () => import('./views/CandidateDetail.vue')),
  'report': withTracking('ai-catalyst', 'report', () => import('./views/ReportView.vue')),
  'catalog': withTracking('ai-catalyst', 'catalog', () => import('./views/CatalogView.vue')),
  'showcase-detail': withTracking('ai-catalyst', 'showcase-detail', () => import('./views/ShowcaseDetailView.vue')),
}
