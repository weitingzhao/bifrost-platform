# 怎么在框架里加块（先读规范：`BRIEF-SPEC.md`）

每条线自己写自己的块文件（2026-12-07 起）。卡片外框和取数地址归 ui-console；登记结构、检查、文本版和本页归
SDK · Architecture（席位 sdk-widget-shell）。

标准原文：bifrost-ui `docs/VISUAL-LANGUAGE.md` 的 Widgets 一节（0.121.0 起）。这一页只讲在本仓库里怎么做。

**最短的路**：块读的是 evaluation 读数，就用一条命令生成骨架（下面「0. 一条命令」），填完 TODO、跑测试、打开四个地址。
读别的路由的块按第 1–3 步手写。
## 谁写哪里

| 东西 | 归谁 | 文件 |
|---|---|---|
| 块的读数、算数（中位数、窗口、逾期……） | 业务线，在引擎或 API 侧 | `api/…`、`console/src/api/engine.ts` 背后的读 |
| 块文件：把读到的数排成 `Block` 和 `CardSummary` | 业务线 | `console/src/pages/brief/<你的块>.ts`，一个模块一组块 |
| 块的测试 | 业务线 | `console/src/pages/brief/__tests__/<你的块>.test.ts` |
| 块在登记里的条目 | 业务线写条目，结构归外壳线 | `console/ui-blocks.json` 的 `blocks[]` |
| 外框、尺寸档、断点、六色、卡片组件、样式表 | ui-console | `cards/`、`brief.css`、`BriefPage.tsx`、`BriefHead.tsx` |
| 取数编排合成一套、地址（合约第 3、7 条） | ui-console | `BriefPage.tsx`、`briefSpec.ts`、`briefCards.ts`、`briefModel.ts`、`briefCells.ts`、`api/briefReads.ts` |
| 文本版、登记结构、`blockRegistry.ts`、契约检查、生成骨架的命令 | SDK · Architecture | `briefText.ts`、`ui-blocks.json`、`__tests__/widgetContract.test.ts`、`__tests__/registryReads.test.ts` |
| 规范文字（尺寸表、场景、颜色） | ui-design | bifrost-ui `docs/VISUAL-LANGUAGE.md` |

## 加一个块

### 0. 一条命令

读 evaluation 读数的块：

```sh
python3 scripts/ui-blocks/new_block.py --id ready-queue --line 8-5-ci-brief --owner coordination \
  --name "Ready queue" --answers "How many changes wait to land, and the oldest" --ask "排队等进 main 的有多少" \
  --readings ready_queue_length,ready_queue_oldest_seconds [--preset <summary 页>] [--dry-run]
```

读你这条线自己接口的块（v1.24）：把 `--readings` 换成接口的平台路径，再加上页面经由的引擎读：

```sh
python3 scripts/ui-blocks/new_block.py --id approvals-desk --line 5-approvals --owner approvals \
  --name Desk --answers "What waits on the approvals desk" --ask "审批桌上有什么" \
  --source /api/v1/approvals/readings --engine agents.approval-readings [--dry-run]
```

块文件会带上它自己的源（`blockSource`，规范 3b）：页面经引擎读，get_brief 读平台路径。骨架拿到的是一张表（接口回一个列表，或回一个对象、取它字段里的第一个列表，每行一条，先列前四个字段）和一张卡（数行数）。
引擎还不提供这条读时，页面写「not served by the engine」，找引擎线加上。不写 `--engine` 就拒绝：视图只经引擎读（ZONE-2）。

它一次写四处，下面第 1–3 步就不用手做了：

| 写到哪 | 写了什么 |
|---|---|
| `console/ui-blocks.json` | 登记条目：families S、XL，ask_source guessed，`reads` 按读数名生成，`summary` 七格（带 TODO）；给了 `--preset` 就加进那页 |
| `console/src/pages/brief/<驼峰>Block.ts` | `defineBlocks`、读数表、`build`（整表一行一个读数行；S 卡取第一个读数的和）、模块 `blockModule({... card: true})` |
| `console/src/pages/brief/__tests__/<驼峰>Block.test.ts` | 三种情况：读到、读数没值（not measured，不是 0）、读失败 |
| `console/src/pages/brief/blockModules.ts` | import 和 `MODULES` 里的一项（排在最后，就是页面不点名时的位置） |

id 已被占、不是 kebab-case、产品或 preset 或领域不存在、读数名 readout 里没有、`--source` 不是 `/api/v1/…` 或缺 `--engine`，它就拒绝，**一个文件都不写**。

