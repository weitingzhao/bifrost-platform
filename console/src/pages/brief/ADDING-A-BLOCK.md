# 怎么加一块积木（v2.3，2026-12-09）

每条线自己写自己的块文件（2026-12-07 起）。卡片外框和取数地址归 ui-console；登记结构、检查、文本版、脚手架和本页归
SDK · Architecture（席位 sdk-widget-shell）。

**写一块积木要读的只有：本页，加 `BRIEF-SPEC.md` 的第 2 节（积木要守的）、3b（框架怎么接）、第 4 节（agent 怎么找）。**
规范 5b–5m 是 SDK 自己的评价体系、探针和编辑器，写块不用读。尺寸和颜色的原文在 bifrost-ui `docs/VISUAL-LANGUAGE.md`。

v2.0 按两个冷启动试点改（12-09，sdk-widget-shell/I17：一块读 evaluation 读数，一块读回单个对象的路由）：他们只拿文档做，
卡在哪、猜了什么，下面逐条补上了。v2.1 补第二轮（各线照 v2.0 做块）报回来的卡点。v2.2：新块一生成就守全标准（必须说它在哪个 summary），登记插在自己那条线
的最后一块后面，两条线同时加块不再撞车。

## 谁写哪里

| 东西 | 归谁 | 文件 |
|---|---|---|
| 块的读数、算数（中位数、窗口、逾期……） | 业务线，在引擎或 API 侧 | `api/…`、引擎背后的读 |
| 块文件：把读到的数排成 `Block` 和 `CardSummary` | 业务线 | `console/src/pages/brief/<你的块>Block.ts` |
| 块的测试 | 业务线 | `console/src/pages/brief/__tests__/<你的块>Block.test.ts` |
| 块在登记里的条目 | 业务线写条目，结构归 SDK | `console/ui-blocks.json` 的 `blocks[]` |
| 外框、尺寸档、断点、六色、卡片组件、样式表 | ui-console | `cards/`、`brief.css`、`BriefPage.tsx`、`BriefHead.tsx` |
| 取数编排、地址 | ui-console | `BriefPage.tsx`、`briefSpec.ts`、`briefCards.ts`、`briefModel.ts`、`briefCells.ts`、`api/briefReads.ts` |
| 文本版、登记结构、`blockRegistry.ts`、契约检查、脚手架 | SDK · Architecture | `briefText.ts`、`ui-blocks.json`、`__tests__/widgetContract.test.ts`、`scripts/ui-blocks/new_block.py` |
| 规范文字（尺寸表、场景、颜色） | ui-design | bifrost-ui `docs/VISUAL-LANGUAGE.md` |

## 第一条：先概括，图只画一遍

动手前先答两句（规范 5r）：

1. **这一块的一个数、一句话是什么？** 说不出来，先别画。数要能往上加：停了几件、达没达到目标、交付了几条、欠几件、成了几件。
2. **已经有块画这份数了吗？** 有，就并进那一块（`widgets/<名字>.widget.ts` 的 `with` 能把别的块的卡一起拿来画），
   不另画一张；被并的在登记里写 `no_widget`。

登记里多写两个字段：`class`（now、health、build、debt、history 里的一个）、`home`（算在哪个领域的页；不写就是你的席位所在的那页，各领域都有行的写 `null`。它不是 `owner`：`owner` 是地图上的领域，`ui` 这一页是 UI 游戏化线的）。
写完它就在自己领域的页和大厅里，不用改页面代码；缺了什么，大厅页脚会写出来。

## 加一块

### 1. 先查有没有块已经答了这个问题

- `get_ui_blocks ask=<人会怎么问>`：agent 就是这样找块的（规范第 4 节），你的问法搜得到别的块，多半已经有人答了。
- 在 `console/ui-blocks.json` 里搜你要读的读数名或路由（`reads` 字段）：已经有块读同一份数时，先想清楚是改那一块，
  还是另加一块；另加的，在登记里写 `confused_with`（`{"<那块 id>": "问「…」给那块"}`），agent 才分得清。

### 2. 找数据和它的形状

两种源，选一种：

