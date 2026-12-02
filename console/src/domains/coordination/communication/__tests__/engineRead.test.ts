// 2026-11-24 箭10: Agents prepares to read the engine (step 5) with the direct read kept as the way back, per environment, off by default.
import { expect, it } from 'vitest'
import { engineCommunicationOn, engineSnapshot, engineCommunicationOf, ENGINE_COMMUNICATION_KEY, type EngineCommunication } from '../engineRead'
import { STG_ENGINE } from '@/test/engineLive'
const at='2026-11-24T04:00:00Z'
const read: EngineCommunication = {
 exchanges:[{id:'m1',channel:'message',from:'thread:a',to:'thread:b',stages:{sent:{id:'1',source:'agentrt/events',at}},facts:[]} as never],
 members:[{id:'thread:a',label:'A',memberships:[]},{id:'thread:b',label:'B',memberships:[]}],
 coverage:{state:'ready',note:'Engine note.',updatedAt:at,truncated:false,history:{hasOlder:true,note:'Earlier letters exist.'}},
}

it('reads the engine where it serves the route and treats no engine or an unread answer as direct', () => {
 // 2026-12-01 Console audit item 12: the engine's live answer decides, not a table of environments.
 expect(engineCommunicationOn(STG_ENGINE)).toBe(true)
 for (const live of [null, undefined, { routes: [], listed: {} }]) expect(engineCommunicationOn(live)).toBe(false)
})

// 2026-11-24 UI / Engine: every view reads the engine through api/engine.ts (readEngine, engineQueryKey). The first
// version parsed the envelope itself and read evidence fields the engine does not send (route/ok/error).
it('takes the data of a reached answer and says a failed or unreached read as failed, never as empty', () => {
 const reached=(data:EngineCommunication|null, evidence:{source:string;outcome:'read'|'missing'|'error';receivedAt:string;detail?:string}[]=[])=>({reached:true as const,model:'communication',capturedAt:at,identity:null,evidence,data})
 expect(engineCommunicationOf(reached(read)).members).toHaveLength(2)
 expect(()=>engineCommunicationOf(reached(null,[{source:'/api/v1/agentrt/events',outcome:'error',receivedAt:at,detail:'HTTP 502'}]))).toThrow(/agentrt\/events: HTTP 502/)
 // 2026-12-02 PROD engine observation: the shared words for an engine that does not answer are now "UI engine not reached" (were "engine unreachable").
 expect(()=>engineCommunicationOf({reached:false,reason:'HTTP 404',status:404,lastReachedAt:null})).toThrow(/UI engine not reached: HTTP 404/)
 // The read sits under ['engine', …] so the shell drops it when the identity changes.
 expect(ENGINE_COMMUNICATION_KEY[0]).toBe('engine')
})

it('keeps the event channel from the bus facts in engine mode and marks the source', () => {
 const event={id:'bus:1',communication:'e1',channel:'event' as const,stage:'delivered' as const,from:'coordination',to:'console',evidence:{id:'1',source:'bus',at}}
 const s=engineSnapshot(read,null,[event],'Event stream: live.')
 expect(s.exchanges.map(x=>x.channel+':'+x.id)).toEqual(['message:m1','event:e1'])
 expect(s.members.map(m=>m.id)).toEqual(expect.arrayContaining(['thread:a','thread:b','coordination','console']))
 expect(s.coverage).toEqual(expect.objectContaining({state:'ready',updatedAt:at}))
 expect(s.coverage.note).toContain('/engine/v1/communication')
 // Control: no engine answer yet is loading, an engine error is an error.
 expect(engineSnapshot(undefined,null,[],'').coverage.state).toBe('loading')
 expect(engineSnapshot(undefined,new Error('engine communication: HTTP 404'),[],'').coverage.state).toBe('error')
})
