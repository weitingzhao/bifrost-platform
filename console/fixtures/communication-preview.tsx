import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DOMAIN_GLYPH } from '../src/domains/owner/city/gen2/content/domainGlyphs'
import { roomLandmark } from '../src/domains/coordination/communication/roomLandmarks'
import { AgentWorld, WorkingStudio, exchangesOf, withLetters, type Member, type CommunicationFact, type Stage, type LetterRow } from '@bifrost/ui/communication'
import '@fontsource-variable/geist'
// The host's appearance tokens (light and dark), as the Console sets them; ?theme=dark previews the night.
import '../src/styles/opsAppearance.css'
document.documentElement.dataset.opsTheme = new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light'
const members: Member[] = ([
  ['orion','Orion','coordination','owner'],['lyra','Lyra','coordination','temporary'],
  ['atlas','Atlas','compute','owner'],['vega','Vega','compute','temporary'],
  ['nova','Nova','audit','owner'],['vale','Vale','audit','temporary'],['juno','Juno',null,'temporary'],
] as [string,string,string|null,string][]).map(([id,label,domain,role])=>({id,label,memberships:[{seat:id,organization:'Platform',domain,role:role as 'owner'|'temporary'}],...(id==='atlas'||id==='vega'?{tool:'codex'}:{tool:'claude'}),...(id==='juno'?{}:{mailbox:'registered' as const})}))
const times=['22:42:00','22:42:04','22:42:08','22:42:12','22:42:16']
// ?letters=1 lays an illustrative letters read over the scenario: an ask to the Owner, open and answered asks, a
// thread linked by reply_to and one by about, a long letter, one with a masked secret, and a bus relay with no summary.
const letter=(id:string,from:string,to:string,kind:string,at:string,summary:string,text:string,more:Partial<LetterRow>={}):LetterRow=>({message_id:id,from,to,kind,at:'2026-11-22T'+at+'Z',summary,text,read_at:null,answered_at:null,waited_seconds:null,...more})
const LETTERS:LetterRow[]=[
  letter('demo-m-014','orion','atlas','ask','22:42:00','Prepare a build worker','Atlas, please prepare one build worker for the integration run.\nIt needs the release toolchain and 8 GB of memory.',{type:'ask',waited_seconds:16,about:['build-worker']}),
  letter('demo-m-010','nova','owner','ask','19:10:00','Approve the audit sampling rule','The audit line proposes sampling five letters a day for the wait checks.\nApprove, or say what to change.',{type:'decide',waited_seconds:12976}),
  letter('demo-m-011','vale','orion','ask','12:05:00','Which records count as delivered?','Orion, when a letter shows Inbox delivery but no ACK, does it count as delivered for the audit?',{type:'ask',waited_seconds:38416,about:['delivery-rule']}),
  letter('demo-m-012','lyra','atlas','ask','21:30:00','Is the worker image pinned?','Is the worker image pinned to a digest?',{type:'ask',waited_seconds:1200,answered_at:'2026-11-22T21:50:00Z',read_at:'2026-11-22T21:31:00Z'}),
  letter('demo-m-013','atlas','lyra','answer','21:50:00','Yes, pinned','Yes: the worker image is pinned to its digest in the build profile.',{reply_to:'demo-m-012',read_at:'2026-11-22T21:52:00Z'}),
  letter('demo-m-016','controller','vale','note','22:30:00','','bus: ci.run.finished land-demo (change succeeded). Read /api/v1/delivery/runs/land-demo.\nDetail: tripwire=api/internal/headrelease; branch=refs/heads/ready/demo'),
  letter('demo-m-015','juno','orion','note','20:00:00','Daily handover','Handover for today:\n'+Array.from({length:18},(_,i)=>(i+1)+'. item '+(i+1)+' of the handover list').join('\n')+'\nToken for the probe: [redacted: bearer]',{type:'deliver',redacted:true,about:['delivery-rule'],read_at:'2026-11-22T20:10:00Z'}),
]
function Demo(){
  const [look,setLook]=useState(()=>window.location.hash.includes('console')?'console':'agents')
  // ?select=message:demo-m-014&through=<ISO> reproduces a request arriving pinned before the letter (事故 2026-11-24, seen on a phone).
  const query=new URLSearchParams(window.location.search)
  // ?write=1 shows the admin's note box; sending here posts nothing and answers with an illustrative id.
  const demoNote=(_to:string,_text:string)=>new Promise<{ok:true;messageId:string}>(done=>setTimeout(()=>done({ok:true,messageId:'m_demo_note'}),600))
  const [selected,setSelected]=useState<string|undefined>(()=>query.get('select')??undefined)
  const [through,setThrough]=useState(()=>query.get('through')??'')
  useEffect(()=>{const on=()=>setLook(window.location.hash.includes('console')?'console':'agents');window.addEventListener('hashchange',on);return()=>window.removeEventListener('hashchange',on)},[])
  const [step,setStep]=useState(0),[playing,setPlaying]=useState(false),[run,setRun]=useState(0)
  useEffect(()=>{if(!playing)return;const timer=setTimeout(()=>{setStep(s=>{if(s>=2)setPlaying(false);return Math.min(s+1,3)})},3200);return()=>clearTimeout(timer)},[playing,step])
  const stages:Stage[]=['sent',...(step>=1?['delivered' as const]:[]),...(step>=2?['acknowledged' as const]:[]),...(step===4?['completed' as const]:[])]
  // ?unnamed=1 sends the letter to a session not in the roster, as the live ledger has them.
  const to=query.get('unnamed')?'thread:local_ff908947-49a5-4532-a3ef-8211219ec1d4':'atlas'
  const facts:CommunicationFact[]=stages.map((stage,i)=>({id:`demo-${run}-${stage}`,communication:'demo-m-014',channel:'message',stage,from:'orion',to,label:'Prepare a build worker',evidence:{id:`demo-${run}-${stage}`,source:'Illustrative scenario',at:`2026-11-22T${times[stage==='completed'?4:i]}Z`}}))
  const exchanges=exchangesOf(facts)
  if(step===3)exchanges[0].issue={label:'Worker unavailable · this request is blocked',evidence:{id:'demo-blocked',source:'Illustrative scenario',at:'2026-11-22T22:42:12Z'}}
  // ?quiet=1 gives Atlas nothing of its own for the last five hours, to show a quiet room.
  const quietAt=query.get('quiet')?'2026-11-22T17:40:00Z':undefined
  const active=members.map(m=>({...m,activity:{label:m.id==='atlas'?(step===3?'Other work continues':step===4?'Result returned':'Preparing resources'):m.id==='orion'?'Working on integration':'Reviewing records',evidence:{id:'demo-work-'+m.id,source:'Illustrative scenario',at:m.id==='atlas'&&quietAt?quietAt:'2026-11-22T22:42:00Z'}}}))
  for(const m of active){Object.assign(m,{work:{line:m.id==='atlas'?'Build capacity':'Coordination integration',goal:'Prepare a reproducible build',doing:m.id==='atlas'?'Provisioning a worker':'Integrating the result',waitingOn:m.id==='orion'?'Worker handover':undefined,next:'Validate the build artifact',progress:40,progressBasis:'2 of 5 acceptance checks',declaredCharter:m.memberships[0].domain,evidence:{id:'demo-report-'+m.id,source:'Illustrative scenario',at:m.id==='atlas'&&quietAt?quietAt:'2026-11-22T22:42:00Z'}},records:[{label:'Build setup committed',detail:'Illustrative commit record; not a production change.',evidence:{id:'demo-commit-'+m.id,source:'Illustrative scenario',at:'2026-11-22T22:41:00Z'}}]})}
  const snapshot={version:1 as const,members:active,exchanges,coverage:{state:'ready' as const,updatedAt:`2026-11-22T${times[step]}Z`,note:'Illustrative scenario only. No platform requests. Work status, delivery and issue evidence are demonstration data.',truncated:false}}
  const shown=query.get('letters')?withLetters(snapshot,{letters:LETTERS,read_at:snapshot.coverage.updatedAt,note:'Illustrative letters; texts masked as the platform masks them.'},{since:'2026-11-15T22:42:00Z'}):snapshot
  const controls=<><button onClick={()=>{setStep(0);setRun(r=>r+1);setPlaying(true)}}>{playing?'Restart':'Play sequence'}</button><button onClick={()=>setPlaying(p=>!p)} disabled={step>=3}>{playing?'Pause':'Resume'}</button><button onClick={()=>{setPlaying(false);setStep(4)}}>Show recovery</button><small>{['Request recorded · delivery unknown','Delivery recorded','ACK recorded','Request blocked · other work continues','Completion recorded'][step]}</small></>
  if(look==='console')return <main style={{fontFamily:'Arial,sans-serif',maxWidth:1400,margin:'0 auto',padding:24}}><header style={{display:'flex',justifyContent:'space-between'}}><h2>Communication records</h2><nav aria-label="Observation mode"><a href="#agents" style={button}>Agents</a> <a href="/#city" style={button}>City</a> <span>Console</span></nav></header><p>Illustrative scenario · same data, record view</p><WorkingStudio snapshot={shown} stationImage="/communication/station.png" ledgerOnly selectedId={selected} onSelected={setSelected}/></main>
  return <AgentWorld snapshot={shown} stationImage="/communication/station.png" cityHref="/#city" glyphOf={d=>DOMAIN_GLYPH[d]} landmarkOf={roomLandmark} consoleHref="#console" selectedId={selected} onSelected={setSelected} through={through} onThrough={setThrough} notice="Design preview · illustrative data" controls={controls} onNote={query.get('write')?demoNote:undefined} noteSender={query.get('write')?'the Owner (your admin sign-in); the platform records the letter as from owner':undefined}/>

}
const button={background:'#31464c',color:'#e2e9e5',border:'1px solid #496067',borderRadius:8,padding:'10px 14px',cursor:'pointer'}
if(import.meta.env.DEV)createRoot(document.getElementById('root')!).render(<Demo />)