- **evaluation 读数**（平台已经算好的数）：`get_evaluation_readings name=<名>` 看值，定义在 `api/internal/evalreadings/*.go`。
  - 读数是**闭窗口**：终点是最后一个已经结束的芝加哥整天，不是此刻。块问的是「现在」时，卡上写明是哪天结束时
    （`end of Dec 8`），或者换一个实时的路由。
  - 很多读数有一行 `repo=all` 或 `pipeline=all` 加每个分项一行：卡取 all 那行，**不把分项加起来**（加起来每件算两遍）。脚手架已经这样做。
- **你这条线自己的路由**（`/api/v1/…`）：页面只经引擎读（ZONE-2），要找到经由它的引擎读。
  - 引擎给哪些读：`curl -s https://ops.bifrost.lan/engine/v1/live`，看 `reads.listed.<group>`（不要 token）。
    本机连不上，或者证书不认：不要加 `-k`，改看 `console/src/test/engineAnswers.ts` 的 `ENGINE_READ_PATHS`（测试认识的引擎读和各自的路由），
    再看引擎仓库里该组的读。两处都没有，就当引擎还没给。
    写成 `<group>.<name>`，在第一个点切开：`infra.cluster.postgres-backup` 是 group `infra`、read `cluster.postgres-backup`。
  - 引擎还没给这条读：找引擎线加；在那之前页面写「not served by the engine」。
  - **先取一份真实答复**（该领域的 MCP 工具，或 curl 路由），看它是一个列表还是一个对象，后面的测试就用它。
    没有 MCP 工具、路由又要 token 的（agent 不读 token），按顺序退一步：
    1. `save_engine_reads`：从 PROD 存一份引擎读的答复；
    2. 在本机跑那条路由的 Go handler 或它的测试，用它的输出；数据要从库里来的，用只读身份 `agent_reader`。
    退到第 2 步的，在测试里写一句答复是从哪来的，交单时写明「没对过 PROD 的答复」，上 PROD 后用 `get_brief` 补核。

### 3. 一条命令生成骨架

```sh
# evaluation 读数
python3 scripts/ui-blocks/new_block.py --id <id> --line <你的席位> --owner <领域> \
  --name "<Name>" [--tab "<短名>"] --answers "<一句英文：回答什么>" --ask "<人会怎么问>" \
  --readings <读数>,<读数> --preset <summary> | --no-summary "<为什么哪页都不放>" \
  [--goal "<一句英文：这块要做到什么>" | --counted-in <块>] [--said] [--dry-run]

# 路由回一个列表（每行一条）
... --source /api/v1/<路由> --engine <group>.<name>

# 路由回一个对象（一份状态、一份报告）
... --source /api/v1/<路由> --engine <group>.<name> --shape object
```

- `id`：kebab-case，至少两段，全登记唯一；前缀不查，写这块讲的东西（`pg-backups`、`compute-queue`）。
- `--product` 默认 `brief`；只有你的线在 `products[]` 里有自己的产品，才填它。
- `--name` 长于 14 个字符就要给 `--tab`（tab 上的短名，规范 5e），不给就拒绝。
- `--preset` 和 `--no-summary` 必须给一个：块要么在一个 summary 里，要么写明为什么哪页都不放（规范 S8）。都不给就拒绝。
- 放进的 summary 有目标（现在是 `sdk`、`map`），这块也要写自己的 `--goal`：一句能判断对错的话，写法见规范 5q。和别的块数的是同一批东西，改写 `--counted-in <那块>`。两样都不给就拒绝。写了目标，卡上要有 `gauge`，没有就算没量到。
- 提问是别人原话问过的加 `--said`。`--ask` 可以重复；问法不是从 owner_said 抄的，就是 `guessed`（任务信里转述的话也算 guessed）。

它一次写四个文件，不改任何框架文件：

