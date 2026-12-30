import { defineAsyncComponent } from 'vue'

export const routes = {
  tracker: defineAsyncComponent(() => import('./Tracker.vue')),
}
