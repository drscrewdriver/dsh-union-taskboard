# dsh-union-taskboard（大任务板）

一份 codeplan 计划 = 一张卡；五区看板 `需求 → 计划 → 执行 → 完成`，外加 `搁置` 旁路；
SQLite 是分配权威；`.agents/plans/<slug>/` 是计划区的标准。

**纯监看/编排视图**：不开会话、不派发执行、不跑 cron、不写 progress-union。

## 本插件不是 watcher

super-agent 式规划 watcher 留在 progress-union / 原型侧。本插件只对外提供它可消费的
**只读面**（变化通知 + 规则派生建议），自身没有任何规划决策、催办或 apply 端点，
因此不会对它所展示的计划持有写权。板内的 watch 子功能（0.4.0）只同步「已进入执行区
且已绑定」的会话进度，不挪卡、不回写账本。

## 状态：`0.16.0` — 可搜索的会话绑定、两步人工覆盖完成、搁置区归属

宿主半场走 `tsc`，客户端半场由 esbuild 打成单文件；旧的 `client.js` 已删除。

| 已交付 | 后续版本 |
| --- | --- |
| SQLite 账本（schema V3、WAL、乐观 `revision`、追加式 `event`） | — |
| `.agents/plans` 扫描 + `tasks.md`/`checklist.md`/`spec.md` 解析、`plan_cache` `mtime` 短路 | — |
| 五区门槛纯函数（`src/zones.ts`） | — |
| HTTP 面：`state`/`events`/`plans`/`sessions`/`locale`/`stream`（SSE 首帧快照）/`scan`（POST 导入）/`archive`（POST 归档与还原） | — |
| 工具 `union_taskboard_list`/`get`/`create`/`update`/`link`/`watch` | — |
| 客户端：导航行 + 主栏整页（旧宿主退底栏按钮 + 浮层）、计划/会话进度、详情抽屉、SSE 断线退 5s 轮询 | — |
| 执行区实时道：每行带计划名 chip（`planSlug` 来自锚点）、常显复制完整会话 ID 的按钮；未完成且有目标（`objective` 非空）的非运行会话（含离线，保留离线徽标）留在搁置区的折叠停滞条，目标为空的行不进停滞条（运行中的会话不受此限制、始终可见）。已完成会话（绑 `done` 卡、进度达到 total，或未绑卡但 `planSlug` 属于一张 `done` 卡）退出所有实时道，只由完成区卡片承载，不再以停滞或搁置行重复出现；同一 slug 若另有未完成卡，视为新一轮并保留其行 | — |
| 执行道按卡片口径报计划名：优先显示计划卡的标题，slug 只做悬浮提示的第二段（无绑定卡时按 slug 反查） | — |
| 双击道行在当前窗口打开该会话（`uiWorkspace.openSession` 链；宿主有 `sessions.retain` 时不回退 `sessions.open`）；四道门全缺则复制 sessionId 并说明 | — |
| 「等你回答」提醒与左栏黄标同源（`userQuestions` 投影）：`open` 脉动、`continued` 静音，等待行置顶，卡片/道头/面板头三处一起计数 | — |
| 客户端：头部全局排序（编号/更新时间/名称 × 升/降，持久化） | — |
| 客户端：每列滚动滑轨（拖动或点击跳转，无溢出隐藏） | — |
| 完成区归档：超过 `archiveAfterDays`（默认 30 天）的卡把计划目录挪到 `<workspace>/.archive/<slug>`，卡折进本列「归档」组 | — |
| 每张卡两个进度口径：`tasks.md` 百分比旁边并列 `checklist.md` 百分比（完成门槛两者都要） | — |
| 锚点能力按需重探：progress-union 晚加载不再一直显示「未检测到」 | — |
| 计划区 → 完成区跨区直拖：人操作且计划 ≥85% 勾选即可（checklist 另按 90% 判） | — |
| 完成门禁：checklist ≥90% 无需备注即可关闭，低于 90% 只能由人写 `confirm` 备注豁免 | — |
| 会话绑定改为可搜索下拉：已绑定块显示会话标题（悬停完整 id）并可解绑，候选按标题或 sessionId 过滤。`/sessions` 返回 `title`（live/缓存投影或 `sessionTitle`，全部失败回退 id） | — |
| 人工两步确认覆盖完成：详情抽屉先摘要任务/清单计数，再进入二次确认（必须填写验收备注）。请求带 `override`；只有 `actor=user` 且 `confirm` 非空才能覆盖未完成门槛，模型被拒，真正覆盖时 `stage.moved` 记 `overridden: true, note` | — |
| `搁置` 旁路：人可把任意卡拖进搁置区（无前置条件），回执行区只需目标 | — |
| zh + en 内联字典、十语 locale、宿主 `/locale` 路由 | — |

## 入口：导航行 + 主栏整页

宿主声明了 `sidebar.panellist` 与 `main` 两个席位时，看板走**插件页式**入口：侧栏
多一行「大任务板」（`order: 8`，落在官方「插件」0 与「自动化任务」10 之间），点开
占满主栏整页。导航行 id / `main` key / 面板 id 同为 `union-taskboard`，关闭走
`layout.selectPanel(null)`（页头「关闭」与 `Esc` 同源）。

席位缺席（旧宿主）时退回 `sidebar.footer.action` 底栏按钮 + `shell.overlay` 浮层。
形态由 `slots.inject` 的席位回调决定，**不读宿主版本号**；同一 minor 版本在不同部署
形态下暴露的席位不同，版本判定两个方向都会说谎。两种形态互斥，任一时刻只挂一套。