| 写到哪 | 写了什么 |
|---|---|
| `console/ui-blocks.json` 的 `blocks[]` | 登记条目：families S、XL，`own_card`，`ask_source: guessed`，`reads`，`summary` 七格（带 TODO），有 `--tab` 就写 `tab` |
| `console/ui-blocks.json` 的 `products[]` | 把 id 加进你的产品（默认 brief）的 `blocks`，不加就进不了目录。登记、产品名单、模块表都插在你这条线最后一块的后面 |
| 同上的 `presets[]` | 加进 `--preset` 那页；给的是 `--no-summary` 就不加，理由写在块上 |
| `<驼峰>Block.ts` | 块文件：只有源、整表的列和行、卡面；名字、没读到、卡的底子和模块归框架的 `sourceBlock`（BRIEF-SPEC 5p） |
| `__tests__/<驼峰>Block.test.ts` | 测试骨架 |
| `blockModules.ts` | import 和 `MODULES` 里的一行（一个模块一行） |

id 已被占、不是 kebab-case、产品或 preset 或领域不存在、读数名 readout 里没有、`--source` 不是 `/api/v1/…`、缺 `--engine`、
名字太长没给 `--tab`，它就拒绝，**一个文件都不写**。`--engine` 不在测试认识的引擎读里时，它照写，但打一行 warning，
让你去 `/engine/v1/live` 核一下。

三种骨架各是什么样：

| 骨架 | 整表 | 卡 |
|---|---|---|
| 读数 | 每个读数行一行：Reading、Labels、Value | 第一个读数的 all 行；没有 all 行才把各行加起来 |
| 列表路由 | 每行一条，先列前四个字段 | 数行数，`clear` |
| 对象路由 | 每个字段一行：What、Value | **一直是 `unmeasured`**，直到你挑出答问题的那个字段 |

列表骨架的解析不认识的东西一律抛错，不悄悄丢掉：回的是对象就让你用 `--shape object`；列表里不是一行行对象（比如一串字符串）也抛错。
否则「有卡住的备份」会被读成 0 行、卡片报绿（试点 B 撞上过）。

### 4. 填 TODO

**先换测试里的答复。** 骨架的测试喂的是编出来的形状，所以骨架本身总是绿的；**绿不说明你的解析对**。第一步就把第 2 步取到的真实答复
抄进测试，再断言你要的行和卡，再加几种要人管的答复（过期了、卡住了、读不到）。
答复很长的，裁到断言用得着的几行；还是长，就放 `__tests__/<你的块>.fixture.json` 再 import。
**仓库是公开的**：账户内容、信件正文、口令，抄进去之前一律删掉或换成编的。

然后填块文件：

- **卡**：填 `main`（大数和单位）、`say`（一句话）、`state`、`exceptions`（最多 3 行，要人管的那几行；每行要 `key`、`text`、`aside`、`href` 四样，`href` 指到整表里那一行）。`id`、`name`、`scope`、`at`、
  `every`、`href`、`source`、`size`、`chart` 骨架已经带上（`scope` 要改成它数的是什么）。登记里 `summary` 的同名几格写成同样的意思。脚本改 `ui-blocks.json` 会打乱它的排版，按文本插入。
- Plan 的节（`plan-*`）不走块模块：卡片登记在 `planCards.ts` 的 `PLAN_CARD_BLOCKS` 和 `FULL_FORM`，所以没有 `own_card`；登记的 `url` 留 `part=` 那种地址，改成 `b=<id>@s` 会让 `SECTION_INFO` 找不到它。
- **`state`** 只有三个：`clear`、`watch`、`unmeasured`。
- **颜色**：例外的 `key` 和 `main.tone` 只用六个状态词：

  | 状态词 | 颜色 | 用在 |
  |---|---|---|
  | `you` | 红 | 要人管：坏了、超期了、在等 Owner |
  | `idle` | 黄 | 没人在动、停住了 |
  | `waiting` | 紫 | 在等别人 |
  | `doing` | 蓝 | 正在做 |
  | `todo` | 灰 | 还没开始 |
  | `done` | 绿 | 好的 |

- **`zero`**：只在 0 等于「没什么要说」时设，卡会折进 All clear 那一行。0 本身就是答案时（「排队的有多少」）不要设，
  不然单独打开时整张卡都不见了。
- **读失败**：
  - 读不到（网络、401、502）：骨架已经写好，卡是 `unmeasured`，`say` 写原因。
  - **回了 200，但答复里写着它看不到**（带 `error`）：在解析里抛错，当读失败处理，不要当成业务上的坏消息。
    「平台列不出备份」不等于「备份失败」。骨架的解析已经这样做。
  - 都不要拿 0 冒充（LAW-8）。
