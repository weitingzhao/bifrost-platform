# Bifrost SDK · Brief 规范 v2.2（2026-12-09）

归 SDK · Architecture（席位 `sdk-widget-shell`）。名字和方向：owner_said 27239825（三层、积木、由下往上、两个面），归属：owner_said 6135c526、3e7db670。
这一页定 Brief 是什么、积木要守什么、怎么拼、agent 怎么找到、每条由哪道检查守着。
**只是要写一块积木的，读本页第 2 节、3b、第 4 节和同目录 `ADDING-A-BLOCK.md` 就够了**；5b–5o 是 SDK 自己的评价体系、探针和编辑器，写块不用读。
v2.0（12-09）：照两个冷启动试点（sdk-widget-shell/I17）改了 W2、W4、W5、W6、3b 和 5d 的说法，脚手架会分列表和对象两种路由。
v2.1（12-09）：`ADDING-A-BLOCK.md` 补上各线照 v2.0 做块时的卡点（拿不到真实答复、本机看不到真数、`lead` 放什么），规则没变。
v2.2（12-09）：加 5o，agent 怎么读一页，积木因此要守的五条。
怎么在代码里加一块见同目录 `ADDING-A-BLOCK.md`；尺寸、颜色、卡片外观的原文在 bifrost-ui `docs/VISUAL-LANGUAGE.md` 的 Widgets 一节（ui-design 的）。

## 0. Brief 是什么，为什么

Brief 不是一张做好的 dashboard，是一盒登记过的积木（widget）。agent 按眼前的问题挑积木、拼给人看，方向是由下往上。

- 比自由文字回答收得住：积木是登记过的，数直接从系统读，不由 agent 写，所以不漂移。
- 比固定 dashboard 灵活：拼哪几块由 agent 按问题现场决定，不必有人事先画好每一页。
- 同一块积木两个面：人看页面（`as=page`），agent 读文字（`as=text`、MCP `get_brief`），说同一套数。
  agent 要知道系统怎么样，读积木就够，不扫代码、不翻仓库。**这是 Brief 的核心价值，下面每条都为它服务。**
- 为什么非做不可：agent 的上下文有限，系统一大，每次自己翻只能翻到一小块，越翻越慢，还拼不全。积木把「系统怎么样」的逻辑长期打磨、沉淀在系统里，agent 一次就读到全貌。这决定了 agent 能负责多大的系统：没有它，agent 只能维护一个玩具；有它，才能长期维护一个真正商用的系统（Owner 12-08 下午）。
- 所以覆盖面也是「有无」：agent 要问系统的每一类问题，都该有一块积木或一个 MCP 工具答得了。答不了的，agent 只能退回去扫代码。命中率探针和 `capability_misses` 记下的，就是这些缺口。

**和 harness 的关系（v1.4，Owner 12-08 下午）：SDK 是给 harness 用的工具，是扩展，不是限制，也不是替代。** harness 一直在变好，它将来自己会做好的事，SDK 不重造。SDK 做的是这个项目特有的东西：harness 自己去查也查得到，但要翻代码、拼记录，花很多 token 和时间，还容易拼错；SDK 先替它算好，一次调用直接给答案。

| harness 自己做 | SDK 先算好、一次给（harness 照样能自己查，只是慢、贵） |
|---|---|
| 一轮之内拆步骤、勾进度 | 计划和交付：台账，交付由提交有没有上 PROD 判（不用自己翻 git 和发布记录） |
| 读文件、搜代码、跑命令 | 系统此刻的状态：积木和 get_brief（不用自己扫代码、拼读口） |
| 会话上下文、压缩、记忆 | 这个项目的规矩、席位、归属、Owner 的原话（不用自己翻文件） |
| 通用的界面和对话 | 这个项目自己的一盒积木和它的标准、外观 |

- 不限制 harness：SDK 件只给工具、给提示，不拦。会拦的只有 CORE-1 那几类，那是法，不是 SDK 的事。
- 好不好用，看 agent 用没用、省没省：找块命中率（先读积木还是先扫仓库）、brief-use（积木被读了多少）。用不上、或者和 harness 重复的 SDK 件，删掉（LAW-2.4）。
- 小事用 harness 自带的，杀鸡不用牛刀。

## 1. 三层，四种拼法

| 层 | 是什么 | 地址 |
|---|---|---|
| 广场（lobby） | 所有 summary 的入口 | `#brief`（带 `line=` 时保留看的人是谁） |
| summary（preset） | 事先拼好的一组积木，回答一类常问的问题 | `#brief?preset=<id>&line=<席位>` |
| widget（block） | 一块积木，回答一个问题 | `#brief?b=<id>`，按档开：`b=<id>@S`/`@M`/`@L`/`@XL`，卡片形 `@s` |

agent 拼给人看时，按问题选最小的够用的那一种：

页宽（v1.8，2026-12-08）：每一层的页面都用屏幕的宽度（最宽 1440px），说明文字限 880px 的阅读宽；一块积木单独开时也一样，不再是 760px 的窄栏。表格按列宽排：数字列窄（桌面 104px、手机 60px），名字和说明占剩下的；块自己声明的列宽（`cols`）优先。

汇总条和卡一一对应（v1.8，2026-12-08）：summary 页头的汇总条里每个小卡，下面都有它自己的那张卡；点小卡就只看那一张，点 All 回到全部。有汇总条的页不把卡收进页底的 All clear / Not measured 那一行：数是 0 的卡、没读数的卡都留在网格里，按自己的尺寸画（没读数的画虚线框，写它要量什么、什么时候有第一次读数）。

Agent view 的层级（v1.8，2026-12-08）：页面上能点的上下层，文字版（get_brief、as=text）用一行地址说出来，和页头出自同一个函数（headWhere.kindOf）：widget 写 `where: Lobby … › Summary <名> <地址> › Widget <名> (this)`；summary 写 `where`，再加 `down:`（这页每块单独开的 b= id）和 `across:`（别的 summary 的地址）。人点，agent 按地址读；两边说的是同一个层级。

规则和守法（v1.8，2026-12-08；块 sdk-rules，在 preset=sdk；v1.9 起只收「守没守规范」一问，接没接上归 5b 的 Connected）：SDK 规范的每条规则写明所属的层和靠什么守住，三种之一：框架（每块都这样画，各线偏不了，框架坏了有测试会失败）、每日扫描（law_scan_ui_* 读数，数就是今天的漂移，点进去是文件和行）、没人查（照实写出来，缺口一眼可见）。规则表在 sdkRulesBlock.ts，新规则加在那里；没有守法的规则不算立住。

