import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { useCveAggregation } from '../../client/reports/composables/useCveAggregation.js'

describe('useCveAggregation Jira links', () => {
  it('includes the RHAI project in generated external JQL links', () => {
    const aggregation = useCveAggregation(
      ref([{
        component: 'Model Serving',
        components: ['Model Serving'],
        versions: ['rhoai-3.4'],
        status: 'In Progress',
        assignee: 'Unassigned',
        duedate: null
      }]),
      ref('https://jira.example/issues/?jql='),
      ref({})
    )

    expect(decodeURIComponent(aggregation.totalOpen_jql.value)).toContain(
      'project in (RHAI, RHAIENG, RHOAIENG, INFERENG, AIPCC)'
    )
    expect(decodeURIComponent(aggregation.openCvesByComponent.value[0].jql)).toContain(
      'project in (RHAI, RHAIENG, RHOAIENG, INFERENG, AIPCC)'
    )
  })

  it('counts release-pending tickets from the filtered cohort with a status-scoped link', () => {
    const issues = [
      { component: 'Model Serving', components: ['Model Serving'], versions: ['rhoai-3.4'], status: 'In Progress', assignee: 'Alice', duedate: null },
      { component: 'Model Serving', components: ['Model Serving'], versions: ['rhoai-3.4'], status: 'Release Pending', assignee: 'Alice', duedate: null },
      { component: 'Pipelines', components: ['Pipelines'], versions: ['rhoai-3.4'], status: 'Release Pending', assignee: 'Bob', duedate: null }
    ]
    const aggregation = useCveAggregation(
      ref(issues),
      ref('https://jira.example/issues/?jql='),
      ref({})
    )

    expect(aggregation.totalOpen.value).toBe(3)
    expect(aggregation.releasePending.value).toBe(2)
    expect(decodeURIComponent(aggregation.releasePending_jql.value)).toContain('status = "Release Pending"')
    expect(decodeURIComponent(aggregation.releasePending_jql.value)).not.toContain('status not in')
    expect(aggregation.openCvesByComponent.value).toEqual([
      expect.objectContaining({ component: 'Model Serving', count: 2, releasePendingCount: 1 }),
      expect.objectContaining({ component: 'Pipelines', count: 1, releasePendingCount: 1 })
    ])
    const modelServingRow = aggregation.openCvesByComponent.value[0]
    expect(decodeURIComponent(modelServingRow.releasePendingJql)).toContain('status = "Release Pending"')
    expect(decodeURIComponent(modelServingRow.releasePendingJql)).toContain('component = "Model Serving"')
    expect(decodeURIComponent(modelServingRow.openNotReleasePendingJql)).toContain('status != "Release Pending"')
    expect(decodeURIComponent(modelServingRow.openNotReleasePendingJql)).toContain('component = "Model Serving"')

    // Mirror the component wiring: filters.filterItems() narrows the records
    // before they reach the composable; activeFilterDisplay only drives JQL.
    const filtered = useCveAggregation(
      ref(issues.filter(issue => issue.component === 'Pipelines')),
      ref('https://jira.example/issues/?jql='),
      ref({ component: ['Pipelines'] })
    )

    expect(filtered.totalOpen.value).toBe(1)
    expect(filtered.releasePending.value).toBe(1)
    expect(decodeURIComponent(filtered.releasePending_jql.value)).toContain('component = "Pipelines"')
  })
})
