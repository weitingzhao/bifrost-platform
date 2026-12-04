import { useEffect, useState } from 'react'
import { fetchSaid, mergeSaid, SaidStreamError, type SaidGap, type SaidLine } from '@/api/saidStream'

/*
 * One session's stream, followed while the desk is open: the first read takes what the platform holds, then each
 * read waits up to 25 s for more (long poll). Not admin stops the loop; not heard yet asks again every 30 s.
 * ?said=demo shows made-up lines, for looking at the column before the stream is on an environment.
 */

export type Said = { lines: SaidLine[]; gap: SaidGap | null; message: string | null; live: boolean; demo?: boolean }

const DEMO: [SaidLine['role'], SaidLine['kind'], string][] = [
  ['user', 'text', '侧栏里那几个点是什么意思？看不出谁在干活。'],
  ['assistant', 'text', '我先看一下侧栏现在按什么给点上色，再对一遍心跳里的状态。'],
  ['assistant', 'tool_use', 'Read console/src/components/shell/live/CrewSidebar.tsx'],
  ['tool', 'tool_result', 'export function toneOfPerson(p: Person) {\n  if (p.live?.status === \'in_turn\') return \'run\'\n  …'],
  ['assistant', 'tool_use', 'mcp__bifrost-platform__get_workforce'],
  ['tool', 'tool_result', '{ "people": 26, "awake": 9 }'],
  ['assistant', 'text', '点的颜色是对的，但没有图例。我加一行说明：\n\n- **蓝点在呼吸**：正在一轮里干活\n- **黄点**：在等你回话\n- **红点**：机器失联\n\n改完跑一遍 `vitest`。'],
  ['assistant', 'tool_use', 'Edit console/src/components/shell/live/CrewSidebar.tsx'],
  ['tool', 'tool_result', 'The file has been updated.'],
  ['assistant', 'tool_use', 'Bash npx vitest run src/pages/shell/crew'],
  ['tool', 'tool_result', 'Test Files  7 passed (7)\n      Tests  49 passed (49)'],
  ['assistant', 'tool_use', 'mcp__Claude_Browser__navigate http://127.0.0.1:5183/#crew'],
  ['tool', 'tool_result', 'navigated'],
  ['assistant', 'tool_use', 'SendMessage local_d303ae46 侧栏图例已加，本地可看'],
  ['tool', 'tool_result', 'sent'],
  ['assistant', 'text', '图例加上了，测试 49 个全过。本地 5183 刷新就能看到；你看着行，我再提交上 STG。'],
]

const demoOn = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('said') === 'demo'

export function useSaid(session: string | null): Said {
  const [said, setSaid] = useState<Said>({ lines: [], gap: null, message: null, live: false })
  useEffect(() => {
    setSaid({ lines: [], gap: null, message: null, live: false })
    if (!session) return
    if (demoOn()) {
      let i = 0
      const t0 = Date.now() - DEMO.length * 9000
      const push = () => {
        const [role, kind, text] = DEMO[i % DEMO.length]
        const line: SaidLine = { seq: i + 1, id: `demo-${i}`, at: new Date(t0 + i * 9000).toISOString(), role, kind, text, redacted: i === 5 }
        i += 1
        setSaid(s => ({ ...s, live: true, demo: true, lines: mergeSaid(s.lines, [line]) }))
      }
      // The first turn at once, then the rest arriving as if live; it stops at the end rather than repeat.
      for (let k = 0; k < 9; k++) push()
      const id = window.setInterval(() => (i < DEMO.length ? push() : window.clearInterval(id)), 2500)
      return () => window.clearInterval(id)
    }
    const ctl = new AbortController()
    let after = 0
    let first = true
    void (async () => {
      while (!ctl.signal.aborted) {
        try {
          const page = await fetchSaid(session, after, first ? 0 : 25, ctl.signal)
          first = false
          after = page.next
          setSaid(s => ({ lines: mergeSaid(s.lines, page.lines), gap: null, message: null, live: true }))
        } catch (e) {
          if (ctl.signal.aborted) return
          const gap = e instanceof SaidStreamError ? e.gap : 'error'
          setSaid(s => ({ ...s, gap, message: e instanceof Error ? e.message : String(e), live: false }))
          if (gap === 'forbidden') return
          await new Promise(r => setTimeout(r, gap === 'not_heard' ? 30_000 : 10_000))
        }
      }
    })()
    return () => ctl.abort()
  }, [session])
  return said
}