1. 一个问题一块答完：单块 `b=<id>`。
2. 几个问题：临时拼 `b=<id>@s,<id>@s,…`，不为一次提问新建 summary。
3. 常问的一组：已有的 summary `preset=<id>`；同一组被问三次以上，才登记成新 summary。
4. 不知道问什么、要全局：广场。

一块积木在哪一层出现都是同一个东西：卡片、整块、文字版是它的三种画法，数相同。

## 1a. 积木分几层，怎样算做好（v1.2，v1.3 改两条账）

由下往上拼：先把一块块积木做好，再拼成 summary，summary 再进大厅。不先画框架再往里填。

**积木只分两类，不设「积木的积木」：**

| 类 | 读什么 | 做什么 |
|---|---|---|
| 读数块 | 系统的读口（API、引擎） | 回答一个问题，绝大多数积木是这类 |
| 结论块 `*-conclusion` | 同样是系统的读口（含该线的结论读口） | 一条线一块，下一个状态判断，给大厅的灯用（S7） |

- 聚合只有两个合法位置。数的聚合放在下面：在读口里算好，再由一块积木去读。版面的聚合放在上面：几块并排就是 summary。积木本身只挑、排、说（W4）。
- 积木不读别的积木的输出。理由：读了，数就在页面里被算第二遍，链一长就会漂；改下面一块，还会悄悄弄坏上面那块。想要「几块合起来的数」，就去读口那一层加一个读数。
- 碰到在块文件里算数的，记成欠账（第 6 节），不再加新的。

结论块不是 summary：两类都是积木。summary 是把几块积木拼成的一页，结论块通常排在一页的最上面，给这页报灯（S7）。

**一块积木分两条账记，有无和好坏分开（v1.3，Owner 12-08 下午）：**

先看「有没有」，这是交付标准，每样只有「有」和「缺」两种结果。

| 原料 | 有，指的是 |
|---|---|
| A 登记 | 在 `ui-blocks.json` 里，id 唯一（W1） |
| B 系统的数 | 数从读口来，`reads` 登记了（W4） |
| C S 档和卡片 | 有 S 档，有卡片四格：数、话、状态、例外（W2、W3） |
| D 文字版 | agent 读得到同样的数（W5） |
| E 问法 | 写了 `ask`，人会怎么问它（W6 的前半） |
| F 归属 | 写了 `line` 和 `owner`（W7） |

再看「好不好」：原料都有了，才谈得上做得好不好，每样是一个程度。

| 质量 | 看什么 |
|---|---|
| 问法准 | `ask` 抄自 Owner 原话（`said`），不是猜的 |
| 数读得到 | 读不到（not measured）的格子占多少 |
| 像一家人 | 只用框架的外框、档和颜色（W8） |
| 被用上 | agent 遇到这类问题先读它，不去扫仓库（台账 I4 的找块命中率），这一条最终说明了价值 |

两条账分开跟踪。widget-inventory 先列有无：每样原料缺几块，全齐的有几块。好坏单独成一组数。缺原料的积木，不进好坏的排名。

**有无的分母是画出来的全部 widget，不只是登记过的（v1.5，sdk-widget-shell/R2）。** 没登记的 widget 标准够不着，算六样原料全缺。只在登记的里面算，会把「有无」算高：12-08 登记 93 块里 69 块原料齐全，可 Console 一共画了 242 块，守标准的其实是 69/242。widget-inventory 的 Have 组第一格就是这个数。每日扫描出两个读数：`law_scan_ui_widgets_outside`（Console 图外的 `<OpsSection>`，目标 0）、`law_scan_ui_trade_widgets`（Trade 前端的 `<SectionPanel>`，那边还没有块登记，全算图外）。

**操作区不是 widget，不进分母（v1.5，12-08 应 5-approvals 问）。** 积木只读，答「现在怎么样」；做事走 MCP 工具，不走积木。Owner 批卡、答问题的地方（有批准、驳回、回答这些操作）是操作区，登记在 `console/src/pages/brief/actionAreas.json`：写明哪个文件、几块、谁在那里操作、做什么，还有 `reads_with`，也就是哪块登记过的积木能只读地看到同样的东西。`reads_with` 不是登记过的积木，就不能算操作区：操作区要躲开分母，前提是 agent 在积木上照样看得到。`widgetInventory.test` 核这几条，计数时减去这些块。

**覆盖面的另一头：系统有的数，有没有积木读（v1.5，sdk-widget-shell/I13）。** 领域合约（`config/domain-ownership.json`）里的每个 GET 读口，都该有一块登记过的积木在 `reads` 里读它；没有的，那个数在系统里，人和 agent 在 Brief 上都看不到。每日扫描出 `law_scan_ui_routes_no_block`，每条记录写明属于哪个领域。健康检查类读口不算；一条线看过、决定不做的（按 id 取一条、别的块已经答了），登记在 `ui-blocks.json` 的 `routes_no_block`，写明是谁、为什么，扫描就不再算它是缺口。12-08：183 个里 147 个没有积木读。MCP 工具调哪条读口、哪些读口没人调、哪些工具没人认领，line-capabilities 已经有，不重做。

**还没定，先跑一阵看：** 一条线要不要允许多块结论；分组之外，大厅还要不要再分一层。看到实际用的情况再改，不预先加层。

## 2. 积木（widget）要守的

| # | 要求 | 为什么 | 守它的检查 |
|---|---|---|---|
| W1 | 登记在 `console/ui-blocks.json`，id 全局唯一、kebab-case | 不登记，规范管不到，agent 也不知道它存在 | `blockRegistry.test`；登记外的老页面分区：`widgetInventory.test` 探针，只记不拦（升成只许减的棘轮要 Owner 批，LAW-1.8） |
| W2 | 声明档 `families`，必须有 S，再加一个大档（L 或 XL）就合规；声明的每一档都打得开（读者在卡角选哪一档，框架都用同一张卡画，见 5d） | 广场和 summary 顶部只放 S；打不开的档等于假登记 | `widgetContract.test`（契约 1、6、7） |
| W3 | 有卡片形 `summary`：一个数、一句话、状态、≤3 条例外。`kind: scene` 的不要求：它看的是全貌，没有一句结论可说 | summary 和临时拼装都用卡片；没卡片只能退成默认 S 脸 | 未守：记在 widget-inventory（No card 列），只报 |
| W4 | 数只从系统来；读不到写 not measured，不拿 0 冒充，回 200 但答复带 `error` 的也算读不到；块文件只挑、排、说，不算（换单位、挑 all 行、按路由自己的判定挑状态算「说」；阈值、差值、加总算「算」）。evaluation 读数是闭窗口，终点是昨天结束（芝加哥），答「此刻」的块要写明是哪天 | 不漂移（LAW-8、ZONE-2） | `briefSourcesPlan.test`、`registryReads.test`（reads 由代码生成） |
| W5 | 文字版说同样的数；文字版默认只给前 12 行（`DIGEST_ROWS`），整表要给 agent 的块在 `Block` 上写 `wholeInText: true` | 人和 agent 看到的不能两样 | `brief.test`、`agentViewParity.test` |
| W6 | `ask` 写人会怎么问它；`ask_source: said` 只用于抄自 owner_said 记录的原话，任务信里转述的也是 `guessed` | agent 按人的说法找积木；找不到就会退回去扫代码 | 未守：widget-inventory（Asks guessed 列），只报 |
| W7 | `line` 写守这块文字的席位，`owner` 写它的领域 | 出了问题知道找谁 | `blockRegistry.test` |
| W8 | 外框、档、颜色、断点只用框架的，不为一张卡写样式 | 每块长得像一家人 | `widgetContract.test`（契约 2，`widgetCssBaseline.json` 只减） |