- **只挑、排、说，不算**（规范 W4）。线划在这里：

  | 算「说」，块里可以做 | 算「算」，放到路由或读口里 |
  |---|---|
  | 换单位（秒换成 `1h 30m`）、拼字句、挑 all 行、写窗口是哪天结束 | 中位数、和前一窗口比、差值、把分项加总 |
  | 按路由自己给的判定挑 `clear` 或 `watch`（`signal`、`fresh`），按原值挑（排队数 >0 就 watch） | 自己定一个时间阈值判逾期（超过 N 小时算晚） |

  数行数算「说」，前提是答复给的是全部；路由有 `limit`、会截断的，用它自己给的总数，没有就写明「前 N 条」。
- **整表上方的一句话**放 `lead`：这次读出来的结论，或比上一窗口差在哪。每次都一样的定义放 `rules`，某一格为什么没量到放 `notes`。
- **时长**：`briefCells.secondsText` 写 `45s`、`12m 5s`、`1h 30m`、`2d 3h`；单位是 seconds 的读数，`valueText` 已经用它。
- **列宽 `cols`**：表格默认把列当成窄的数字列。放文字的列要声明，不然会被压窄，折成四五行：

  ```ts
  cols: [{ width: '28%', wrap: 'word' }, { role: 'text', wrap: 'word' }]   // What、Value 两列都是文字
  ```

  对象骨架和读数骨架已经带上；列表骨架挑完列后自己补。这个只有打开页面才看得出来，测试查不出。
- **文字版的行数**：`as=text` 和 `get_brief` 默认只给前 12 行（`DIGEST_ROWS`）。agent 需要整张表时，在 `Block` 上写 `wholeInText: true`。
- **档**：登记的 `families` 写你核过的档，S 加一个大档（L 或 XL）就合规。读者能在卡角把任何一块改成四档中的任何一档，
  框架用同一张卡画（规范 5d），不用每档写一个函数。
- 芝加哥日期（`CT_DAY`）、截断（`clip`）、地址编码（`enc`）从 `briefKit.ts` 取，不在块文件里另抄一份。
- 块文件里的运行时 import 用相对路径，不用 `@/`（get_brief 在 Node 里跑它，见本目录 `README.md`）。

读的是新路由时，源就写在块文件里（`blockSource`，规范 3b；`readTimesBlocks.ts` 是现成的样子），页面和文字版读同一条，不改任何框架文件。
要改框架（加参数、换编排方式），先写信给它的主人（见上表）。

### 5. 进不进 summary

- 你这条线有自己的 summary（`presets[]` 里 `line` 是你），问法属于那一类，就给 `--preset`。
- summary 是别的线的（比如 `ci`，那六张卡是 Owner 定的），不要自己加：写信给那条线（`roster:<席位>`），由它决定。
- 不进任何 summary 也能合规：每日扫描记一处 `blocks_no_summary`，只报不拦。

### 6. 测试

- 跑之前先记下数：`cd console && npx vitest run src/pages/brief`。跑之后只应该多出你自己那几条，原来的一条都不少、不红。
- 下面几个会自动替你查：
  - `widgetContract.test.ts`：families 含 S；声明的每一档都能用 `b=<id>@<档>` 打开；样式表里没有只给一张卡的规则；
  - `blockRegistry.test.ts`：`defineBlocks` 的 id 和登记对得上；
  - `registryOwnCard.test.ts`：`own_card` 和模块的 `card: true` 对得上；
  - `blockSources.test.ts`：源的名字唯一、带引擎读；
  - `registryReads.test.ts`：`reads` 由代码生成。改了块之后跑
    `WRITE_READS=1 npx vitest run src/pages/brief/__tests__/registryReads.test.ts`，登记就按代码改写好了。
