# Changelog

TypeScript migration lines, each released as a ladder of rc units plus one stable:

| Line | rc units | Tests at release |
| --- | --- | --- |
| 0.8.0 | rc.1–rc.4 | 173 → 177 |
| 0.9.0 | rc.1–rc.3 | 177 |
| 0.10.0 | rc.1–rc.5 | 177 |
| 0.11.0 | rc.1–rc.5 | 177 |
| 0.12.0 | rc.1–rc.5 | 177 |
| 0.13.0 | rc.1–rc.3 | 178 |
| 0.14.0 | rc.1–rc.5 | 186 |
| 0.15.0 | rc.1–rc.3 | 186 |

## 0.17.1 (2027-01-02)

- **`dsh.dataDirs` 协议 v3 声明（strict 零警告）**：按统一数据目录协议声明 `union-taskboard` 区域并补充凭据/日志类 `exclude`（见 package.json）；`dataDirsVersion` 升到 3。仅 manifest 元数据变更，无运行时行为改动。

## 0.17.0 (2027-01-02)

**新增 `dsh.dataDirs` 协议 v3 声明**：`package.json` 的 `dsh` 字段新增机器可读数据目录声明，供备份/迁移/同步工具自动发现任务板数据。

- 区域 `dsh-union-taskboard-data`：`root: "dshHome"`、`path: "union-taskboard"`（默认 `$DSH_HOME/union-taskboard`，`src/config.ts:42-48` `defaultDbPath` 的 `board.sqlite` 所在目录）、`role: "config"`、`consistency: "sqlite-wal"`（`src/db.ts:40` `PRAGMA journal_mode = WAL`）。
- 仅静态元数据：不新增运行时依赖，不改存储逻辑、工具契约或配置面。注：`dbPath` 是文件级设置（可指向 DSH_HOME 之外），目录级声明无法表达自定义位置，故只声明默认目录。
- 验证：`npx dsh-data-dirs@latest validate package.json --json` → `ok: true, protocolVersion: 3, areas: 1`，0 error / 0 warning；`node scripts/release.mjs 0.17.0 latest` 的 `npm test`（typecheck + build + 多项检查 + node --test）通过。

## 0.16.9 (2026-12-29)

**0.4.0-rc.1 认证闸声明面更新（`<0.5.0-0`），稳定版回到 `latest` 通道。**

- `engines.dsh`、`dsh.plugin.json` 与 4 个 `@deepseek-ai/dsh-*` peer 上界从 `<0.4.0-0` 抬到 `<0.5.0-0`；无业务代码改动。
- `publishConfig.tag` 从 `next` 改为 `latest`：稳定版 0.16.9 发 `latest`（release workflow 对稳定版本就发 latest）。

## 0.16.8 (2026-12-27)

### Parked stalled strip only lists tracked projects

- **Rows whose anchor has no objective no longer render as "No objective" in `parked.stalled`.** The parked stalled strip is for tracked projects; a non-running session with an empty or whitespace-only `objective` is todo-list residue and is now omitted from the lanes and from `/state.parked.stalled`. Previously these rows filled the strip with a bare "No objective" label.
- **Running work stays visible.** The filter applies only to non-running rows; a `running` session with no objective still enters `execution.sessions`, so live work is never hidden.
- **Regression coverage:** `test/live.test.mjs` pins empty/whitespace/missing objectives (including a bound card) being absent from the parked strip while tracked rows and running rows remain; the new test fails against 0.16.7. Existing lane fixtures now carry objectives so the routing assertions still exercise completion rather than the new filter.

Full gate: `npm test` — typecheck, build, size, locales, classes, test-imports, assert-pack and the Node suites all green (203 pass, 0 fail, 0 skip).

## 0.16.7 (2026-12-27)

### Completed plan cards no longer leave stalled rows behind

- **Unbound sessions cannot outlive their completed project.** When a session has no card binding but its anchor `planSlug` maps to a card in the `done` column, `executionLane` now treats it as completed and omits it from every live lane. Previously only a bound done card or a session at `done >= total` counted, so an old session whose last reported progress was below total kept showing in `parked.stalled` even though the plan's card was already done.
- **An active re-run of the same plan stays visible.** A slug with both a done card and a non-done card is treated as active (the new round), so its parked row is preserved; a bound row still follows its own card's stage first.
- **Regression coverage:** `test/live.test.mjs` pins the unbound completed-slug removal (including the `/state` stalled strip) and the same-slug active re-run retention; the new test fails against the previous `executionLane`.

Full gate: `npm test` — typecheck, build, size, locales, classes, test-imports, assert-pack and the Node suites all green (202 pass, 0 fail, 0 skip).

## 0.16.6 (2026-12-26)

### Completed sessions leave every live lane

- **`executionLane` no longer repeats completed work as a stalled or parked row.** A session is complete when its bound card is `done` or its progress reached `total`. Completion is checked before liveness routing, so done-card rows disappear from `execution.stalled`, and a progress-complete row bound to an open card no longer falls into `parked.stalled` with a finished badge. Completed cards remain visible in the done column; `state.execution.stalled` stays as an empty compatibility array while `state.parked.stalled` keeps unfinished non-running rows (offline included).
- **The client no longer renders a stalled strip in the execution column.** Only the parked column uses the shared stalled strip, and its hint now describes unfinished sessions. `test/live.test.mjs` covers done-card, progress-complete, still-running-done, offline-done, and unfinished stale/finished rows; `test/client-override.test.mjs` pins the execution column's refusal to render completed stalled rows. All ten locale files carry the corrected unfinished-only hint.

Full gate: `npm test` — typecheck, build, size, locales, classes, test-imports, assert-pack and the Node suites all green (201 pass, 0 fail, 0 skip).

## 0.16.5 (2026-12-26)

### Keep unfinished offline sessions in the parked stalled strip

- **`executionLane` drops `offline` rows only when their work is complete.** Offline
  unfinished sessions now stay in `parked.stalled` with their `offline` state intact, so a
  paused session no longer disappears from the board. Offline completed sessions (bound to a
  done card, or with a finished plan) are still dropped instead of accumulating as history.
- **Regression coverage and docs updated.** `test/live.test.mjs` asserts the offline
  unfinished row lands in both `lane.parked` and `state.parked.stalled`, while the newly
  bound offline-complete row is absent from all three lanes. The English and Chinese READMEs
  describe the split.

## 0.16.4 (2026-12-17)

### Write requests survive the host's raw stream surface

- **`POST /task` no longer crashes before reading its body.** `readJson()` used to lift
  `req.on` off the request into a local and call it bare. Node's `EventEmitter.on` reads
  `this._events`, so a host request that arrives without a pre-parsed `req.body` failed with
  `INTERNAL: Cannot read properties of undefined (reading '_events')` and every manual
  transfer was rejected before the gate ran. The reader now calls the method with the request
  as its receiver and reports `BODY_UNREADABLE` when the stream surface is genuinely absent.
- **Regression test uses a real EventEmitter-shaped request.** `test/routes.test.mjs` drives
  `POST /task` through a request whose `on` depends on `this`, with no pre-parsed body, and
  asserts a 200 + created card. Removing the receiver fix makes that test fail with the exact
  `_events` error.

Full gate: `npm test` — typecheck, build, size, locales, classes, test-imports, assert-pack
and the node suites green.

## 0.16.3 (2026-12-17)

### Human acceptance closes unfinished cards

- **The task and checklist gates no longer block `actor: "user"` on the way to `done`.**
  A human may close a plan, execution or parked card with unfinished `tasks.md` boxes or
  Must-Pass rows; the skipped progress is returned as `warnings[]` and the move carries
  `relaxed: true` instead of being rejected. The client's manual-done path accepts the same
  jump from `plan`/`parked` as from `execution`, so the drawer's accept button is enough.
- **The audit trail keeps the evidence.** `stage.moved` now records `relaxed` and the
  gate `warnings` alongside `from`/`to`, so a later reader can see which boxes were still
  open when a human closed the card. The move is not labelled `overridden` unless the
  explicit override endpoint was used; the ordinary human path is simply `OK + relaxed`.