一条线的 conclusion 块另有格式 v1（`ADDING-A-BLOCK.md`「一条线的 conclusion」，`widgetContract.test` 守）。

## 3. summary（preset）要守的

- S1 登记在 `ui-blocks.json` 的 `presets[]`：`id`、`name`、`answers`、`url`、`owner`、`line`、`blocks`。
- S2 一个 summary 只装一个主人的一类问题。不同领域的架构各有各的 summary，不合成一张「什么都有」的大页（Owner 12-08 约 11:20 CT，本会话；原话还没收进 owner_said，收进后换成编号）。
- S3 里面的积木可以是别的线的；数仍由那块的主人出，summary 只负责拼。
- S4 没有卡片的积木用 `plain: "S"` 画默认 S 脸，等它补 W3。
- S5 `serves` 写清哪些 skill、MCP 工具、钩子会把 agent 送到这页。
- S6（v1.1）`group` 写它在大厅里归哪一组：`domain`（一个业务领域的页）、`interface`（接口线：地图、算力、工坊、审计、信箱、底座）、`cross`（横向：SDK、欠账、验收）、`whole`（全局：计划、架构）。
- S7（v1.1）大厅的瓦片带这页结论的灯：取 summary 里第一块 `*-conclusion` 卡片的 `state`；没有结论块的写「没有结论」，不自己算。
- S8（v2.2，2026-12-09，sdk-widget-shell/I40）每块积木至少在一个 summary 里；哪页都不该放的，在块登记上写 `no_summary`，一句说为什么，扫描就不再算它是缺口。新块由 `new_block.py` 当场写好：不给 `--preset` 也不给 `--no-summary` 就不生成。

## 3a. 大厅（v1.1）

大厅不是菜单，是总览：先按 S6 分组，每组里的瓦片带 S7 的灯，红的排前。
大厅顶上有一个「问一句」框：人打的话交给 `get_ui_blocks ask=`（和 agent 找块同一条路），命中就打开那块，没命中记一次 `capability_misses`（services-gaps 显示），用来补 W6 的问法。
画法归 ui-console；分组和灯从哪来归本规范。

## 3b. 框架怎么接一块积木（v1.1）

一块积木只在两处出现：它自己的块文件，和 `ui-blocks.json` 里它的一条。框架不认识具体的块。
每个块文件导出一个模块：

```ts
export const COMPUTE: BlockModule = { ids: COMPUTE_BLOCKS, readings: COMPUTE_READINGS, build: computeBlock }
```

框架（`briefSpec.ts`、`briefModel.ts`）只遍历一张模块表：`BLOCKS`、卡片判定、读数清单、分派都从表里来，类型从表推，不手写联合、不写 if 链。
块文件里常用的小工具（芝加哥日期、截断、地址编码）只有一份公共模块，不各抄一份。
现状（I6，12-08 落）：模块表在 `blockModules.ts`，小工具在 `briefKit.ts`。往已有块文件加块只改块文件和登记；新开块文件在表里加一行。

**数据源也由块文件自己声明（v1.24，I36）。** evaluation 读数以外要读的东西（一条线自己的接口），写在块文件里：

```ts
export const DESK_SOURCE = blockSource<DeskRow[]>({
  name: 'desk', label: 'desk', path: '/api/v1/…', engine: { group: 'agents', name: 'desk', params: {} },
  parse: deskOf, page: { staleTime: 60_000 },
})
export const DESK = blockModule({ ids, readings: noReadings(ids), build, card: true, sources: [DESK_SOURCE] })
```

框架把各模块的源接在读表末尾（`briefReadList` 的 `moduleSourceReads`）。页面要了 `for` 里的块（作块、卡或整页都算），两面都会读这个源；没要就不读。
块里用 `DESK_SOURCE.of(src)` 取：读到了是数据，没读到是原因，从来不是 0。新开一个源，不改 `BriefSources`、`briefPlan`、读表、来源测试里的任何一个框架文件。

- `engine` 必填（ZONE-2）：页面只经引擎读。引擎还没提供这条读时，页面写「not served by the engine」，不悄悄回到平台去读；`path` 只给文字版（get_brief）用。引擎没有的读，找引擎线加。
- `name` 用 kebab-case，全部模块里不重名（`blockSources.test.ts` 守）。
- 框架里原有的源（`BriefSources` 的具名字段）照旧，搬不搬由它的主人定。第一个搬过来的是 `sdk-read-times`。

**积木由命令生成（v1.7；读自己接口的块 v1.24；分列表和对象 v2.0）。** 读 evaluation 读数：`python3 scripts/ui-blocks/new_block.py --id … --line … --owner … --readings …`；读线自己的接口：把 `--readings` 换成 `--source /api/v1/… --engine <group>.<name>`，块文件就带上自己的源；接口回一个对象（一份状态、一份报告）再加 `--shape object`。
一次写好四个文件：登记条目、块文件、测试、模块表里的一行。生成出来的骨架就能过全部契约检查，线只填它要说的话。
骨架不认识的答复一律抛错，不读成 0 行：对象骨架的卡在线挑出答问题的字段之前一直是 unmeasured，读数骨架的卡取 all 行，不把分项加起来。骨架的测试喂的是编出来的形状，所以骨架总是绿的；线先把真实答复抄进测试。
这样同一种积木在各线长得一样，评审只用看 TODO 那几处。命令拒绝时，一个文件都不写。

## 4. agent 怎么找到对的积木

找不到对的积木，agent 就会退回去扫代码，Brief 的价值就没了。所以这一节和积木本身一样重要。

