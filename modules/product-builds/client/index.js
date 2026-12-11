import { withTracking } from '@shared/client'

export const routes = {
  'overview': withTracking('product-builds', 'overview', () => import('./views/OverviewView.vue')),
  'channels': withTracking('product-builds', 'channels', () => import('./views/ChannelsView.vue')),
  'search': withTracking('product-builds', 'search', () => import('./views/SearchResultsView.vue')),
  'release-status': withTracking('product-builds', 'release-status', () => import('./views/ReleaseStatusView.vue')),
  'rhaiis': withTracking('product-builds', 'rhaiis', () => import('./views/ProductView.vue')),
  'rhel-ai': withTracking('product-builds', 'rhel-ai', () => import('./views/ProductView.vue')),
  'base-images': withTracking('product-builds', 'base-images', () => import('./views/ProductView.vue')),
  'builder-images': withTracking('product-builds', 'builder-images', () => import('./views/ProductView.vue')),
  'series-detail': withTracking('product-builds', 'series-detail', () => import('./views/SeriesDetailView.vue')),
  'channel-detail': withTracking('product-builds', 'channel-detail', () => import('./views/ChannelDetailView.vue')),
  'wheel-collections': withTracking('product-builds', 'wheel-collections', () => import('./views/WheelCollectionsView.vue')),
  'drop-detail': withTracking('product-builds', 'drop-detail', () => import('./views/DropDetailView.vue')),
  'artifact-detail': withTracking('product-builds', 'artifact-detail', () => import('./views/ArtifactDetailView.vue')),
  'package-analysis': withTracking('product-builds', 'package-analysis', () => import('./views/PackageAnalysisView.vue')),
  'package-request': withTracking('product-builds', 'package-request', () => import('./views/RequestsView.vue')),
}