## 安装

```console
npm pack
dsh plugin --profile <name> add ./dsh-union-taskboard-0.7.1.tgz
```

宿主兼容面：`engines.dsh` 为 `>=0.2.0-0 <0.4.0-0`，4 条可选 peer
`@deepseek-ai/dsh-client-*` 同串 —— 除 `0.2.x` 外也可装在 `0.3.0-rc.1` 宿主线上。

账本位于 `$DSH_HOME/union-taskboard/board.sqlite`（WAL）。多个宿主进程共用
`$DSH_HOME` 时均可读；写路径走短事务 + `busy_timeout=3000`。

## 五区硬门槛

只允许前进一格，且目标区准入条件全部成立；被拒时列出缺什么、零列变更；`force` 仅人可用。
唯一真源是 `src/zones.ts`。

| 迁移 | 准入条件 |
| --- | --- |
| *新建卡* → `requirements` | `objective` ≥ 8 字、`requirements` 与 `acceptance` 非空（不再有概念区） |
| `requirements → plan` | `planSlug`/`planRoot` 已设、`tasks.md` 可解析且 ≥ 1 个勾选项、`spec.md` 存在 |
| `plan → execution` | ≥ 1 条绑定，且该会话 anchor 有活动（`time.steps > 0` 或 `board.enabled`） |
| `execution → done`（计划卡） | 任务全勾，且有 `checklist.md` 时 `Must Pass` ≥ 90%（不足部分作为 `gate.warnings` 提醒）；人可写 `confirm` 备注豁免 |
| `any → parked` | 仅人可拖入，无前置条件 |
| `parked → execution` | 需有目标用于续跑；离开时不再重复整轮门禁 |
| `execution → done`（手工卡） | `actor = user` **且**带 `confirm` 备注；模型一律拒绝 |

## HTTP 面（0.1.0 起冻结命名）

| 路由 | 方法 | 用途 |
| --- | --- | --- |
| `/union-taskboard/state` | GET | `{ok, viewRev, cursor, tasks, counts, events, capability, plans}` |
| `/union-taskboard/events` | GET | `?since=<cursor>` 之后的审计事件 |
| `/union-taskboard/plans` | GET | 已知工作区里发现的计划目录 |
| `/union-taskboard/sessions` | GET | anchor 模式与已知会话（progress-union 缺席时为空） |
| `/union-taskboard/locale` | GET | `?lang=zh|en` 语言包 |
| `/union-taskboard/stream` | GET | SSE，首帧即快照；受 `sseMaxClients` 限制 |
| `/union-taskboard/scan` | POST | 把 `.agents/plans` 导入账本 |

GET 路由收到非 GET 返回 `405` 带 `allow`；参数非法 `400`；账本不可用 `503
{code: "SQLITE_UNAVAILABLE"}`。

## 配置

每个键都在设置卡里出现（逐叶子 `.volatile()`）：`dbPath`、`scanOnOpen`、
`scanIntervalMs`、`streamThrottleMs`、`proposalsEnabled`、`allowModelStageMove`、
`maxCards`、`sseMaxClients`。默认值与 `cordis.patch.yml` 一致；`dbPath`、
`streamThrottleMs`、`sseMaxClients` 需重启生效。

## 降级路径

| 缺失 | 行为 |
| --- | --- |
| `node:sqlite` | 插件仍可加载；路由 `503 SQLITE_UNAVAILABLE`、工具同错误码、UI 横幅 |
| `progressAnchor` 服务与 HTTP 路由 | 能力徽标 `ANCHOR_ABSENT`；计划进度照常显示 |
| SSE 断线 | 客户端退回 5s 轮询并标记离线 |
| `sessionProjections`（或它依赖的 `agents` 读法） | `capability.ask.mode = 'absent'`，不画等待徽标、不抛错，道行照常排序 |
| `uiWorkspace` 等打开通道全缺 | 双击改为复制 sessionId 并 toast 说明，不假装已打开 |

## 验证

```console
npm test           # typecheck → build → 三闸 → assert-pack → 186 个测试
npm run build      # tsc 宿主半场 + esbuild 客户端 → lib/
```

2026-12-14 实测：186 个测试全绿 0 失败；所有源文件都在 1000 行预算以内；10 个语言包 × 89 键；
打包产物 70 个文件，含 `lib/index.js`、`lib/client.js`、`lib/src/**`、10 个语言包与 `dsh.plugin.json`。

## 已知限制

- 会话子进度（percent/stale/ETA）尚未上卡：线形契约 0.3.0 冻结、徽标 0.4.0。
- 尚无写路由与 `create`/`update`/`link` 工具，卡目前只能由计划导入产生。
- 设置卡对 `dbPath`、`streamThrottleMs`、`sseMaxClients` 不热生效，需重启。

## 只读面：本插件不是 watcher

`GET /union-taskboard/state?cursor=&waitMs=` 与工具 `union_taskboard_watch` 同语义：有新事件前挂起（上限 25s），超时返回当前快照并带 `timedOut:true`；`GET /union-taskboard/proposals` 只读给出五条建议（`MISSING_DOD` / `PLAN_COMPLETE_STUCK` / `SESSION_STALE` / `SESSION_OFFLINE` / `READY_TO_ACCEPT`）。本插件不派发、不决策、不替人收尾——决策权始终在人。