1. **问法**：每块的 `ask`（W6）。目标是全部 `said`：从 owner_said 里抄 Owner 真问过的话。
2. **skill**：`progress-blocks` 的块目录（`catalog.md`）由登记生成，「按线找块」表把一条线的问法指到它的块；
   `system-structure` 等专题 skill 写明先读哪块，再决定要不要读代码。
3. **MCP**：`get_ui_blocks ask=<人的话>` 找块，`get_brief` 读块的文字版，`put_brief_note` 让一条线在块上写自己的话（虚线、LINE，不混进系统的数）。
4. **钩子**：发现 agent 想扫仓库回答「系统怎么样」时，提示它先读对应的块（station-hints 显示这些提示的采纳情况）。

## 5. SDK 的其他件（同一条线管，v1 只列清单在哪）

| 件 | 清单在哪 | 规范在哪 |
|---|---|---|
| widget | `console/ui-blocks.json`；SDK summary `#brief?preset=sdk&line=sdk-widget-shell` 的 Widgets 块 | 本页 |
| skill | `bifrost-trade-infra/agent-config/claude/skills/`；Skills 块 | `claude/skills/README.md`（S1–S8），`check_skills.py` 只报 |
| 钩子 | `agent-config/claude/hooks/`、`git-hooks/`；Hooks 块 | 待写（v2） |
| MCP 服务 | `api/internal/mcp/tools.json`（生成）、`mcp/platform/shared/servers.json`；MCP tools 块 | `mcp/platform/naming.json` v3、`mcp/README.md` |

v2 把 skill、钩子、MCP 的「守没守规范」也做成积木放进 SDK summary，像 widget 这块一样一眼看得到。

## 5a. 分层和依赖：按归属解耦，按清单连接（v1.6，Owner 12-08 下午）

数从采到看分四层。每层按归属分开放，不按 widget 打包。层和层之间只靠登记清单连起来，由机器从两头去核。

| 层 | 是什么 | 归谁 | 清单 |
|---|---|---|---|
| 1 采数 | 事件、扫描记录 | 产生它的领域 | `api/internal/bus/registry/rocket.yaml`、law-scan 记录 |
| 2 读口 | 一个数一个口径，聚合在这一层做；同一个数也开成 MCP 工具 | 领域 | `config/domain-ownership.json` 的合约、readings 名表、`api/internal/mcp/tools.json` |
| 3 积木 | 视图、卡片、文字版，自己不算数 | 提问的那条线 | `console/ui-blocks.json` |
| 4 拼装 | summary、大厅；skill 指向这里 | 各线、SDK | `presets`、skill 里的地址 |

**为什么不按 widget 打包。** 一个数有三个用的人：人看的页面、agent 读的文字版、agent 直接调的 MCP 工具。一个读口也常被几块积木共用。按 widget 打包，就会把读口抄几份、口径各说各的；agent 要拿数还得经过 widget；删一块积木时，也不知道它读的读口能不能一起删。别的成熟系统也是这么分：数据源、契约、呈现三层，中间那层是一份声明（Grafana 的 query、Home Assistant 的 entity、语义层的指标定义、Backstage 目录里的关系边），由机器去核。

**唯一的耦合点是积木的登记。** 积木在登记里声明自己读哪些读口（`reads`），这相当于「消费方写下的契约」。两头都要核：
- 积木这头：声明的和代码里真读的要一致（registryReads.test）。
- 生产方这头：每个读口、每种事件有没有人在用（下面这组读数）。

「一块积木连同它的全部依赖」，是从这几条连线算出来的一份视图，不是目录里的一个包。

**孤儿：每层没接上上一层（或旁边一层）的东西。** 每日扫描（scan.py）出下面这组读数，SDK summary 按层各用一块积木来报：

| 层 | 读数 | 12-08 |
|---|---|---|
| 1 采数 | `law_scan_ui_events_unseen`：事件的 ref 读口没有积木在读 | 54 种里 44 |
| 2 读口 | `law_scan_ui_routes_no_block`：GET 读口没有积木读 | 183 个里 147 |
| 2 读口 | `law_scan_ui_readings_no_block`：读数名没有积木读 | 107 个里 80 |
| 2 读口（旁边） | `law_scan_ui_routes_no_tool`：GET 读口 agent 读不到：没有 MCP 工具调，也没有积木读（`get_brief` 能给），又没登记成不用读 | 98（12-09 改数法后 37：是数对了，不是补了工具） |
| 3 积木 | `law_scan_ui_widgets_outside`、`law_scan_ui_trade_widgets`、`law_scan_ui_block_lacks`；`law_scan_ui_blocks_no_summary`：brief 积木没进任何 summary | 146、51、23、16 |
| 4 拼装 | `law_scan_ui_skills_dangling`：skill 里的 `b=`、`preset=` 指向不存在的块 | 0 |

孤儿不一定就该删。没人读的读口，可能是该补积木，也可能是该删的 GET（LAW-2.4，删除候选交给领域定）。写口和应急动作不在这组读数里。

**每层报「接上的 / 总数」（v1.7，12-08 晚）。** 每条记录除了孤儿数 `count`，还带 `of`：这次扫描看了多少个（事件种数、GET 读口数、
读数名数、brief 积木数、skill 地址数；Console 的 widget 是登记的块加登记外的分区，Trade 是它的全部面板）。读数把各仓库的 `of`
加起来放在标签 `of` 里；有一个仓库没带就不给这个标签，页面写「total not read」，不自己算。SDK summary 一层一张卡
（`sdk-layer-sources`、`-reads`、`-blocks`、`-assembly`），再由 `sdk-conclusion` 报四层里几层是整的（每个数都是 0 孤儿）；
业务域（Trade、Research）有没有自己的 summary（preset 的 group 是 domain）也写在结论里，各领域自己建。

## 5b. 评价体系：四层 × 三问（v1.9，Owner 12-08 晚）

先有分类和评价，才谈得上量。SDK 页上的每个数都要说得出四件事：属于哪一层，回答哪一问，分母是什么，缺口归谁。
定义只有一份，在 `sdkGrid.ts`；结论卡、四张层卡、sdk-rules 都从它取。

**分类：四层**，即一件事被看到要走的路（5a 的四层）。

| 层 | 这层问 | 这层有什么 |
|---|---|---|
| Sources 采数 | 系统里发生的事被看见了吗 | 事件种类 |
| Reads 读口 | 平台开出来的东西有积木读吗 | GET 读口、读数名 |
| Blocks 积木 | 画出来的东西是登记的积木吗 | 登记的积木，Console 和 Trade 的 widget |
| Assembly 拼装 | 人和 agent 找得到每块积木和每个读口吗 | summary、MCP 工具、skill |