- **Models keep the strict gates.** `actor: "model"` still rejects incomplete tasks or
  checklist rows, and cross-zone jumps remain blocked. Manual cards still need a confirm
  note; only the plan-backed task/checklist bars are waived for humans.

This supersedes the 0.16.2 sentence that a plain manual transfer still had to pass the
task/checklist gates; the gates now inform the human instead of blocking the human.

Verified by `test/zones.test.mjs` (manual plan/execution/parked paths, model rejection),
`test/writes.test.mjs` (relaxed + warnings in `stage.moved`), `test/client-override.test.mjs`
(plan/parked manual accept no longer returns `STAGE_SKIP`) and the full `npm test` gate.

## 0.16.2 (2026-12-17)

### Rejected manual transitions explain themselves

- **No more bare "被拒绝:".** The client now turns any rejected write without a `missing[]`
  into a readable `{field: code, why: server message}` entry. The `/task` route also fills
  `missing[]` from `error.missing`, then from `error.code` + `error.message`, so a 409
  `CONFLICT` ("revision 不匹配"), a 400/500 route failure or a network exception all name
  the actual reason instead of leaving the red toast blank.
- **Gate semantics are unchanged.** A plain manual transfer still has to pass the
  task/checklist gates; only a human using the drawer's two-step confirmation with a
  non-empty note may override unfinished completion gates. Tests keep the rejecting path and
  the explicit override path separate, so showing the reason cannot silently weaken the gate.

Verified by `test/client-materialize.test.mjs` (CONFLICT + network reasons reach the toast)
and `test/routes.test.mjs` (a 409 CONFLICT now carries a `CONFLICT` missing entry).

Full gate: `npm test` — typecheck, build, size, locales, classes, test-imports, assert-pack
and the node suites green.

## 0.16.1 (2026-12-17)

### Drawer actions stay inside the viewport

- **The accept/save row is pinned to the drawer's bottom edge.** The drawer root is now a
  `border-box` flex column bounded to the panel height; the form, timeline and note field live
  in a scrollable `.utb-drawer-scroll`, while `.utb-drawer-foot` holds the accept entry and the
  save button. Height:100% plus padding previously made the root 28px taller than its panel, so
  the action row (and the two-step override confirmation) hung below the viewport edge and was
  hard to click. The footer now owns the safe-area inset and the confirmation block, so both
  confirmation steps open in the same always-visible bar.
- **Regression contract:** structural assertions require the save/accept controls and both
  confirmation steps to be inside `.utb-drawer-foot` and outside the scroll body; the stylesheet
  test pins border-box sizing, a non-shrinking footer and a shrinking scroll body.

Verified in headless Chrome at the reported 556×1035 viewport (402px-wide host panel): before,
`.utb-drawer` was 1063px tall and the buttons ended at 1042px; after, drawer/footer end at
1035px and all action buttons end at 1025px. Before/after captures and the probe live in
`.agents/plans/union-taskboard-binding-override-parked/hotfix-drawer/`.

Full gate: `npm test` — typecheck, build, size, locales, classes, test-imports, assert-pack
and the node suites green.

## 0.16.0 (2026-12-17)

### Searchable session binding, two-step human override, and parked ownership

- **Session binding picks by name.** `src/session-title.ts#resolveSessionTitle` resolves a
  session's title from the live projection snapshot, then the cached projection, then
  `sessionTitle.get`; every source is optional and guarded, and a miss falls back to the id.
  `/sessions` now returns `title` alongside the existing fields, and the drawer's flat
  bind list is replaced by a bound block (title shown, hover the full id) plus a controlled
  search input filtering candidates by title or session id. Bind writes carry the resolved
  title, so the bound name survives the reload. This supersedes the flat "uuid + Bind"
  list.
- **Humans may override unfinished completion gates after two confirmations.** The drawer
  opens a confirmation summary (task and checklist counts), then a second warning step; an
  empty note keeps the final button disabled. The request carries an explicit `override`
  flag, and `checkGate` only honours it for `actor === 'user'` with a non-empty `confirm`;
  models are rejected with `FORCE_HUMAN_ONLY`. A normal completion is never recorded as an
  override; a real override returns `OVERRIDDEN` with the missing normal gates as warnings
  and writes `overridden: true, note` into `stage.moved`. Parked cards can be accepted too.
- **Unfinished non-running work belongs to the parked column.** `executionLane()` now also
  returns `parked`: non-running rows whose bound card is `done` (or unbound rows whose plan
  is fully ticked) stay in `execution.stalled`, while non-running rows with unfinished work
  go to `parked.stalled`. The client renders each column's stalled strip from its own list
  and suppresses the empty state while any lane is present. This supersedes the old
  "stale strip always under Execution" placement; running parked cards still relocate to
  Execution.

Full gate: `npm test` — typecheck, build, size, locales, classes, test-imports, assert-pack
and 199/199 node tests green.

## 0.15.0 (2026-12-14)

### The TypeScript migration closes: no JavaScript source left

The 0.15.0 line removes the migration scaffolding itself and documents the road.

- **`0.15.0-rc.1` — `allowJs`/\`checkJs\` retire.** `tsconfig.json` now compiles only
  `index.ts` + `src/**/*.ts`; the `allowJs`/\`checkJs\` escape hatches are gone. `git ls-files
  'src/*.js'` is empty, so a stray `.js` source can no longer hide from the compiler.
  `npm test` stays green (186/186).

## 0.14.0 (2026-12-14)

### The client half moves into modules and the entry becomes a build product

The 0.14.0 line splits the 998-line `client.js` into typed modules under `src/client/` and
switches the shipped client entry to the esbuild bundle `lib/client.js`.

- **`0.14.0-rc.5` — the assembly root and the strict switch.** `src/client/index.ts`
  assembles the whole board from the typed modules (locale table, board state,
  HTTP writes, `Board`/`Page`/`OverlayPage`/`FooterEntry`/`TaskboardIcon`, the
  slot wiring and the `__ModuleLoader__.load({factory(require)})` export) and
  `src/client/types.ts` declares the host React/slot/locale boundary plus the
  snapshot shapes. `tsconfig.client.json` now compiles with `strict: true`; the
  remaining `: any` holes are the host boundary (types.ts: 11, index.ts: 20,
  lanes.ts's `RenderNode` alias: 1), each explained by the structural-shim note in
  types.ts. Because `src/client/index.ts` exists, `scripts/bundle-client.mjs` now
  builds `lib/client.js` from it — the shipped panel is the assembled bundle, and
  `test/client-materialize.test.mjs` executes it in the vm sandbox (186/186).
- **0.14.0 — the legacy entry retires.** `client.js` is deleted from the repository and
  from the npm `files` list; the stylesheet parity baseline is frozen as
  `test/fixtures/legacy-client-css.txt` and the two source-level assertions read the new
  sources instead of the removed file.

- **`0.14.0-rc.4` — asks and the column scaffolding.** `src/client/asks.ts` owns the
  ask plane (`askStrip` for lanes, `askChip` for cards) and is now shared by the
  lane and card factories; `src/client/panel.ts` extracts `Column` (header, scroll
  body, rail geometry/drag, live+stalled lanes, cards, archived group) and
  `SortSelect` as a `createPanel({h, useState, useRef, useCallback, useEffect,
  Card, LiveLane, StalledLane})` factory. The surface-classes gate now scans
  `src/client --ext .ts` (54 classes defined) as well as the legacy entry, so the
  future source cannot drift from the stylesheet it ships.

- **`0.14.0-rc.3` — cards and the drawer.** `src/client/cards.ts` extracts `Card`,
  `metaChip`, `chipCard`, `planBar` and `archiveButton` as a `createCards({h})`
  factory; `src/client/drawer.ts` extracts the detail drawer (`Detail`) with
  `createDrawer({h, useState})`. Same fixture-render parity gate as rc.2 (red/green
  proven on a deliberate class-name drift).

- **`0.14.0-rc.2` — lookups and lanes.** `src/client/lookup.ts` extracts the pure helpers
  (\`planProgress\`, the sort table, `SORT_KEY`/`SORT_OPTIONS`, `railGeometry`,
  `railScrollFromPointer`, `paintThumb`, `shortId`, `splitStep`, `askText`) and
  `src/client/lanes.ts` extracts the lane surface (\`RunningStrip\`, `LaneRow`,
  `useLaneRows`, `LiveLane`, `StalledLane`, `probeService`, `openHostSession`,
  `copyText`) as a `createLanes({h, useState})` factory so the module reads the
  host's `createElement`/hooks instead of importing React. The legacy entry still
  ships unchanged; `test/client-modules.test.mjs` renders the same fixtures through
  `client.js#__test` and the new modules and compares element trees (red/green
  proven), and lookup outputs are compared value by value.

