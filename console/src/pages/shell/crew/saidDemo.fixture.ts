import type { SaidLine } from '@/api/saidStream'

/** Made-up lines for ?said=demo (useSaid): what the column looks like before the stream is on an environment. */
export const DEMO: [SaidLine['role'], SaidLine['kind'], string][] = [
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