**评价：每层问同样三件事。**
- Connected，接上没有：这层的东西有没有被上一层用到。这是有无，硬指标。
- Standard，守没守规范：这层的规则漂了多少。规则、守法和逐条漂移见 sdk-rules。
- Used，有没有人用：窗口里有没有人用过。这是价值。

| | Connected | Standard | Used |
|---|---|---|---|
| Sources | `events_unseen` | `events_off_register`：代码里声明的事件种类都在登记表里 | `bus_events`：窗口里 PROD 上发生过的 |
| Reads | `routes_no_block`、`readings_no_block` | `api_direct`、`api_imports` | 地图数的每个读口的调用（`GET /api/v1/catalog/capabilities`） |
| Blocks | `widgets_outside`、`trade_widgets` | `block_lacks`、`layer_*`、`hardcoded_ids`、`block_asks_guessed` 和框架规则 | `brief_block_reads`：登记的积木里 agent 读过的 |
| Assembly | `blocks_no_summary`、`routes_no_tool`、`skills_dangling` | `skill_ungenerated` 和框架规则 | `mcp_tool_calls`、`skill_calls`：调过的工具、跑过的 skill |

表里的扫描名都省了前缀 `law_scan_ui_`。Used 的分母是平台给的全量清单：合约里的事件种类和 GET 读口、登记表里的积木、MCP 工具清单、main 声明的 skill。
每一格都要有探针：没有探针的格子等多久都没有数，要么补上，要么删掉这一格（I38）。

**分母规则。** 每样东西只落在三类之一：
- 已接上；
- 缺口：该接没接，按所属的线列出来；
- 豁免：不需要接，登记理由，不进分母。

豁免的登记还没做，所以现在每一样都算，页面上照实写明。一层的 Connected 每项都是 0 缺口，这层才算接上。不是孤儿为 0 就算完。

**缺口归谁。** 从逐处明细（law-scan places）算：
- 记录里的 ref 以「领域: 」开头的，按 ref 归（读口、事件、积木、skill 地址）；
- widget 按文件归，用地图给文件的主人；
- 读数名本身不带主人，写「not known」；
- places 没给 ref 时，写明拿不到，不拿合约文件的主人去猜。

**页面。**
- `sdk-conclusion` 是一张矩阵：一行一层、一列一问，每格写通过的比例，用点表示结论。没人量的格子写「nothing measures」，Connected 没读数时写「after the daily scan」，都不写 0。
- 层页先说这层问什么、有什么，再分三段：
  - Connected：每项「现在、缺口、归谁」；
  - Standard：这层的规则，各自的守法和漂移；
  - Used：比例和没被用的名字。

### 5c. 探针先证明再计数（v1.10，Owner 12-08 晚）

一个数可信，前面要先站住两步。三步按顺序写，前一步没站住，后一步的数就不算证据：

| 步 | 问 | 怎么证明 |
|---|---|---|
| Has（有） | 有这个探针吗 | 进 main 的日期，加上平台读口认得这个名字（有 definition，记录不会被拒） |
| Right（对） | 它数得对、看得全吗 | 一个测试，里面有一个必须查出来的例子：探针什么都不报，测试就失败。另外它看到的是全部：读的就是登记本身；或者和地图对过（路由：代码里不在合约上的为 0）；或者把盲区写出来 |
| Measured（量） | 量出了什么 | 读数；还没出数的写到期日。到期没数写「silent」，平台不认写「unknown」。记录的 rule 版本或检出和平台不一致的，写「drifted」 |

- 卡片的主数是探针个数，同一行写 has、right、measured 各几个；表里 Connected 的探针每个一行，Standard、Used 各汇成一行；层页上每个探针一行，列出全部三步。
- 每个探针的出处登记在 `sdkProbes.ts`（PROBE_META：看什么、哪个测试、CI 跑不跑），`__tests__/sdkProbes.test.ts` 检查写的测试在仓库里确实存在。
- 测试必须能抓住坏探针：12-08 把 13 个扫描函数逐个改成什么都不报，对应的测试全部变红（scripts/ui-blocks/test_scan_*.py）。
- 欠账：CI 还不跑 scan.py 的测试（已发单给 3-4-verify-release-ci，infra ce5c9b44 已进 main）；widget 两个探针（只认 <OpsSection>、<SectionPanel>）有盲区，还没有和代码对照全集的检查。事件探针 12-08 已对过代码：Go 里每个 *Type* 常量都登记在 rocket.yaml（test_the_platform_declares_no_event_type_off_the_register）。

### 5d. 大小归用户（v1.11，Owner 12-08 晚）

一块 widget 占多大，是用户自己的偏好：现在觉得重要就占整行，做完善了就缩到一半或更小，随时能改，存下来。这对每一块都成立。

- 每块四档都要能画（S、M、L、XL，格数见 `cardLayout.CELLS`）。每档至少显示：
  - S：主数和状态；
  - M：再加一句话，或者一张小图；
  - L：再加表的前几行；
  - XL：全部。
- 四档都由框架用同一张卡画，块不为每档写函数；登记的 `families` 写块核过的档（S 加一个大档就合规，W2），`family` 只是默认值；用户选过就以用户的为准。
- 改小后放不下的行照旧写「+N more」，不能悄悄丢掉。
- 偏好按「用户 × 页面 × 块」存在平台里（LAW-18），不只存浏览器本地。存的是档位，不存像素；手机等窄屏按同一档换算格数。有「恢复默认」。
- 只改页面排版：Agent 读到的文字版（briefText）不跟着变。
- 以后可以加提示：某块的探针三步都绿了一段时间，就建议缩小。缩不缩由用户定，不自动改。
- 分工：标准和探针归 SDK；卡角的控件、重排和存储归 ui-console；档位的数值，以及要不要加 1/4 这一档，归 ui-design。
- 探针（只记不拦，待做）：哪块在哪一档画不出来，或者画出来是空的。

### 5e. 一块 widget 的几张脸（v1.12，Owner 12-08 晚）

一块 widget 不只是它自己那张卡，它还要往外给出几样东西，体系才接得上。每块都要给全，每样有固定的格式。宁可左右横向滑动，也不让格子挤变形。

