import { expect, it, vi } from 'vitest'
import { useNightlyPipelines } from '../../client/composables/useNightlyPipelines'
import { apiRequest } from '@shared/client/services/api.js'

vi.mock('@shared/client/services/api.js', () => ({ apiRequest: vi.fn() }))

it('ignores late job results after switching channels', async () => {
  const { loadPipelineJobs, jobs } = useNightlyPipelines()
  const previous = Promise.withResolvers()
  apiRequest.mockReturnValueOnce(previous.promise).mockResolvedValueOnce({ pipeline_id: 2 })
  const pending = loadPipelineJobs(1)
  await loadPipelineJobs(2)
  previous.resolve({ pipeline_id: 1 })
  await pending
  expect(jobs.value.pipeline_id).toBe(2)
})
