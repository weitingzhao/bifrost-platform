import type { TimingRun } from '@/api/ciTimings'
import type { DeliveryChain } from '../ciPageModel'

// 2026-12-02 ledger item 22: pipeline names come from GET /delivery/pipelines; this is the chain it gives the platform.
export const platformChain: DeliveryChain = { repo: 'bifrost-platform', ci: 'bifrost-ci-platform', land: 'bifrost-land', stg: 'bifrost-deliver-platform', prod: 'bifrost-deliver-platform-prod', namespace: 'cicd' }

export const timingRun = (): TimingRun => ({
  name:'ci-one', pipeline:'bifrost-ci-platform', revision:'a'.repeat(40), status:'Succeeded',
  created_at:'2026-11-15T20:00:00Z', start_time:'2026-11-15T20:00:00Z', completion_time:'2026-11-15T20:03:19Z',
  params:{}, results:[{name:'api-scope',value:'incremental'},{name:'base-commit',value:'b'.repeat(40)},{name:'api-packages',value:'internal/server internal/mcp'}], skipped:[],
  tasks:[{name:'changes',task:'changes',status:'succeeded',created_at:'2026-11-15T20:00:00Z',finished_at:'2026-11-15T20:00:32Z',results:[{name:'run-modules',value:' api repo '},{name:'scope-why',value:'console keys match base'}],steps:[]},
    {name:'test-api',task:'test-api',status:'succeeded',created_at:'2026-11-15T20:00:35Z',finished_at:'2026-11-15T20:01:29Z',results:[],steps:[{name:'go-test',status:'succeeded',started_at:'2026-11-15T20:00:41Z',finished_at:'2026-11-15T20:01:29Z'}]}],
})