- **`0.14.0-rc.1` — client scaffold and bundle pipeline.** `src/client/core.ts` holds the
  shared constants and host-context accessors (`NS`, `API`, `STYLE_ID`, the seat ids,
  `fetchState`); `src/client/styles.ts` holds the stylesheet verbatim and `ensureStyle()`.
  New `scripts/bundle-client.mjs` builds `lib/client.js` with esbuild (IIFE, `react`
  external, `__ModuleLoader__` call preserved) and `build` now runs it after the host build;
  `dsh.plugin.json#client.main` and `exports["./client"]` point at `./lib/client.js`.
  A verbatim parity gate (`test/client-styles.test.mjs`) proves the extracted CSS equals the
  legacy string, and `test/client-materialize.test.mjs` executes the bundled product in its
  vm sandbox. `src/plugin-root.js` (a Phase-6 leftover with no ladder node) is typed here
  too. `npm test` is 178/178.

## 0.13.0 (2026-12-14)

### The tool surface and the assembly root move to TypeScript

The 0.13.0 line types the six model-facing tools and then the plugin root, without changing a
single public string.

- **`0.13.0-rc.1` — tools, first half.** `src/tools.ts` types the registration plumbing
  (`HostTools`, `LocalToolRegistry`, `ToolContext`, `ToolSink`, `ToolWhen`, `ToolDefinition`)
  and the first three tools (`list` / `get` / `create`) with explicit argument and result
  shapes. Tool names, descriptions, JSON parameter schemas, the `when` predicate and the
  fail-open registry narrowing are unchanged; `test/tools.test.mjs` stays green.

- **`0.13.0-rc.2` — tools, second half.** `update` / `link` / `watch` get their own argument
  shapes (`UpdateArgs`, `LinkArgs`, `WatchArgs`) and the shared `ToolWriteResult`;
  `grep -c ': any' src/tools.ts` is 0 and all six tools are fully typed. The JSON schemas,
  status branches and the 25 s watch ceiling are unchanged.

- **`0.13.0-rc.3` — the assembly root.** `index.ts` types `name` / `inject` / `Config` /
  `apply` and the host slice it reads (`HostContext`, `CapabilityState`, `ScanRecord`,
  `ArchiveRecord`, `Internals`, `services` as `RouteServices & ToolServices`). The assembly
  order, the degraded-mode branches, the SSE snapshot, the anchor re-probe and the lifecycle
  disposer are unchanged; the repository root no longer holds `index.js` (npm `files` drops
  the stale entry).

## 0.12.0 (2026-12-14)

### The realtime and route faces move to TypeScript

The 0.12.0 line types the SSE hub, the execution watch, the anchor client, the live view and the
HTTP routes without changing behaviour.

- **`0.12.0-rc.1` — stream.** `src/stream.ts` types the SSE hub: `SseResponseLike`,
  `SseRequestLike`, `StreamHubOptions`, `StreamClientHandle` and `StreamHub`. The per-hub
  throttle, the client cap, the heartbeat, the close cleanup and the snapshot frame text are
  unchanged: a differential against the pre-migration module reports equal frames, cap and
  client counts.

- **`0.12.0-rc.2` — watch.** `src/watch.ts` types the in-board execution watch:
  `WatchTask`/`WatchTaskBinding` (card slice), `WatchAnchor`/`WatchAnchorSummary` (anchor
  slice), `WatchTarget`, `WatchRow` and `ExecutionWatch`. The inclusion rule
  (execution + binding), the subscription swap, the five projected fields and the
  state classifier are unchanged: a differential against the pre-migration module reports
  equal targets, rows, size, mode and post-dispose state.

- **`0.12.0-rc.3` — anchor-client.** `src/anchor-client.ts` types the read-only anchor
  client: `AnchorFetch`, `ProgressAnchorService`, `AnchorClientOptions`, `AnchorEntry`,
  `AnchorClient` and `createAnchorClientFor`. The service-over-HTTP-over-absent resolution
  order, the snapshot subscribe semantics and every null path are unchanged: a differential
  over absent/service/service-with-map-list/failing-service/throwing-ctx/http-ok/http-error/
  http-throw/explicit-mode reports equal mode, get, list and subscribe results.

- **`0.12.0-rc.4` — live.** `src/live.ts` types the board projection and the poller:
  `LiveCard` / `CardView` / `LaneRow` / `CensusRow`, `AggregateResult` / `SessionProgress`,
  `AskView` / `AskSummary`, `LiveSnapshot` / `LiveStatePayload`, `LiveView`, plus
  `PollerAnchorClient` / `ProgressPoller` / `PollerReport`. A differential over a seeded
  temp ledger (one execution card with a bound session, one parked plan card, one plan card,
  anchors/census/asks set) reports equal snapshot, state, lane, buckets, ask summary, session
  summary and poller reports (absent/service/http/degraded).

- **`0.12.0-rc.5` — routes.** `src/routes.ts` types the HTTP surface: `RouteRequest` /
  `RouteResponse` (the node slice actually used), `RouteHandler`, `RouteWebServer`,
  `RouteServices` (every lazy getter optional), and the `IntParam` / `Failure` shapes.
  The 11-path route set, the status codes (503/400/405/404/409/200), the `readJson` guards
  and the `guard()` async wrapper are unchanged: `test/routes.test.mjs` stays green and the
  registered path set equals the frozen baseline list exactly.

## 0.11.0 (2026-12-14)

### Plans, archives and the read faces move to TypeScript

The 0.11.0 line types the plan/archive layer and the read surfaces without changing behaviour.

- **`0.11.0-rc.1` — plan-parse.** `src/plan-parse.ts` names `ParsedTasks`, `PlanPhase`,
  `PlanNextItem`, `ParsedChecklist` and `ChecklistBucket`. The regexes, BOM/CRLF handling,
  phase bucketing and the `Must Pass`/`Should Pass` section filter are unchanged: a 48-case
  differential (empty file, CRLF, BOM, `[x]`/`[X]`/`[ ]`, Chinese titles, no phase,
  null/undefined input) against the pre-migration module reports 0 mismatches.

- **`0.11.0-rc.2` — plan-scan.** `src/plan-scan.ts` types the plan discovery/import face:
  `PlanIo` (injectable fs slice), `PlanDescriptor`, `RefreshResult`, `ImportSummary`. The
  mtime short-circuit, checklist read, `plan_root` uniqueness and the ENOENT branches are
  unchanged; a differential over two temporary workspaces (plan with spec+checklist, plan
  without, non-plan directory) reports 0 mismatches on scan, import, idempotent re-import and
  cache refresh.

- **`0.11.0-rc.3` — archive.** `src/archive.ts` types the archive/restore face:
  `ArchiveTask`, `ArchiveIo` (injectable fs slice), `ArchiveResult`, `ArchiveSweepSummary`.
  The window/day math, the flag-only path for manual cards, the rollback on a DB error and the
  `TARGET_EXISTS` skip are unchanged. Smoke on the real route: `POST /union-taskboard/archive`
  archives one aged card (dir moved to `.archive/alpha`, ledger `archived_at` set), then
  `{op:'restore'}` moves it back and clears the flag.

- **`0.11.0-rc.4` — asks.** `src/asks.ts` types the pending-question read face:
  `AskRow`, `AskRecord`, `AskKind`, `AskCacheEntry`, `ReadAsksResult`. The TTL cache, the
  open-over-continued pick, the settled drop and the never-throw degradation
  (`mode:'absent'|'error'`) are unchanged.

