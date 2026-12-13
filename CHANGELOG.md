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
