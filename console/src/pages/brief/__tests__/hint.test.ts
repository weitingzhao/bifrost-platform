import { expect, it } from 'vitest'
import { pointedBy } from '../../../sdk/agents/index'
import told from '../told'

/*
 * m_01M9GMBBAXH0VEMCD4RB1B9T1E (2026-12-10): the hook knew a widget's question in its form's own words and in few others.
 * These are said another way than any form says them. On what the Owner said 12-03 to 12-09: of 57 that widgets answer,
 * 47 pointed right (2 before); of 2313 lines that ask none of it, 28 pointed at something (10 before).
 */
const SAID: readonly (readonly [string, string])[] = [
  ['CI 怎么样了', 'ci.health'], ['有没有告警', 'telemetry-alerts'], ['备份正常吗', 'pg-backups'], ['谁在闲着', 'lines-now'], ['4090 忙不忙', 'compute-gpu'],
  ['网络通不通', 'network-status'], ['IB 连上了吗', 'ib-gateway'], ['有没有信没人回', 'mail-asks'], ['有什么要我批的', 'needs-owner'], ['有没有拖很久的分支', 'ci-branches'],
  ['内存还剩多少', 'compute-room'], ['记忆库正常吗', 'memory-store'], ['审计判了几件', 'audit-verdicts'], ['哪些工具没人用', 'services-tools'], ['有多少个 skill', 'services-skills'],
  ['法落地了吗', 'law-cost'], ['Owner 说了什么', 'owner-said'], ['门铃都挂着吗', 'station-doorbell'], ['各条线都在忙什么', 'lines-now'], ['项目做到什么程度了', 'lines-plan'],
  ['后台在跑什么', 'line-background'], ['执行口正常吗', 'agent-runners'], ['墙破了吗', 'foundation-walls'], ['any alerts', 'telemetry-alerts'], ['算力怎么样', 'compute.health'],
  ['地图怎么样', 'map.health'], ['信箱怎么样了', 'bus.health'], ['Foundation 有没有问题', 'foundation.health'], ['最近的备份是什么时候', 'pg-backups'], ['how is CI', 'ci.health'],
  ['有报警吗', 'telemetry-alerts'], ['最近发布了几次', 'ci-rhythm'], ['磁盘快不快', 'compute-disks'], ['哪台机器最挤', 'compute-pressure'], ['行情数据更新了吗', 'market-data-freshness'], ['欠账还有多少', 'owed-list'],
]
const TALK = ['你觉得怎么样', '好，就这样', '为什么会这样', '把图发给我看看', '这是什么意思', '继续', '改完告诉我', '这个名字不好', '可以上线了', '再来一遍', '你有没有看我刚才说的', '还有别的办法吗', '这个按钮的颜色怎么样', '还有多少没改完']

it('points at what is asked in other words, four of five at least', () => {
  const missed = SAID.filter(([s, id]) => !pointedBy(s, told).some(w => w.id === id)).map(([s]) => s)
  expect(missed.length / SAID.length, missed.join(', ')).toBeLessThanOrEqual(0.2)
})
it('says nothing to what is no question of it', () => { expect(TALK.flatMap(s => pointedBy(s, told).map(w => `${s}: ${w.id}`))).toEqual([]) })