- **`0.11.0-rc.5` — census.** `src/census.ts` types the whole-plane session census:
  `CensusRow`, `CensusItem`, `CensusAnchor`, `CensusAnchorClient`, `SessionCensus`. The
  five-state classifier, the doing-over-todo step pick, the plan-objective fallback and the
  subscription/interval fallback are unchanged.

## 0.10.0 (2026-12-14)

### The ledger and write faces move to TypeScript

The 0.10.0 line types the five-zone gate table and the ledger/write layer without changing behaviour.

- **`0.10.0-rc.1` — zones.** `src/zones.ts` names the gate result shape (`GateResult`, `MissingItem`),
  the card projection every gate reads (`GateTask`), the plan-cache slice (`PlanCacheLike`),
  the binding/anchor context (`GateContext`) and the relaxed-done options. The five-zone
  transition table, the parked side branch, the 85%/90% thresholds and every rejection message
  are byte-for-byte unchanged: a 565-case differential against the pre-migration module reports
  0 mismatches. `test/apply.test.mjs` now clears the host anchor env (`DSH_WEB_URL` and
  friends) at module load, so a test run inside a live host session cannot probe the real
  anchor over HTTP and time out its `/state` read.

- **`0.10.0-rc.2` — ledger events and cursor.** `src/ledger.ts` types the event face:
  `EventInput` / `EventRow`, `ReadEventsInput`, the `withTransaction<T>` generic and the
  `RunInfo` slice of `node:sqlite`'s `run()`. `appendEvent` / `readEvents` / `maxCursor`
  keep their runtime behaviour — the cursor is AUTOINCREMENT and never reused, which the
  `maxCursor` comment now records as an invariant. A migration run against a copy of the live
  `board.sqlite` (schema V3, 10 cards, cursor 723) reads back unchanged.

- **`0.10.0-rc.3` — ledger projections.** `src/ledger.ts` names the row shapes it reads
  (`TaskRow`, `BindingRow`, `PlanCacheRow`) and the views it returns (`TaskView`,
  `BindingView`, `PlanCacheView`). No value semantics changed: `null` stays `null`
  (never `undefined`), the snake_case→camelCase mapping and numeric coercion are the same,
  and a 19-case differential against the pre-migration `.js` reports 0 mismatches.

- **`0.10.0-rc.4` — writes.** `src/writes.ts` types the write orchestration: `WriteInput`,
  `WriteResult`, `WriteError`, `ResumeResult`, and the gate context it builds from a
  `TaskRow`. A rejected transition still returns `{ok:false, error}` and never throws; the
  resume path still reports `sent:false` with the prompt text (there is no host channel).

- **`0.10.0-rc.5` — proposals, and a null/undefined pass.** `src/proposals.ts` types the
  advice engine (`Proposal`, `ProposalCode`, `ProposalSeverity`, `ProposalTask`) without
  changing one rule. The whole 0.10.0 line was re-read for null/undefined semantics: every
  `null` that a caller may observe (plan cache, done_at, archived_at, resume sessionId)
  stays `null`; no `?? → ||` or `== null → !x` rewrite slipped in.

## 0.9.0 (2026-12-14)

### The infrastructure layer moves to TypeScript

The 0.9.0 line types the host-side infrastructure without changing behaviour.

- **`0.9.0-rc.1` — schema and config.** `src/schema.js` and `src/config.js` become
  real `.ts`: `Stage` / `Source` literal unions, a `NormalizedConfig` interface
  and typed readers. Table DDL, NULL/empty semantics, clamp bounds and the
  `DEFAULT_CONFIG` key order are byte-for-byte unchanged.
- **`0.9.0-rc.2` — db and sessions.** `src/db.ts` declares the structural slice of
  `node:sqlite` it uses (`DatabaseSync` and friends) and `src/sessions.ts` types
  the session projection; `dbPath` / `:memory:` semantics are unchanged.
- **`0.9.0-rc.3` — waiter, watch-states and capability.** `src/waiter.ts` types the
  change-notification bus (`WaiterBus`, `WaitResult`), `src/watch-states.ts` names
  `SessionState` and the anchor slice it reads, and `src/capability.ts` types the
  `node:sqlite` and `progressAnchor` probes as discriminated results.
  `waiter` and `watch-states` have no standalone suite of their own; they are
  covered indirectly——`test/routes.test.mjs` drives `createWaiterBus` through the
  change-notification route, `test/watch.test.mjs` and `test/live.test.mjs` drive
  `classifySession` through the execution watch and the live lane, and
  `test/capability.test.mjs` covers the capability probes directly.

## 0.8.0 (2026-12-14)

### The sources build into `lib/`, and a pack gate proves the entries ship

First stable release of the 0.8.0 line: the build-form switch, zero type
changes, zero behaviour changes. Four rc units, each releasable on its own.

- **`0.8.0-rc.1` — build scaffold.** `tsconfig.json` (host half: NodeNext,
  `rootDir .`, `outDir lib`, `allowJs` during the migration) and
  `tsconfig.client.json` (client half, `noEmit`); `build:host` / `build` /
  `typecheck` / `prepack` / `pack:check` scripts; `check-file-size` skips
  `lib/`; new `scripts/assert-pack.mjs` packs for real and asserts `main`,
  every string `exports` target, `dsh.plugin.json#main` and `#client.main`
  are inside the tarball. Proven red on a broken `main` and on a declared
  entry that exists on disk but is not packed.
- **`0.8.0-rc.2` — the host entry moves.** `main`, `exports["."]` and
  `dsh.plugin.json#main` point at `./lib/index.js`; `files` gains `lib/`.
  The client entry deliberately stays on `./client.js` until `0.14.0`:
  `lib/client.js` does not exist before the esbuild phase, so moving it now
  would either fail the pack gate or ship a dangling target.
- **`0.8.0-rc.3` — tests read the products.** 42 specifiers across 20 test
  files move `../src/x.js` → `../lib/src/x.js` and `../index.js` →
  `../lib/index.js`; a `pretest` build keeps a fresh checkout green.
- **`0.8.0-rc.4` — one command, whole gate.** `npm test` now runs
  typecheck → build → file-size → locales → surface-classes → assert-pack →
  `node --test`, in release order.
- **Fix: the package root no longer depends on where the entry sits.**
  `PLUGIN_ROOT` was `dirname(import.meta.url)`, which from `lib/index.js`
  resolved the locale directory to `<pkg>/lib/locale` and silently lost all
  ten language packs. `src/plugin-root.js` now walks one level up when the
  directory is not a package root; four new tests pin both layouts and go red
  when the fallback is removed. Caught by installing the tarball, not by the
  suite — tests read `../lib/` and never see the packaged layout.

Verification: **177 tests pass / 0 fail**, longest source file 999 lines
(`client.js`, limit 1000), 10 locales × 89 keys, tarball installed into a
host-farm cell where the host logs `[union-taskboard] 账本就绪` and both
`/union-taskboard/state` and `/union-taskboard/locale?lang=zh` serve live
data. `client.js` is byte-identical to 0.7.1, so the panel is unchanged.

## 0.7.1 (2026-12-14)

### The execution lane reads like the plan, and shouts when a session waits

First stable release of the 0.7.1 line (rc.0 was published under `next` and
verified on a real host: `/state` carries `asks`, every lane row carries
`planTitle` / `planSlug` / `ask`, and the shipped `client.js` holds the
`planTitle` / `utb-ask` / `openSession` markers).

- **The lane names the plan in its own language.** A row shows the title of the
  card the session is bound to; with no binding it falls back to a
  slug → card-title index, and only then to the raw slug. The slug moves into
  the tooltip.
- **Double click opens the session.** It reuses the `uiWorkspace.openSession`
  chain proven on this host; when `sessions.retain` exists it refuses the
  `sessions.open` fallback (which no longer writes the main view) and, with
  no door at all, copies the id and toasts — never a silent click.
- **Waiting-on-you alert.** The lane reads the host's `userQuestions`
  projection — the same source as the sidebar badge — and grades it: open
  questions pulse, sort to the top of the lane, and badge the bound card.