| 脸 | 在哪 | 必须给什么 | 格式 |
|---|---|---|---|
| Tab | Summary 页顶上那一排，点了只看这块 | 短名、主数、单位、状态色；可选一条状态条 | 每格同宽同高，三行：名一行、数加单位一行、条一行，都不换行。短名最多 14 个字符；单位最多 12 个字符，一两个词。放不下的格子整排横向滑动，任何宽度都这样，不压窄格子 |
| 卡 | Summary 页的卡片区 | 四档都能画（5d） | 见 5d |
| 页 | 点卡进去的整页 | 全部行，每个探针的三步（5c） | 表格 |
| 文字 | Agent 读的 briefText | 卡上有的都有 | 不随用户选的大小变 |
| 悬停 | Tab 和卡的提示 | 一句话的结论，和它回答的问题 | 一句 |

- 单位放不下的长说法放进 aside（卡上数字旁边那一行），不塞进单位。
- 名字长于 14 个字符的块，另给一个 tab 用的短名；卡上照旧用全名。
- 12-08 在 SDK 页量的（每格 107 px 宽）：12 格里 4 个名字被截断，3 格的单位折成两到四行，整排因此被撑到 108 px 高。其中 SDK 自己的几块已改短，别的线的块等这一节进 main 后交给各线。
- 分工：每格的宽高、横向滑动、短名字段归 ui-console；每块给什么内容归它的线；格式和检查归 SDK。
- 探针（只记不拦，待做）：每个 preset 里，短名超长、单位超长、单位折行的 tab 有几个、是哪几块。

### 5f. Summary 由用户组（v1.13，Owner 12-08 晚）

一个 Summary 里放哪些 widget、按什么顺序，归用户定，不写死在代码里。用户也能用登记过的 widget 拼一个自己的 Summary。

- 预设（preset=sdk 这类）登记的那张名单只是默认值；用户存了自己的名单，就按用户的画。「Back to the default list」把名单恢复成默认。
- 自己的 Summary 用 `#brief?page=my-<名字>` 打开，新建时是空的，可以加、删、排序；「Delete this summary」把它删掉。
- 每个预设页和自己的页，标题下都有一个「Customize」：
  - 列出当前的 widget，每个可以往前、往后挪，或者拿掉；
  - 按名字搜全部登记过的 widget，点一下加进来；
  - 恢复默认，或者新建一个自己的 Summary。
- 看板类的 widget（plan-*）要读某一条线的计划，只在地址里带了 line= 的页面上才列出来。
- 存储：平台 briefpages，按用户存，`GET/PUT /api/v1/agentrt/brief/pages`；读的时候走引擎（agents?read=brief-pages）。写不进去时（例如本机只读），改动只留在当前标签页，面板上写明这一点。
- 只改页面上画什么：每块 widget 读什么数照旧，Agent 读到的文字版跟着当前这页的名单走。
- 换大小（5d）只要点一下：卡角 S、M、L、XL 四个按钮并排，再点一下当前亮着的那个就回到默认。

### 5g. 卡头只有一种版式（v1.14，Owner 12-08 晚）

不管卡片是什么尺寸，卡头都照同一种版式排；尺寸变了，卡头不跟着乱。

- 第一行：左边是名字、「?」和标签；右边固定是 link、时间和 ›。时间永远在第一行最右，不折行，也不被截。
- 放不下时，名字先让，结尾变成 …；卡片窄到 190px 以下，时间只留「几秒前」，不显示倒计时。
- 范围说明：卡片内容宽 340px 以上时，夹在名字和时间中间，放不下就截成 …；窄卡，或者 fit 卡（字只折不截），放到第二行。
- 换大小的控件（5d）浮在卡片上沿、跨在卡片之间的缝上，鼠标移上去才出现，不占卡头的位置（以前卡头右边让出 96px 给它，时间就被挤到左边或下一行）。

### 5h. 改 Summary 就在页面上改（v1.15，Owner 12-08 晚）

5f 的工具不再单独占一个面板，直接放进标题栏：

- 标题栏中间是三样东西，像 dashboard 的搜索框：
  - 一个搜索框：输入名字，点一下或按回车，就把那个 widget 加进来；
  - Edit：进入编辑状态；
  - ⋯：你自己的 Summary 列表、新建、恢复默认（自己的 Summary 是删除）、存储说明（存不下时 ⋯ 上亮一个点）。
- 编辑状态下：
  - 卡片外圈画虚线，按住拖到别的卡上，落在那张卡的前面或后面（落点处有一条蓝线）；鼠标移动 6px 才开始拖；手指要按住 280ms 才开始拖，所以划一下还是滚页面。
  - 卡片左上角有 ×，点了就拿掉；卡角的大小控件一直显示。
  - 编辑状态下按一下卡不会打开它。点 Done 退出编辑。
  - 每次改动（拿掉、移动、进出组、改组名、改 L/XL、解散组）都立刻存下，底部弹出一条「Hooks taken off · Undo · ⌘Z」，5 秒内点 Undo 或按 ⌘Z 就退回上一步；5 秒内再改一次，提示重新计时，Undo 只退一步（v1.17）。
- 只吸附到网格，不能随便摆位置：先后顺序就是重要程度，网格按这个顺序排，Agent 读的文字版也按这个顺序。
- 标题栏的时间窗缩短成「7d · Dec 1–7 vs before」；整句放在鼠标悬停里，Agent 读的文字版照旧用整句。

### 5i. 组（v1.16，Owner 12-08 晚）

组是 Summary 上的一个位置，可以放几个 widget，像手机桌面把几个小组件框在一起。

- 大小：组占 L 或 XL。6 列时，L 组宽 3 列，XL 组宽 6 列；4 列和 2 列时，组和页面一样宽。
- 组里的排法：用和页面同一套格子（S 1×1、M 2×1、L 3×2），每张卡还是它自己的尺寸，不会被挤到它没设计过的宽度。组里放几行，组就有几行高。组不会被拉宽去填满一行。
- 原先说的固定模板（L 里放 2M、4S 这类）不用了：我们的 L 是 3×2，按苹果的模板放不下；用同一套格子，效果一样，也不用另记一张模板表。
- 组名浮在组的上边框上，不占卡片的高度。编辑状态下，组名可以直接改，旁边有 L/XL 切换和 Ungroup（解散后，组里的卡回到组原来的位置）。
- 编辑状态下：
  - 卡拖到组的空处，就放进组；拖到组里某张卡上，就插在它前面或后面；拖到组外，就拿出来。
  - 组本身也能整个拖，但组不能放进另一个组。
  - 标题栏的「Group」新建一个空组，放在最后。