- `tsc --noEmit -p .` 也要干净。
- **在临时 worktree 里跑**（进 main 本来就要在临时 worktree 里提交）：console 的 tsconfig 和 vite 都指向 `../../bifrost-ui/dist`，
  也就是临时目录旁边的 `bifrost-ui`。旁边没有，或者指向的那份落后 main，`tsc` 会报找不到 `@bifrost/ui/…`，
  vitest 有 9 个文件红，**和你的块无关**（12-09 两条线都撞上过）。先这样准备：
  `git -C <工作区>/bifrost-ui worktree add --detach <某目录>/bifrost-ui origin/main`，在里面 `npm ci && npm run build`，
  再在临时目录的上一级放一个叫 `bifrost-ui` 的符号链接指过去；console 里 `npm ci`。

### 7. 在本机看到真数

四个地址都要看过才算加完。会话里没有 `save_engine_reads`（开得早的会话拿不到），或者引擎还没给这条读，本机就看不到真数：
不用为它换会话，交单时写明「本机没看到真数」，上 PROD 后四个地址补看一遍，再用 `get_brief` 核文字版。

- `#brief?b=<id>`：单独打开（整表）；
- `#brief?b=<id>@s`：S 卡；再在卡角把四档都点一遍；
- `#brief?preset=<你的页>`：在 summary 里（进了 summary 才有）；
- `#brief?b=<id>&as=text`：agent 看到的文字。**发布前以这个为准**：MCP `get_brief` 读 PROD 的数，跑的是你会话所在共享检出里的代码：检出旧了就没有新块，要以 PROD 页面上的 as=text 为准。

本机 Console 怎么拿到 PROD 的数（端口先挑空的：`lsof -iTCP:<端口> -sTCP:LISTEN` 没输出才用；5190、8796 这些默认端口常被别的会话占着）：

- **有 viewer token 的人**：`PROD_READ_TOKEN_FILE=<token 文件> PLATFORM_CONSOLE_PORT=<端口> npm run dev:prod-read -- --host 127.0.0.1 --strictPort`。
  agent 不读、不填 token。有些引擎读不要 token，不带它也读得到。
- **agent：快照模式**，不碰 token：
  1. `save_engine_reads name=<你的块>`：把页面要读的那几条从 PROD 存成本机快照（回执给出目录）。第一次回 502 的，再存一次。
  2. 另起一个本机 UI 引擎（本机代码在 `~/agent-work/ui-engine/engine-local`，只起进程、不改文件）：
     `cd ~/agent-work/ui-engine/engine-local && PORT=<引擎端口> PLATFORM_API_URL=http://127.0.0.1:<Console 端口> node src/main.ts`
  3. 起 Console：`cd console && PROD_READ_SNAPSHOT=<快照目录> PROD_READ_ENGINE=http://127.0.0.1:<引擎端口> PLATFORM_CONSOLE_PORT=<Console 端口> npm run dev:prod-read -- --host 127.0.0.1 --strictPort`
  4. 页面缺的读记在快照目录的 `missing.txt`：照它再 `save_engine_reads` 一次。页面还留着先前失败的答复，就换个地址再强刷。
     快照模式下第一张卡要十几秒才出来。

### 8. 进 main

块在 bifrost-platform：在临时 worktree 里提交，推 `ready/<名字>`（`release-and-approvals`）。上了 PROD 之后打开 `#brief?b=<id>&as=text` 再核一次文字版。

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
6. **不声明 S**：summary 顶部的小卡读 S，没有 S 的块进不了那里。

## 找谁

- 外框、档、地址：ui-console。
- 登记、文本版、生成骨架的命令、检查报错看不懂：SDK · Architecture（roster:sdk-widget-shell）。
- 读数从哪来、引擎读法：UI 引擎线。
- 规范本身（尺寸、颜色、场景）要改：ui-design。

## What an agent gets of it

Nothing to write. From the form (`ask`, `answers`, its class and domain) the engine makes the skill's catalog line, the
questions the hook points by, and the call that reads it, `get_brief w=<id>` (bifrost-sdk: sdk/agents, sdk/told.ts;
`/widgets.json` beside the page is the list). A form they cannot be made from fails `pull.test.ts`, which also takes every
widget out and puts it in again. As an install for another system: `node node_modules/bifrost-sdk/sdk/agents/install.mjs <system.ts> <folder>`.