- **Host probe reads the parameter list.** `hostSupportsWhen` no longer trusts
  `register.length`: the 0.2.2 line declares `register(definition, options = {})`,
  whose arity stays 1, so the probe now inspects the declared parameters and
  checks `include` first (0.2.3-alpha.3 added it and dropped
  `ToolRegistrationOptions`). Ships in the same tarball as the lane work.
- Read-only throughout: no ledger write, no schema change, no card semantics
  touched. 172 tests green, `client.js` 999 lines (limit 1000), locales 10 × 89 keys.

## 0.7.1-rc.0 (2026-12-14)

Two readability upgrades for the execution lane. Both only read planes the host
already exposes; neither touches the ledger, the schema or the card semantics.

### Added

- **The lane names the plan in its own language.** A session row shows the title
  of the card it is bound to (the same Chinese title the plan zone renders). With
  no binding it falls back to a slug → card-title index, and only then to the raw
  slug. The slug is demoted to the second half of the tooltip. `laneRow.planTitle`
  is additive: the card zone is untouched, and the row contract stays identical on
  the running and the stalled list.
- **Double click opens the session.** The lane row uses the chain already proven on
  this host (`uiWorkspace.openSession`). When the host exposes `sessions.retain`
  the plugin refuses to fall back to `sessions.open`, because that no longer writes
  the main view — clicking would look like a no-op. With every door missing it
  copies the session id and toasts, so the click is never silent.
- **Waiting-on-you alert, from the sidebar's own source.** The plugin reads the
  `userQuestions` session projection and grades it: `state === 'open'` pulses,
  `'continued'` (timed out but still answerable) stays quiet, `settled` is ignored.
  Waiting rows move to the top of the lane (open group, then continued, then the
  existing stale/percent order), and the row, the card, the lane head and the panel
  head all show how many sessions are waiting.
- `src/asks.js`: candidates are exactly the sessions the board already renders
  (a few dozen, never the full session list), each session's reading is cached for
  1.5 s, a single broken session only drops its own row, and `capability.ask`
  reports `service` / `absent` / `error` plus the real `source` instead of writing
  "not tried" as "absent".

### Tests

- 171/171 green (new `test/asks.test.mjs` with 4 cases, plus 15 in
  live/client/routes/apply), `client.js` 999 lines against the 1000-line gate,
  10 locales × 89 keys.
- Every new behaviour has an assertion that fails when reverted: the lane-title
  fallback order, the `retain` no-fallback rule, open-vs-continued pulsing, the
  top-of-lane ordering, and the honest `absent` degradation.

## Unreleased — 0.3 线运行期门控改造（收窄失效修复）

**The bug.** From 0.2.3-alpha.3 the host registration surface is
`register(tool)` (one argument) plus `include(registry)`, and per-agent
narrowing moved to `AgentToolRegistry.set(agent, names)`. Every one of the six
registrations here passed `{ when }` as a second argument. On the rc.1 surface
that argument is **silently dropped** — no error, no warning — so the tools
registered for every agent and the subagent restriction (`list`/`get` only)
stopped existing. A read-only policy that reports success while doing nothing is
worse than one that fails.

**The fix.**

- `hostSupportsWhen()` / `hostScopedRegistries()`: two pure probes at the top of
  `src/tools.js`. They are mutually exclusive by tag (`when` line: two-argument
  `register` or a `resolve`; registry line: `include` present).
- `createToolSink()`: one dispatcher for the six call sites — `when` keeps the
  per-step predicate, `registry` registers into a local `AgentToolRegistry`
  twin, includes it once, and narrows per agent on `agent/created`, `legacy`
  (neither surface) keeps the pre-0.2.2 status quo of a plain single-argument
  registration.
- The narrowing reuses the existing facts — `subagentAllows()` via
  `visibleNames()` — rather than restating the policy in a second place.
- `set()` throwing marks that agent fully visible and warns once (fail open):
  the exception must never escape into the host's assembly.
- `agent/created` is subscribed with the listener-slot-is-a-function probe order
  this repo already uses; on 0.2.x an object in that slot is wrapped in a Proxy
  without throwing and only explodes later, inside `Reflect.apply`.

**Verification.**

- `node --test test/tools.test.mjs` → 8/8 pass. The three existing
  `registrationOptions.when` assertions are untouched.
- Force `canRegistry` to `false` → the three new registry-line tests go red
  (the tools fall back to legacy full visibility, which is the bug); restore →
  green.
- `npm test` → exit 0: file-size, locales and surface-class gates plus
  159/159 tests.

## 0.7.0 (2026-12-14)

### The board learns five zones, archiving, and a live execution lane

First stable release of the 0.7.0 line (rc.0 → rc.10, all published under the
`next` tag). Everything below is on the same ledger; the schema moved 1 → 2 → 3
in place and a real 216-card database was migrated and read back at each step.

- **Five zones, one fewer than before.** Cards are created straight in
  `requirements`; the old `concept` holding pen is gone. `parked` is a *side
  branch*, not a step: a human shelves a card from anywhere with no
  preconditions, and the only way out is back to `execution` with an
  `objective` to resume. The gate table lives in `src/zones.js` as pure
  functions.
- **Done gate: 90% checklist, or a human note.** All tasks must be ticked; when
  `checklist.md` exists the bar is `DONE_CHECKLIST_THRESHOLD = 0.9`, and the
  shortfall returns as `gate.warnings` instead of a wall. Below 90% a human
  `confirm` note is the only override and lands in the event as `overridden`.
  A human dragging a plan card straight from `plan` to `done` still needs the
  plan at ≥ 85%.
- **Done-zone archiving.** Past `archiveAfterDays` (default 30) a card's plan
  directory moves to `<workspace>/.archive/<slug>` and the card folds into the
  column's archive group; `POST /archive` sweeps (`op: run`) and restores one
  card (`op: restore`), and the ledger records `archive` / `restore` events.
- **Two progress readings and a running census.** Cards show `tasks.md` and
  `checklist.md` percentages side by side, because the done gate reads both.
  The execution lane is fed by a census that subscribes to every anchor, so a
  running session shows up even when no card is bound to it; a `parked` card
  whose session is running is drawn in `execution` and returns to `parked`
  once the session stops.
- **The lane is readable.** Each row carries the plan name (`planSlug`), the
  current step, and a copy button for the full session id; `stalled` rows fold
  into their own strip instead of competing with what is running, and `offline`
  rows are dropped rather than shown as executing.
- **Anchor re-probing.** A progress-union that loads after the board is no longer
  reported as absent: the capability is re-probed on read, and the new anchor
  client is pushed into the census at the same time.
- **Board ergonomics.** Global sort selector (sequence / updated / title ×
  asc / desc, persisted) and a per-column scroll rail that only appears on
  overflow.
- Tests: 153 assertions across 12 suites (`check:size` keeps `client.js` under
  1000 lines, `check:locales` covers 10 locales × the same key set).

## 0.7.0-rc.10 (2026-12-14)

### The checklist bar drops to 90%

The done gate asked for 95% of `checklist.md` before it stopped blocking, which
still stranded cards whose last row or two is documentation. The bar is 90% now.

- **`DONE_CHECKLIST_THRESHOLD` is `0.9`** (was `0.95`). A plan card whose Must
  Pass rows are at or above 90% closes with no human note; the leftover rows come
  back as `gate.warnings`, so they stay visible without being a wall.
- **Below 90% nothing changed.** The checklist is still a hard stop unless a
  human writes a `confirm` note, and that override still lands in the event as
  `overridden` + `note`.
- **The refusal text derives its own number.** It read `需 ≥95%` from a literal;
  it is now built from the constant, so the message cannot drift from the gate.
- Assertions: `test/zones.test.mjs` pins the constant at `0.9`, proves 18/20
  (exactly 90%) closes without an override and 17/20 (85%) is still rejected;
  `test/writes.test.mjs` closes a 9/10 checklist card at the write layer and
  keeps the sub-threshold human-override path.

## 0.7.0-rc.9 (2026-12-14)

### The execution lane says which plan and who died, and stops hiding a bound session

Three fields the lane could not answer: *which plan is this session on*, *can I
tell this session apart from the next one*, and *is anything in here actually
still running*.

