/**
 * Report definitions for the releases module.
 * Each entry defines a report card that appears in the Reports hub.
 */
import { defineAsyncComponent } from 'vue'

export const reports = [
  {
    id: 'release-performance',
    label: 'Release Performance',
    description: 'Cross-releases, and competitive comparisons performance dashboard',
    externalUrl: 'https://aidash.app.intlab.redhat.com/'
  },
  {
    id: 'release-readiness',
    label: 'RHOAI Release Readiness',
    description: 'RHOAI Release Readiness and risk highlights.',
    icon: 'Shield',
    tags: ['Executive', 'Readiness', 'RAG'],
    component: defineAsyncComponent(() => import('./ReleaseReadinessDirector.vue'))
  },
  {
    id: 'container-health-index',
    label: 'Container Health Index',
    description: 'Stage/Prod CHI hierarchy by product version → components → images, with grade and last-updated age.',
    icon: 'Shield',
    tags: ['Security', 'CHI', 'Containers'],
    component: defineAsyncComponent(() => import('./ChiHierarchyReport.vue'))
  },
  {
    id: 'cve-sustaining',
    label: 'RHAI Sustaining (CVEs)',
    description: 'Open CVE tracking across RHAI components and versions — due dates, assignee workload, VEX justifications, and trends.',
    icon: 'ShieldAlert',
    tags: ['Security', 'CVE', 'Sustaining'],
    component: defineAsyncComponent(() => import('./CveSustainingReport.vue'))
  },
  {
    id: 'cve-upstream-components',
    label: 'CVE Upstream Components',
    description: 'Open CVE tickets grouped by upstream package and ecosystem, with live Jira searches.',
    icon: 'ShieldAlert',
    tags: ['Security', 'CVE', 'Upstream'],
    component: defineAsyncComponent(() => import('./CveUpstreamComponentsReport.vue'))
  },
  {
    id: 'cve-action-report',
    label: 'CVE Action Report',
    description: 'Component-owned CVE work queue with due dates, review outcomes, intake, and age.',
    icon: 'ShieldAlert',
    tags: ['Security', 'CVE', 'Action'],
    component: defineAsyncComponent(() => import('./CveActionReport.vue'))
  },
  {
    id: 'ai-adoption',
    label: 'AI Adoption Report',
    description: 'Scorecard tracking AI pipeline adoption across components, with release-over-release trends.',
    component: defineAsyncComponent(() => import('./AiAdoptionReport.vue'))
  },
  {
    id: 'rhoai-component-architectures',
    label: 'RHOAI Component Architectures (Multi-Arch)',
    description: 'Multi-architecture build support matrix for RHOAI components per release branch.',
    icon: 'Cpu',
    tags: ['Build', 'Architecture', 'Multi-Arch'],
    component: defineAsyncComponent(() => import('./RhoaiComponentArchitecturesReport.vue'))
  },
  {
    id: 'build-health',
    label: 'Dashboard E2E Build Health',
    description: 'Dashboard E2E build health by release and environment, with recent success trends.',
    icon: 'Activity',
    tags: ['Build', 'CI', 'Health'],
    component: defineAsyncComponent(() => import('./BuildHealthReport.vue'))
  },
  {
    id: 'pre-release-cve',
    label: 'Pre-Release CVE Report',
    description: 'Pre-release CVE blockers grouped by package and component, sourced from the Google Sheets validation tracker.',
    icon: 'ShieldCheck',
    tags: ['Security', 'CVE', 'Pre-Release'],
    component: defineAsyncComponent(() => import('./PreReleaseCveReport.vue'))
  },
  {
    id: 'image-cc-list',
    label: 'Image to CC List',
    description: 'Effective embargoed and non-embargoed Product Definitions CC lists by image, with source links and merge-request workflow.',
    icon: 'Users',
    tags: ['Product Definitions', 'CC Lists', 'Images'],
    component: defineAsyncComponent(() => import('./ImageCcListReport.vue'))
  }
]