- 一个 widget 只在一个地方：要么在页面上，要么在某一个组里。
- 存储：平台 briefpages 的 Page 加了 groups 字段（group-<n> 到 {title, size, blocks}）。group-<n> 在 blocks 里占一个位置；平台检查：组有没有放进页面、大小是不是 L 或 XL、有没有重复、组里有没有再放组、总数有没有超过 60。
- Agent 读的文字版：组的第一张卡前面写一行「Group: <组名> (L, n widgets)」，组里的卡缩进两格，读的人看得出组在哪结束（v1.17）。
- 改了名单以后，页面要重新读数。读数期间先按新顺序显示上一次的卡片，页面不会空白。

### 5j. 读数怎么等、慢了怎么办（v1.17，Owner 12-08 晚）

起因：Owner 觉得 widget 和 Summary 打开都慢。PROD 实测，Board 2.7 秒、CI 3.1 秒、Station 16 秒才出第一张卡，而且第一张卡和最后一张同时出现：页面一直等到所有读数都回来才一起画，最慢的那个决定整页多慢。

规则，所有 widget 一样，由框架做，积木不用写任何东西：

1. **每张卡只等自己的数。**
   - 框架建每块积木时，看它实际碰了哪些读数；碰到还没回来的，这块就算「还在读」，其余照常画出来。积木不用自己列它读哪些数。
   - 还在读的卡占着自己的格子：上面写名字，下面是三条闪动的灰条。读数回来后换成真卡。
   - 表格形式的整块也一样：写名字，下面放占位条。
   - 页面自己还在等的只剩三样，都很快：页面身份、地址里点名的备注、只看 Handed out 时的任务信。线的最新备注、CI 线的备注都改成回来再补上，不挡页面。
2. **上次的数先画。**
   - 每个读数最近一次的原始答复存在这个浏览器里，最多存一天。下次打开先拿它画（重新过一遍解析，解析不过就不用），卡角的时间写的就是那份数的时间；读数过了各自的新鲜期，后台再读一次，回来就替换。
   - 超过 40 万字符的答复不存；浏览器存满时，先清最旧的一半。
3. **等久了要说出来。** 还在读的卡：3 秒内写「reading…」；超过 3 秒写「still reading <什么> · 8 s」；超过 10 秒前面加「slow:」，字变成警告色。
4. **慢的读数要看得见。**
   - SDK 页加一块「Slowest reads」（sdk-read-times）：引擎自己记的每个读数（engine_read_seconds）过去一天在 PROD 的 p90、中位数和每天读几次，由 Prometheus 算，积木只排序。p90 到 2.5 秒算慢，卡片数慢的有几个，列最慢的三个。
   - 引擎的直方图最高一档是 10 秒，到顶写「≥ 10 s」。
   - 读数经引擎的三条命名查询来（engine.reads.slow、engine.reads.median、engine.reads.calls），由引擎线登记；登记之前，卡上写引擎拒绝的原因，不写 0。
   - 慢的读数归它的主人修（LAW-7.4）：本块只负责让它被看见。

实测（本机，PROD 读数，开发模式）：
- Board：页面框架出来后 0.15 秒出卡，原来 2.7 秒。
- Station：0.64 秒出九张占位卡，1.1 秒填完。
- CI：六张卡都要 evaluation，而 evaluation 本身要 3.5 秒，所以第一次打开还是要等；第二次打开先画上次的数。

### 5k. 设计和实际差多少：对齐要一直看得见（v1.18，Owner 12-08 晚）

起因：规范一版比一版细，各线的积木不可能一次对齐，对齐是长期的活。SDK 页要能看出来：架构按设计推到了哪、实际和设计差在哪、差的归谁。没人看得见的差距不会自己收拢。

规则：

1. **每条规范都有一项检查，每块积木逐条查。**
   - 每日扫描（scan.py `block_standard`，读数 `law_scan_ui_block_standard`）对每块 Brief 积木逐条查下面九条，缺一条记一处，写成 `<线>/<积木>: <条款>`；分母是积木数 × 条款数。
   - 条款：S（有 S 档）、card（登记里有卡片摘要）、line（写了归属的线）、ask（写了提问）、tab（Summary 的 tab 不超过 14 个字符：登记里的 `tab`，没有就看名字）、own-card（自己算卡面，不用框架的通用 S 面）、big（有比 S 大的档，而且由自己的卡画）、in-summary（至少一个 Summary 放了它）、ask-said（提问来自有人真问过的话，不是猜的）。
   - 规范加一条，同一个提交里就在 `STANDARD` 加一项检查；没有检查的条款不算立住（同 v1.8 的守法）。
   - 登记里能由代码算出的字段由代码生成，不手写：`reads`（v1.x）、`own_card`（本版，`registryOwnCard.test.ts`）。`tab` 由各线自己写进登记，卡片的 tab 从登记取。
2. **在 SDK 页上看全貌。** 积木「Standard alignment」（sdk-alignment）：按线列缺几处、缺哪几条、和上一个窗口比多了还是少了。点一条线就只看这条线的积木（`#brief?b=sdk-alignment&line=<线>`），列出每块缺哪几条。数是读数自己的，积木只做分组。
3. **人和 agent 在同一处看。** agent 用 `get_brief` 读同一个地址，各线的 Board 也能放这块。
4. **在改的地方提醒。** 改到积木文件或块登记时，提示钩子 `block-standard-hint.py` 列出这几块还缺哪几条，用的是同一个扫描器。只提醒，不拦。
5. **SDK 页按设计分组。** 一个预设可以在登记里带默认的组（`groups`：标题、L 或 XL、放哪几块）。用户没存过自己的排法时，页面按默认组打开；存过的，以用户的为准。SDK 页的四组是：
   - Coverage：SDK 看得到系统多少，即四层的接线；
   - Standard：积木守没守规范，即对齐和登记覆盖；
   - Speed：读数快不快；
   - Services for agents：给 agent 的服务。

本机实测（12-08，main 上的登记）：68 块积木，查 612 处，缺 147 处。
- 按条款：ask-said 62、tab 31、in-summary 17、big 17、card 10、own-card 10。
- 按线：11-station 41、8-5-ci-brief 37、10-cockpit 27、12-audit 10、0-2-catalog 8、sdk-widget-shell 7，其余各 1 到 5。
- PROD 的读数从 platform 发布后的第一次每日检查开始出。

### 5l. 让 agent 按主题重排一页（v1.19，Owner 12-08 晚）

起因：页面可以随意拼，能拼的积木越来越多，人一块一块挑很费劲。积木在登记里已经写了自己回答什么（answers）、能回答哪些提问（ask）、有几档大小。agent 读这些，就能按一页的主题挑积木、分组、排先后。

规则：