- **`planSlug` travels the whole way.** `censusRow()` copies it off the anchor
  (progress-union 0.17.1 added it to the anchor top level), `setCensus()` and the
  anchor-fallback branch of `sessionRows()` normalise it to a string, and every
  lane row carries it. Empty string means *not bound* — never `null`, never
  `undefined` — so the client can render a placeholder instead of guessing.
- **The lane is split into `{sessions, stalled}`.** `stale` rows moved to
  `stalled`; `offline` is dropped from both. Mixing them made the column claim a
  dead session was executing. Both lists carry the *identical* row shape, and
  ordering inside each is unchanged (staleness, percent, session id). `finished`
  sessions stay in `sessions`: they are finished, not gone — a *bound* finished
  session is still real information about that card.
- **`stageBuckets()` still only reads running rows**, so the parked-relocation
  rule is untouched: only a `running` bound session can pull a parked card into
  the execution zone.
- **The client renders the difference.** Each lane row leads with the short id in
  an always-visible copy button (copies the **full** `sessionId`; shows "copied"
  for one render and never claims success on failure), carries a plan-name chip
  (`planSlug`, or the muted `exec.noPlan` placeholder), and the stalled sessions
  fold into a `StalledLane` strip under the live list — collapsed by default,
  absent at 0, and built from the same `LaneRow` as the main list so the two can
  never drift.
- **A class-name gate now runs in `npm test`.** `.utb-copy`, `.utb-lane-detail`,
  `.utb-root` and eight `.utb-detail-*` classes were used in JSX and defined
  nowhere; CSS is not typed, so nothing caught it. `scripts/check-surface-classes.mjs`
  (copied from the sibling plugin, and taught to skip comment lines) is part of
  the suite now, and all 64 classes resolve.
- Assertions: `test/live.test.mjs` pins the split, the shared row shape, the
  `planSlug` normalisation and `/state.execution.stalled`; `test/client-materialize.test.mjs`
  pins the copy button, both chip forms and the stalled strip's empty/collapsed
  states. 156 tests pass.

## 0.7.0-rc.8 (2026-12-13)

### The done gate takes a human note, and stops at 95% on the checklist
The checklist gate used to demand every Must Pass row. That was honest but
rigid: a card whose plan is fully ticked and whose last two checklist rows are
documentation could not be closed at all, and the only way out was editing
`checklist.md` by hand.

- **≥95% is now enough.** A plan card at or above `DONE_CHECKLIST_THRESHOLD`
  (0.95) closes normally; the leftover rows come back as `gate.warnings` and the
  UI paints them as a green reminder, not a refusal. At 100% nothing changes.
- **Below 95%, a human note is the way through.** With `actor=user` and a
  non-empty `confirm`, the close is allowed and recorded: `stage.moved` carries
  `overridden: true` plus the note, so an audit can tell a full checklist from a
  deliberate override. A model still gets `GATE_REJECTED`; the override is
  human-only, exactly like `force`.
- **The detail drawer asks for that note.** Cards in `plan`/`execution` get a
  `confirm` textarea and an 人工验收 button that moves the card to `done` with
  the note attached. The toast turns green when the move only carried warnings.
- Assertions: `test/zones.test.mjs` pins the 95% boundary, the human-only
  override and the constant; `test/writes.test.mjs` asserts the ledger event
  carries `overridden` + `note` (and that a plain ≥95% close does not);
  `test/client-materialize.test.mjs` asserts the note field and button exist for
  open cards and disappear once the card is done.

## 0.7.0-rc.7 (2026-12-13)

### Five zones: requirements / plan / execution / parked / done
`concept` is retired. A card is born in `requirements`, and a human can shelve
work in a new `parked` column that takes the 1/5 the concept column freed up.

The zone order is display order; the **forward flow is still four zones**
(`requirements → plan → execution → done`), because `parked` is a side branch.
Leaving it on the flow would have made `execution → done` a skip, so finishing a
card would have required parking it first.

- **Migration V3** rebuilds `big_task`: SQLite cannot drop a CHECK constraint.
  The rebuild turns foreign keys off for one transaction, because `binding` and
  `plan_cache` cascade on `ON DELETE` — without that the `DROP` silently deletes
  every binding. A regression test seeds a binding and a plan cache, rewinds the
  DB to V2 and asserts both survive; reverting the `PRAGMA` fails it.
- **Gates moved with the birth zone.** The "did a human write something worth
  planning" bar now guards `requirements → plan`; `parked` is human-only to enter
  and only requires an objective to leave for execution.

### Parked cards follow their session
A parked card whose bound session is *running* is re-bucketed into execution and
hidden from the parking column — the relocation happens on the host, so a card
can never appear in two columns at once. A stale session puts the card back.

Dragging a parked card into execution is a **resume**: the server writes a
`task.resume` event and returns `{sessionId, prompt}`. There is no host channel
for pushing a prompt into a live session yet, so `sent` is always `false` with
`reason: 'NO_HOST_CHANNEL'` and the UI offers the text to paste. The plugin will
not claim it delivered something it did not.

### Running sessions mean unfinished work
The header strip listed eight sessions, six of them anchors with no plan at all
(`done=0 total=0`), burying the two that were actually moving. A session now
counts as running only when its plan is unfinished or a card is bound to it;
`listSessionsNow` passes `done`/`total` through so the rule can see them.

### Execution lane: expandable, copyable, clickable
- A row expands to the task-group snapshot (doing / blocked / the first few
  in-flight items) using data the anchor already carries — no extra round trip.
- Clicking the short uuid copies the **full** session id (clipboard API with an
  `execCommand` fallback) and confirms with "已复制".
- Double-click opens the session page.

### Release note
This is an rc, not the release: `0.7.0` follows once the five zones have been
verified on a real host.

## 0.7.0-rc.6 (2026-12-13)

The execution-zone live lane was readable but not *trustworthy*: every row led
with `任务 41/47 · 预计 0m 未绑定`, and the "current step" was a task that was
explicitly blocked. Two causes, both fixed:

- **The step was the wrong task.** `censusRow` took `inFlight[0]`, and the
  anchor orders `inFlight` with blocked first, so a blocked task
  (`task_24: 版本串 rc.0 → 0.7.0`) was advertised as what the session was doing
  while the real in-flight task never appeared. `pickStep` now ranks
  `doing > todo > blocked` and keeps the original order inside a rank, so the
  reading cannot flicker between two ticks.
- **The row led with noise.** Zero readings are dropped instead of printed, so
  no more `0/0` and `预计 0m`; the objective gets its own bold line; the plan /
  todo counts are labelled (`计划 41/50 · 待办 41/50`); a bound row names the
  card it is bound to; and a step's own task code becomes a chip next to the
  sentence instead of being buried in one grey paragraph.

Asserted by `pickStep` unit tests (doing wins, blocked only as a last resort,
stable within a rank) and by a `censusRow` test whose anchor puts a blocked task
first — reverting either fix fails the suite.

## 0.7.0-rc.5 (2026-12-13)

The execution zone stopped being a parking lot for cards: it now shows *who is
running* and at what progress, refreshed at the progress plane's own cadence
instead of on a 10 s poll.

- `/state.execution.sessions` — an execution-zone live lane: every session that
  carries a plan (an anchor with a task total) appears whether or not a card is
  bound to it, plus every bound session; offline sessions drop out, ordering is
  stale then percent then id. Each row carries percent, tasks done/total, todo
  done/total, ETA, state, the current in-flight step and the bound card id.
- The session census now **subscribes** to the anchor plane when it is an
  in-process service: one anchor tick re-reads the census immediately, so the
  lane follows `progress_update` in real time. The 10 s interval stays as the
  fallback for the HTTP mode.
- The execution column renders the lane above its cards, with running / stale /
  finished tinting and bound / unbound badges; five new locale keys added to
  all ten dictionaries so `check:locales` stays green.

`npm test`: 138 tests, 0 failures.