生成完要做的：
1. 填 TODO：卡的 `scope`、`say` 怎么说、什么时候算 `watch`、`exceptions` 列哪几行；登记里 `summary` 的同名几格写成同样的意思。
2. 把测试里的假读数换成和 readout 一样形状的，断言你要的行和卡。
3. 跑第 4 步的测试，打开第 5 步的四个地址。

骨架生成出来就能过 tsc 和 `src/pages/brief` 的全部测试（12-09 实测两种都生成一块：77 个文件、827 条），所以跑红了，就是你填的内容出了问题。


### 1. 登记（`console/ui-blocks.json`）

在 `blocks[]` 里加一条。必填：

```json
{
  "id": "compute-queue",            // kebab-case，全登记唯一，前缀用你的产品
  "product": "compute",
  "kind": "block",
  "families": ["S", "M", "XL"],     // 支持哪几档，必须有 S（检查守着）
  "name": "Queue",
  "answers": "一句英文：这块回答什么问题",
  "ask": ["算力排队怎么样"],
  "ask_source": "guessed",          // 从真实提问里抄的写 said
  "url": "#brief?b=compute-queue",  // 单独打开它的地址
  "owner": "<domain-ownership.json 的领域 id>",
  "line": "<你的席位 id>",
  "reads": []                       // 先留空，写完块后用 WRITE_READS=1 生成
}
```

档怎么选（按格子，6 列栅格）：

| 档 | 格 | 放得下 |
|---|---|---|
| S | 1×1 | 名字、大数、一行字或小条 |
| M | 2×1 | 大数，旁边 ≤3 条例外或小图 |
| L | 3×2 | 大数、图例、≤3 组行 |
| XL | 6×2 | 整张表或整张图 |

卡片高度固定，放不下的收进 `+N more` 或去单独打开的页面，不撑大卡片。

块要进某个 summary 页（preset），在 `presets[]` 对应那条的 `blocks` 里加上 id；新开一页就加一条 preset。

### 2. 块文件

一个新文件，顶层声明它画哪些块：

```ts
import { defineBlocks } from './blockRegistry'
defineBlocks('compute-queue')
```

这个文件只做一件事：**把已经算好的数排成块**。导出一个模块（类型在 `blockModule.ts`）：

```ts
export const COMPUTE_BLOCKS = defineBlocks('compute-queue')
export const COMPUTE = blockModule({ ids: COMPUTE_BLOCKS, readings: COMPUTE_READINGS, build: computeBlock, card: true })
```

- `readings`：每块要的 evaluation 读数名（不读的用 `noReadings(COMPUTE_BLOCKS)`）；
- `build(id, spec, src)`：返回 `Block`（表格形，供 `as=page` 的全量和 `as=text`），`card: true` 的块在 `card` 里带上
  `CardSummary`（卡片形）。同一个函数产出这两样，页面和文本版就说同样的数；
- 芝加哥日期（`CT_DAY`）、截断（`clip`）、地址编码（`enc`）从 `briefKit.ts` 取，不在块文件里另抄一份。

`CardSummary` 只填四格：`main`（大数和单位）、`say`（一句话）、`chart`（小图，从 `CardChart` 里挑形状）、
`exceptions`/`groups`（行）。外框的东西（圆角、页头、问号、刷新时间、来源、空态、加载态、出错态）不要自己画。

读不到时别拿 0 冒充：用 `briefCells.ts` 的 `NOT_MEASURED` / `NOT_READ_HERE` / `plainReason`，卡片 `state` 填
`unmeasured`。

### 3. 接进外壳

往已有的块文件里加块：只改块文件和 `ui-blocks.json`，框架从模块表（`blockModules.ts`）自己读到。
新开一个块文件：在 `blockModules.ts` 的 `MODULES` 里加上它的模块（位置就是不点名时页面的顺序）。

读的是新源（不是 evaluation readings）时：在块文件里写一个 `blockSource`，挂进模块的 `sources`（规范 3b，`readTimesBlocks.ts` 是现成的样子），不改任何框架文件。
页面和文字版都从读表读它，所以 12-06 那种「页面有数、文字版说 not read」的事不会再出：两面读的是同一条。

要改结构（加参数、换编排方式），先写信给这个文件的主人（见上表）。

### 4. 测试

- 你的块：喂一份假读数，断言 `Block` 的行和 `card` 的四格。
- 跑 `cd console && npx vitest run src/pages/brief`，以下几个会自动替你查：
  - `widgetContract.test.ts`：每块有 `families` 且含 S；声明的每一档都能用 `b=<id>@<档>` 打开（打不开的记在
    `NOT_OPEN_YET`，只许减）；样式表里没有只给一张卡的规则；
  - `blockRegistry.test.ts`：`defineBlocks` 的 id 和登记对得上；
  - `briefSourcesPlan.test.ts`：登记里的每个地址，文本版都读了它标记的源。
  - `registryReads.test.ts`：`reads` 由代码生成，不手写。块单独打开时文本版请求的每条路径（evaluation 按
    `name=` 一条一条）都要登记上；登记里多出来的，只许是代码里写着字面量的「后一步读」。改了块之后跑
    `WRITE_READS=1 npx vitest run src/pages/brief/__tests__/registryReads.test.ts`，登记就按代码改写好了。