1. **agent 只提方案，不替人存。**
   - 工具 `put_summary_proposal`：交上页（预设 id，或 `my-<名>` 新页）、主题、理由、排法（按阅读顺序，每一项是积木 id 或 `{group, size, blocks}`），以及每块积木一句为什么。
   - 工具按积木登记逐个核对：Summary 放不下的积木、同一块出现两次，一律拒绝。
   - 核对通过后存成一份 artifact（格式 `bifrost.summary-proposal/1`），回一个地址 `#brief?preset=<id>&proposal=<sha256>`。
2. **打开地址先预览。**
   - 页面照提案的排法画，顶部一条提示条写：为什么主题排的、理由、每块的原因（点开才显示）。
   - 这个 Console 画不了的积木，提示条上点名，不画出来。
   - 提案是别的页的，或者读不到，提示条写明原因。
   - 预览时不能编辑。
3. **人点了才算数。**
   - 「Keep it」存成用户自己的排法，能撤销（5h）。
   - 「Dismiss」原样不动。
   - 一个用户存过的排法，没有他点头，任何 agent 都改不了（5f）。
4. **怎么挑**写在工具说明里：
   - 先回答主题第一问的积木排最前；
   - 相关的放进一组，3 到 5 组，组名写它回答的问题；
   - 和主题无关的不放。

分组的样子（v1.19 同时改）：组名独占组框里的第一行，组框四周留出边距，卡片不贴边。原来组名浮在框线上、压着卡片，看着挤。

### 5m. 离设计多远：一本账（v1.23，Owner 12-08 晚）

Owner 12-08 晚定：不能写死，定义要清晰，逻辑要自洽，不能重叠；四张层卡加起来必须等于 SDK 卡。哪里对不上就是 bug，要修。数据要是自己有漏洞，就不会有人信，也就没有意义。

- **定义只有一处：`console/sdk-checks.json`**。每项检查写明：读数名、在哪层（Sources、Reads、Blocks、Assembly）、属于哪一问（Connected、Standard）、单位、难度、修法、探针（测试、看什么、盲区、哪天上的 main）。扫描（`scan.py`）、层卡、「Rules and guards」、「Standard alignment」的条款、探针表全从这张表来，代码里没有手写的分类名单。`test_scan_book.py` 断言两件事：扫描发出的每条记录不是在表里，就是在 `outside` 里写明了原因；表里每项都有扫描、都只落在一格。
- **单位统一：一处 = 一样东西对一项检查查一次**。一个文件对一条规则，一个块对一条条款，一条 GET 路由对「有没有块读它」。所以各项检查的数可以直接相加。同一样东西被两项检查查，算两处（一条路由既查有没有块读、又查有没有工具调）；同一个毛病只由一项检查数。会重复数的检查放在账外，写明原因：缺原料、问法是猜的，查的块已由 `block_standard` 逐条款数过，只留给打分卡 S1、S2 用；in-summary 这条条款归 Assembly 层的 `blocks_no_summary`，`block_standard` 不再数它。
- **账怎么加**：SDK 卡 = 全部检查相加；层卡 = 它那一行（Connected + Standard）；「Rules and guards」= Standard 那一列。三处都用同一个求和函数（`sdkBook.ts` 的 `totalOf`），不可能各算各的。测试拿本机扫描的真实数断言：四张层卡相加等于 SDK 卡，Connected 加 Standard 等于 SDK 卡，规则卡等于 Standard 列，进度条各段加起来等于总数。
- **进不进总数**：一项检查要么在所有总数里，要么都不在。在，就要有数、有总数（`of`），而且是 main 现在的扫描规则版本。没量的、没发总数的、旧规则的，每张卡上都写「N not in the sum」，不偷偷丢掉。
- **Used 不进任何比例**：用没用不是毛病，只在层卡上显示。
- **每一项写难度**：Quick（改一处登记或一行，几分钟）、Rework（搬代码、行为不变，一个文件约一小时）、Build（新做一块积木、一个工具或一张卡，约一天）、Words（要有人的原话，等人）。进度条按难度拆「不守的」，旁边是「守的」。
- **卡上一项一行**，最多的在前，标签是层名，写着是谁的、怎么修；块的标准读到逐处以后按条款拆行，各条款加起来等于它的读数，对不上就不拆。

### 5o. agent 怎么读一页（v2.2，2026-12-09；owner_said b26430b7、e7357bd0）

页面给人，文字版给 agent：数相同（W5），读的范围可以不同。人要大小、分层、点进去看，是因为屏幕就那么大；agent 一次拿得到全部，不跟着一层层点。

**怎么读，看要做什么**：

| 要做什么 | 读法 |
|---|---|
| 人问一句「怎么样」 | 只给地址，一个数不读 |
| 扫很多页，看全系统 | 先读各页的摘要，再挑要紧的块读全（`b=<块,块>`） |
| 判断一页、要派活（自己的页、派单前） | 这一页读全 |
| 照一个数动手：派单、删东西、报警 | 先到来源核这一个数（块的 `source` 那行写着是哪条读），再动手 |

**摘要要写明自己漏了什么**：只带三条例外的摘要，末尾写出哪几块还有多少行没给、读全的地址。读的人知道自己没看见什么，才选得对。

**积木这一边要守的**（agent 照着读，错一处大家一起错）：
1. 例外只放真有问题的，不拿「最多的三个」充数。
2. 标绿的行写绝对数和最差的那一条；比例会把问题盖住。
3. 同一个数在一页里只有一个说法；口径真的不同，就写明不同在哪（「到昨天」「目录里的」「在跑的」）。
4. 列名说的是它装的东西（12-09：「Median」一列装的是总时长，读成一次调用 22 小时）。
5. 名字不存在就说不存在，不拿默认内容顶。

**依据**：2026-12-09 四个全新会话各跑一次，答同一套 8 题（`sdk-widget-shell/I42`）。只读摘要 11.9 万 token、84 秒，漏两件大事；每块读全 26.1 万、122 秒；先摘要再挑块读全 18.5 万、107 秒，大事没漏；不用 brief、自己翻 26.7 万、229 秒，单个数最准、看得最窄。三组读页面的都照着一个错数说：读得再全也治不了数错，所以才有上表的第四行。每组只跑了一次，是方向，不是定论。

## 6. 欠账（v1 写下时）

- W3：91 块里 35 块没有卡片。
- W6：91 块里 0 块的问法抄自 Owner 原话。先补：找块时用得最多的那些（brief-use 读数排序）。
- W1：Console 老页面 149 个分区在登记外（87 个文件）；Trade 前端未数。
- 钩子没有写成的规范，也没有 CI 里的测试。
- S6、S7、3a（v1.1）：presets 还没有 `group`，大厅平铺、不带灯（I5）。