Published to npm as `next`: `dist-tags` = `{latest: 0.6.1, next: 0.7.0-rc.5}`.
Installed into `~/.dsh/profiles/desktop` (52 deps, 0 missing; per-file sha256 matches the sources).
Live-verified on the 0.3.0-rc.1 farm host: an unbound plan session appeared in the
execution lane at 50% and followed the plane to 75% on the next tick; binding it
made the row carry the card id.

# Changelog

## 0.7.0-rc.4 (2026-12-13)

Published to npm as `next`: `dist-tags` = `{latest: 0.6.1, next: 0.7.0-rc.4}`.

### Fixed

- The SSE snapshot did not carry `sessions`, while the client replaces its whole
  state from every frame. So the first stream frame erased the running-session
  strip that the initial `/state` read had just populated — the header went blank
  again one tick later. The snapshot now includes `sessions`, and an assertion
  reads the first frame and demands the anchor rows are in it.

## 0.7.0-rc.3 (2026-12-13)

### Fixed

- The session census kept its own anchor-client reference, so the re-probe that
  follows a late-loaded progress-union updated the poller and the execution watch
  but left the census attached to the old (absent) client. The header strip
  therefore stayed empty forever on hosts where progress-union loads after the
  board. The re-probe now swaps the census client and refreshes it immediately;
  an assertion covers the late-load path.

## 0.7.0-rc.2 (2026-12-13)

Same host range as `rc.1`. Two fixes on top of it:

### Added

- **Running-session census.** Card sub-progress only ever polled the sessions
  bound to execution-zone cards, and stopped entirely when that set was empty —
  so a session that was *running* but bound to no card was invisible on the
  board. A 10 s census (`censusIntervalMs`, default 10000) reads the whole anchor
  plane independently and feeds a header strip: every running, unbound session
  shows its own percentage. A `setAnchorClient` swap makes a late-loaded
  progress-union visible without a restart.

### Fixed

- `sessionSummary` merges the census with the bound-session anchors, so a bound
  session is never missing while the census has not ticked yet.

## 0.7.0-rc.1 (2026-12-13)

Second candidate on the same host range. `0.7.0-rc.0` covered sorting, rails and
anchor re-probing; this one adds done-zone archiving plus an explicit checklist
reading. `latest` stays on `0.6.1` — the formal gate (host `0.3.0` re-check,
re-pack) is still pending.

### Added

- **Done-zone archiving.** A card in `done` older than `archiveAfterDays`
  (default 30, `0` disables) has its plan directory moved to
  `<workspace>/.archive/<slug>` and is recorded in the ledger
  (`archived_at` / `archived_path`, event `task.archived`). The board keeps the
  card out of the live done list and folds it into a per-column archive group
  that expands on demand; each card also carries an archive/unarchive button.
  Manual cards without a plan directory archive flag-only, so they stop crowding
  the list too. `POST /archive` exposes the same two operations over HTTP
  (`op: run` sweeps, `op: restore` moves one card back under `.agents/plans/`).
- **Checklist percentage per card.** The bar still tracks `tasks.md`, but every
  card now shows the `checklist.md` Must/Should Pass percentage beside it,
  flagged when incomplete. A card at 100% tasks with an unfinished checklist used
  to look finished while the done gate would refuse it; both numbers are now
  visible so the plan zone reads honestly.
- Schema V2: `big_task.archived_at` and `big_task.archived_path`, with a
  forward-only migration from V1. Existing ledgers migrate on open and keep their
  data.

### Fixed

- Migration no longer re-runs the V1 DDL on every open; V1 is applied only for a
  fresh database and V2 only below V2.


## 0.7.0-rc.0 (2026-12-13)

Release candidate for `0.7.0`. Host range is now `>=0.2.0-0 <0.4.0-0` in
`engines.dsh` and in all four optional `@deepseek-ai/dsh-client-*` peers, so the
same package installs on the `0.3.0-rc.1` line as well as on `0.2.x`. Floor is
unchanged.

### Added

- **Global sort selector** in the board header: default (sequence), updated time
  and title, ascending or descending, applied to all five columns. The choice is
  persisted in `localStorage` under `dsh-union-taskboard:sort:v1`; title ordering
  uses a Chinese collation and equal keys fall back to sequence.
- **Per-column scroll rail**: a thin draggable thumb that mirrors `scrollTop`,
  supports click-to-jump, and hides itself when the column does not overflow.
  Thumb geometry and pointer→`scrollTop` mapping are pure functions.
- **Plan-zone → done cross-zone drag (R4)**: a *human* may drag a plan card
  straight into `done` once its plan is at least 85% ticked. The `checklist.md`
  Must Pass gate still requires 100%, the model still gets `STAGE_SKIP`, and
  `execution → done` keeps its 100% rule.

### Fixed

- The board no longer reports "progress-union not detected" when that service
  loads after this plugin. The anchor capability is re-probed on read (`/state`)
  while it is `absent`, with in-flight de-duplication; a hit updates the
  capability, rebuilds the anchor client, re-injects it into the poller and the
  execution watch, and repaints. The HTTP fallback base URL also falls back to
  `webServer.getOrigin()` when no environment variable is set.

### Validation

- `npm test` → 112 tests / 112 pass / 0 fail (file-size gate: `client.js` 988
  lines; locale gate: 10 files × 55 keys).
- Gate check on a real host: packed tarball added to the `0.3.0-rc.1` farm cell
  returns `added` with no "incompatible with this host" and no plugin-blocked
  entry.
- Install smoke on the `0.3.0-rc.1` farm cell (packed tarball, real browser):
  header sort switches from `seq:asc` to `title:desc` and keeps that value
  across a reload (`localStorage` = `{"mode":"title","dir":"desc"}`); the plan
  column with 20 cards shows `data-visible="true"` on its rail, a 70 px thumb
  drag maps to `scrollTop` 172 and setting `scrollTop` moves the thumb; the
  capability reads `anchor: {ok: true, mode: "service"}` so no
  "progress-union not detected" badge is rendered; dragging the 18/20 plan card
  onto `done` highlights it as `data-drop="skip"` and records
  `stage.moved {from: "plan", to: "done", actor: "user", forced: false}`, while a
  12/20 card gets no skip target.
- Published as `0.7.0-rc.0` with `npm publish --tag next`; `npm view
  dsh-union-taskboard dist-tags` → `{ next: '0.7.0-rc.0', latest: '0.6.1' }`, so
  `latest` was not overwritten.

## 0.6.1 (2026-12-13)

### Changed

- Client entry: the board now registers into the host's plugin-page seats — a
  `sidebar.panellist` navigation row (`id`/`order` = `union-taskboard` / 8, between
  the official "Plugins" row at 0 and "Scheduled tasks" at 10) plus the
  `main` full page (`key` = `union-taskboard`) — instead of only the
  `sidebar.footer.action` button and the `shell.overlay` overlay. Closing the page
  goes through `layout.selectPanel(null)`, shared by the header button and `Esc`.
- The form is chosen by seat probing (`slots.inject`), never by a host version
  check; when either seat is missing the footer button + overlay pair remains the
  fallback and the two forms never mount at the same time.
- `Board` takes an `onClose` prop so one board implementation serves both forms.

### Validation

- `npm test` → 98 tests / 98 pass / 0 fail, including the two new assertions:
  seats present → registrations are `['main', 'sidebar.panellist']` (row component
  renders the icon, page wraps the same `Board` with a real close channel);
  seats absent → `['shell.overlay', 'sidebar.footer.action']`.

## 0.6.0 (2026-12-08)

Promotes `0.6.0-rc.0` to latest: identical code, full frozen surface. Only
bugfixes are accepted from here.

### Validation

- `npm test` → 96 tests / 96 pass / 0 fail (11 suites + file-size + locale gates).
- Install smoke on the packaged tarball: `/union-taskboard/state` 200,
  `/proposals` 200, `/locale?lang=ja` 200; after removal the same routes 404.
- Frozen: tool names, route names, DB schema V1, config keys, ten locales.

## 0.6.0-rc.0 (2026-12-08)

Release candidate: ten locales, bilingual docs, and the install smoke that proves
the package works outside this repository. Feature freeze starts here.

### Added

