# Bifrost SDK · Brief 规范 v1.7（2026-12-08）

归 SDK · Architecture（席位 `sdk-widget-shell`）。名字和方向：owner_said 27239825（三层、积木、由下往上、两个面），归属：owner_said 6135c526、3e7db670。
这一页定 Brief 是什么、积木要守什么、怎么拼、agent 怎么找到、每条由哪道检查守着。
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

**覆盖面的另一头：系统有的数，有没有积木读（v1.5，sdk-widget-shell/I13）。** 领域合约（`config/domain-ownership.json`）里的每个 GET 读口，都该有一块登记过的积木在 `reads` 里读它；没有的，那个数在系统里，人和 agent 在 Brief 上都看不到。每日扫描出 `law_scan_ui_routes_no_block`，每条记录写明属于哪个领域。健康检查类读口不算。12-08：183 个里 147 个没有积木读。MCP 工具调哪条读口、哪些读口没人调、哪些工具没人认领，line-capabilities 已经有，不重做。

**还没定，先跑一阵看：** 一条线要不要允许多块结论；分组之外，大厅还要不要再分一层。看到实际用的情况再改，不预先加层。

## 2. 积木（widget）要守的

| # | 要求 | 为什么 | 守它的检查 |
|---|---|---|---|
| W1 | 登记在 `console/ui-blocks.json`，id 全局唯一、kebab-case | 不登记，规范管不到，agent 也不知道它存在 | `blockRegistry.test`；登记外的老页面分区：`widgetInventory.test` 探针，只记不拦（升成只许减的棘轮要 Owner 批，LAW-1.8） |
| W2 | 声明档 `families`，必须有 S；声明的每一档都打得开 | 广场和 summary 顶部只放 S；打不开的档等于假登记 | `widgetContract.test`（契约 1、6、7） |
| W3 | 有卡片形 `summary`：一个数、一句话、状态、≤3 条例外 | summary 和临时拼装都用卡片；没卡片只能退成默认 S 脸 | 未守：记在 widget-inventory（No card 列），只报 |
| W4 | 数只从系统来；读不到写 not measured，不拿 0 冒充；块文件只挑、排、说，不算 | 不漂移（LAW-8、ZONE-2） | `briefSourcesPlan.test`、`registryReads.test`（reads 由代码生成） |
| W5 | 文字版说同样的数；整表要给 agent 的块进 `WHOLE_IN_TEXT` | 人和 agent 看到的不能两样 | `brief.test`、`agentViewParity.test` |
| W6 | `ask` 写人会怎么问它；`ask_source: said` 表示抄自 Owner 原话 | agent 按人的说法找积木；找不到就会退回去扫代码 | 未守：widget-inventory（Asks guessed 列），只报 |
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
现状（I6，12-08 落）：模块表在 `blockModules.ts`，小工具在 `briefKit.ts`。往已有块文件加块只改块文件和登记；新开块文件在表里加一行。新数据源的接线（`BriefSources`、`briefText`、`briefReads`）不在本条，见 `ADDING-A-BLOCK.md` 第 3 步。

**读 evaluation 读数的块，由命令生成（v1.7）。** `python3 scripts/ui-blocks/new_block.py --id … --line … --owner … --readings …`
一次写好四处：登记条目、块文件、测试、模块表里的一行。生成出来的骨架就能过全部契约检查，线只填它要说的话。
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
| 2 读口（旁边） | `law_scan_ui_routes_no_tool`：GET 读口没有 MCP 工具调 | 98 |
| 3 积木 | `law_scan_ui_widgets_outside`、`law_scan_ui_trade_widgets`、`law_scan_ui_block_lacks`；`law_scan_ui_blocks_no_summary`：brief 积木没进任何 summary | 146、51、23、16 |
| 4 拼装 | `law_scan_ui_skills_dangling`：skill 里的 `b=`、`preset=` 指向不存在的块 | 0 |

孤儿不一定就该删。没人读的读口，可能是该补积木，也可能是该删的 GET（LAW-2.4，删除候选交给领域定）。写口和应急动作不在这组读数里。

**每层报「接上的 / 总数」（v1.7，12-08 晚）。** 每条记录除了孤儿数 `count`，还带 `of`：这次扫描看了多少个（事件种数、GET 读口数、
读数名数、brief 积木数、skill 地址数；Console 的 widget 是登记的块加登记外的分区，Trade 是它的全部面板）。读数把各仓库的 `of`
加起来放在标签 `of` 里；有一个仓库没带就不给这个标签，页面写「total not read」，不自己算。SDK summary 一层一张卡
（`sdk-layer-sources`、`-reads`、`-blocks`、`-assembly`），再由 `sdk-conclusion` 报四层里几层是整的（每个数都是 0 孤儿）；
业务域（Trade、Research）有没有自己的 summary（preset 的 group 是 domain）也写在结论里，各领域自己建。

## 6. 欠账（v1 写下时）

- W3：91 块里 35 块没有卡片。
- W6：91 块里 0 块的问法抄自 Owner 原话。先补：找块时用得最多的那些（brief-use 读数排序）。
- W1：Console 老页面 149 个分区在登记外（87 个文件）；Trade 前端未数。
- 钩子没有写成的规范，也没有 CI 里的测试。
- S6、S7、3a（v1.1）：presets 还没有 `group`，大厅平铺、不带灯（I5）。