- `get_brief` 的文本版：`cd mcp/platform && node --import tsx --test src/briefTool.test.ts`。块文件里的运行时
  import 用相对路径，不用 `@/`（见本目录 `README.md`）。

### 5. 打开看

- `#brief?b=compute-queue`：单独打开（XL 或整页）；
- `#brief?b=compute-queue@s`：S 卡；
- `#brief?preset=<你的页>`：在 summary 里；
- `#brief?b=compute-queue&as=text`：Agent 看到的文字。

四个都对才算加完。

## 一条线的 conclusion（格式 v1，2026-12-08）

每条线有一个 `<产品>-conclusion` 块，Owner 在 `#brief?preset=architecture` 里把各线的放在一起看，所以只有一种格式。
依据：SDK 能力对齐（owner_said 2f575735）。

**登记**（`widgetContract.test.ts` 查）：

- `families` 含 S，并含 L 或 XL（大卡）；
- `summary` 的 `main`、`say`、`state`、`exceptions`、`chart` 都写上，`size` 是 `hero`；
- `line` 填这条线的席位，`owner` 填它的领域。

**卡片**（`CardSummary`）：

| 格 | 写什么 |
|---|---|
| `main` | 这条线自己的一个数，系统产的；读不到时 `state: 'unmeasured'`，不写 0 |
| `say` | 一句话，说这个数意味着什么 |
| `state` | 只用 `clear`、`watch`、`unmeasured` |
| `exceptions` | 最多 3 条，每条 `href` 指到块里那一行 |
| `side` 第一行 | **Interface 行**：`interfaceLine(src.capabilities, '<席位>')`（`capabilityBlocks.ts`），写这条线开了几条路由、几个工具、几个动作，探针标了几处，`href` 指到 `line-capabilities&line=<席位>`。整个对象原样放进 side（`side: [interfaceLine(...), ...]`，side 的一行可以是 `{text, href}`，卡上点得过去）。各线措辞一样，不自己写 |

**线自己写的话**：本线在命名和布局上看到的问题（每条带出处：哪个工具、哪条路由），用 `put_brief_note` 写成
brief note，挂在这个块上。页面画成虚线、标 LINE，文本版标「the line's own words」，不进 `main`、`say`，也不进
系统的数。探针标出来的那些在 `line-capabilities` 里，不用抄。

**采用**：卡片画上 Interface 行的那个提交里，把块 id 加进 `conclusionFormat.ts` 的 `CONCLUSION_FORMAT`（这样它就会读
capabilities），再从 `widgetContract.test.ts` 的 `NOT_FORMAT_YET` 删掉。然后跑 `WRITE_READS=1` 重生 reads。新的
conclusion 一上来就要在 `CONCLUSION_FORMAT` 里。

## 不许做的（检查或评审会拦）

1. **样式表里写只给自己这张卡的规则**：选择器里出现块 id、`[data-block=…]`、`[data-id=…]` 带值，
   `widgetContract.test.ts` 直接失败。需要新样式就给 ui-console 写信，加成框架的通用能力，所有卡都能用。
   旧的这类规则记在 `__tests__/widgetCssBaseline.json`，只降不升；你删掉一条就把基线里那条也删掉。
2. **在块文件里算数**：中位数、前一窗口、逾期判断、正则解析英文 status、`measured_by` 抄写——这些在引擎或
   API 里算好再给块（ZONE-2、LAW-8）。块文件只挑、排、说。
3. **一个函数画所有档**：每档一个小函数，吃同一份装配好的数据。页面那么大的函数按档拆开。
4. **在块里写断点**：宽度断点只在框架里一处（6/4/2 列）。
5. **手抄登记**：`reads` 用 `WRITE_READS=1` 生成，`registryReads.test.ts` 对账；`url` 的对账（每块都能 `b=<id>` 单独打开）
   归 ui-console（合约第 7 条）。
6. **不声明 S**：大厅和 summary 顶部的瓦片都读 S，没有 S 的块进不了这两处。

## 找谁

- 外框、档、地址：ui-console。
- 登记、文本版、生成骨架的命令、检查报错看不懂：SDK · Architecture（roster:sdk-widget-shell）。
- 读数从哪来、引擎读法：UI 引擎线。
- 规范本身（尺寸、颜色、场景）要改：ui-design。