- Ten dictionaries (`locale/{zh,en,ja,ko,fr,de,it,ru,es,pt}.json`, 48 keys each);
  `scripts/check-locales.mjs` now guards 10 files × 48 keys inside `npm test`.
- Bilingual README sections for the read-only face ("not a watcher") and the
  frozen surface (tools / routes / schema / config keys / languages).
- Install smoke run against a disposable profile built from the shipped web
  template: `dsh smoke --from-default-profile web` → `dsh plugin add` the packed
  tarball → `/union-taskboard/state` **200**, `/proposals` **200**,
  `/locale?lang=ja` **200**; after `dsh plugin remove` and a restart the same
  routes answer **404**.

### Validation

`npm test` → 96 tests / 96 pass / 0 fail, plus `node scripts/check-file-size.mjs`
(longest file 413 lines) and `node scripts/check-locales.mjs` (10 × 48).

## 0.5.0 (2026-12-08)

The external read-only face: a change notification you can poll, and an advice
list you can read. Neither dispatches anything.

### Added

- `src/waiter.js` — `createWaiterBus()`: `wait(cursor, timeoutMs)` resolves only
  when a wake reports a strictly newer cursor, or on timeout. No payload, no I/O.
- `GET /union-taskboard/state?cursor=&waitMs=` hangs (ceiling 25 s) until a new
  event exists, then answers the usual payload with `timedOut:false`; the timeout
  path answers the current snapshot with `timedOut:true`.
- `union_taskboard_watch` uses the same bus instead of spinning; an explicit
  `timeoutMs: 0` answers immediately.
- `src/proposals.js` — pure `propose({tasks})` with the five frozen codes
  `MISSING_DOD` / `PLAN_COMPLETE_STUCK` / `SESSION_STALE` / `SESSION_OFFLINE` /
  `READY_TO_ACCEPT`; `GET /union-taskboard/proposals` serves it read-only and
  honours `proposalsEnabled`.

### Validation

`npm test` → 96 tests / 96 pass / 0 fail. New: proposals (five rules red→green,
frozen codes, zero-import and no-write assertions), routes (`/proposals`,
`proposalsEnabled:false`, `waitMs` timeout snapshot, invalid `waitMs` → 400),
waiter (immediate wake, stale cursor does not wake, timeout).

## 0.4.0 (2026-12-08)

In-board execution watch: a four-state activity badge, driven from anchors, kept
entirely in memory.

### Added

- `src/watch-states.js` — pure `classifySession()`: `running` (<5 stale minutes),
  `stale` (5–30), `offline` (≥30 or anchor absent, outranks everything),
  `finished` (done === total > 0 and ≥ 5 stale minutes, outranks `stale`).
- `src/watch.js` — `createExecutionWatch()` with the inclusion rule
  "execution zone × at least one binding": `targets()`, `sync()` into memory,
  `dispose()` releasing per-session subscriptions. It imports no storage layer.
- Cards carry `anchorState` plus per-session `state`; the client renders a
  four-state chip, and `/state.watch` exposes the synced rows.
- Read-only invariant gate: `test/watch.test.mjs` asserts `src/watch.js` imports
  only the pure state machine and contains no `INSERT|UPDATE|DELETE` literal
  (adding one makes it red), and that `sync()` leaves every ledger column equal.

### Validation

`npm test` → 93 tests / 93 pass / 0 fail.

## 0.3.0 (2026-12-08)

Execution-zone sub-progress goes live. Everything here is in memory: the ledger
is still only written by user/model actions, never by the poller.

### Added

- `src/live.js` — `aggregateProgress()` merges the anchors of a card's bound
  sessions (percent average, done/total/in-flight, worst `staleMin`, `etaMin`,
  absent flag); `buildCard()` attaches it to the card projection.
- `createProgressPoller()` — targets are exactly execution-zone cards with a
  binding; an empty execution zone installs **no timer at all** (0 polling), a
  non-empty one uses a 1 s `list()` fallback plus per-session subscriptions when
  the anchor plane is an in-process service, and drops targets the moment a card
  leaves the zone or is deleted.
- `/state` now carries per-card `sessions[]` and a `sessions` summary, and
  `?cursor=N` returns exactly the events after N (reconnect diff, no repeats).

### Validation

`npm test` → 86 tests / 86 pass / 0 fail. New suites: anchor (service/http/absent),
live (aggregation, in-memory-only invariant, 0-poll / 1 s rhythm, absent degrade),
stream (snapshot frame, throttle, client cap, close cleanup), routes (cursor diff).

## 0.2.0 (2026-12-08)

Write surface plus the interactive client. Gates stay in `src/zones.js`; the
ledger stays storage-only; `src/writes.js` is the only place the two meet.

### Added

- `src/writes.js`: `POST /union-taskboard/task` with create / update / stage /
  bind / unbind; a gate rejection answers 409 with `missing[]` and changes zero
  columns; a rejected transition is recorded as `stage.rejected`.
- Tool surface grows to six (`union_taskboard_list/_get/_create/_update/_link/_watch`);
  sub-agents still only see list/get.
- Client card drawer: objective / requirements / acceptance editing, plan
  directory selection (`/plans`), session binding (`/sessions`) and the event
  timeline (`/events`), all submitted through `POST /task`.
- Client drag & drop: `dataTransfer.setData('text/plain', id)`, adjacent-next-zone
  targets only, and a rejected drop returns to its column with a toast naming the
  `missing[]` fields — no silent bounce.
- Offline degrade: `EventSource.onerror` switches to 5 s polling and an offline
  badge; `onopen` clears the timer and re-renders from the first snapshot.

### Validation

`npm test` → 73 tests / 73 pass / 0 fail (apply, gates, writes, routes, tools,
client materialization, locale drift, file-size gate).

## 0.1.0-rc.0 (2026-12-08)

First installable slice: the read-only five-zone board. Schema V1, tool names and
route names are frozen from here on.

### Added

- SQLite ledger at `$DSH_HOME/union-taskboard/board.sqlite` (`node:sqlite`,
  WAL, `busy_timeout=3000`, `foreign_keys=ON`), forward-only migration to
  `meta.schema_version = 1`, optimistic `revision` updates and an append-only
  `event` log with a gapless cursor.
- codeplan import: scans `<workspace>/.agents/plans/*` from the live agent
  workspaces, parses `tasks.md` (phases + checkboxes, CRLF/BOM tolerant),
  `checklist.md` (`Must Pass` / `Should Pass`) and the `spec.md` title, and caches
  the parse in `plan_cache` with an `mtime` short-circuit.
- Five-zone gate table as pure functions (`src/zones.js`): concept → requirements,
  requirements → plan, plan → execution, execution → done, plus skip/backward
  handling that is user-`force` only. Manual cards can never be closed by the
  model.
- Read-only HTTP surface: `state`, `events`, `plans`, `sessions`, `locale`,
  `stream` (SSE, first frame is a snapshot, heartbeat, client cap) and
  `scan` (POST). Non-GET → 405 with `allow`, bad params → 400, missing ledger →
  503 `SQLITE_UNAVAILABLE`.
- Tools `union_taskboard_list` and `union_taskboard_get` with session-scoped
  `when` gating (subagents read-only) and fail-open predicate handling.
- Client half: `shell.overlay` five-column board plus a `sidebar.footer.action`
  entry, plan progress bars, SSE with a 5 s polling fallback and an offline badge.
- zh and en dictionaries, served by `/union-taskboard/locale` and mirrored inline
  in the client (a parity test fails on drift).

### Verification

- `npm test`: 54 tests / 0 fail across 9 suites (db, ledger, plan-parse,
  plan-scan, zones, routes, capability, apply, client-materialize, locale).
- `node scripts/check-file-size.mjs`: 32 files, longest 413 lines.
- `node scripts/check-locales.mjs`: 2 files × 29 keys, no drift.

### Known limitations

- No write routes or `create`/`update`/`link` tools yet; cards come from plan
  import only (write surface lands in 0.2.0).
- Session sub-progress is not projected onto cards yet (0.3.0) and the in-board
  execution-sync watcher does not exist yet (0.4.0).
- Eight of the ten shipped languages are not translated yet (0.6.0).
