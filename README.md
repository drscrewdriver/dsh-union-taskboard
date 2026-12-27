# dsh-union-taskboard

A large-task board for DSH: one codeplan plan = one card, five zones
(`requirements → plan → execution → done`, with `parked` as a side branch), SQLite as the assignment
authority, and `.agents/plans/<slug>/` import as the standard for the plan zone.

This is a **monitoring and orchestration view**. It never opens sessions, never
dispatches work, never runs cron, and never writes to progress-union.

## This plugin is not a watcher

The super-agent style planning watcher lives on the progress-union / prototype
side. This plugin only exposes a read-only surface that such a watcher can
consume (change notification + derived proposals). No planning decision, no
nudging, no apply endpoint exists here, so the board cannot hold write authority
over the plan it displays. The in-board `watch` sub-feature (0.4.0) only syncs
the progress of already-bound sessions in the execution zone; it does not move
cards and does not write the ledger.

## Status: `0.16.0` — searchable session binding, two-step human override, parked ownership

The host half compiles with `tsc` and the client half is bundled by esbuild; the
legacy single-file `client.js` is gone.

| Shipped | Deferred to |
| --- | --- |
| SQLite ledger (schema V3, WAL, optimistic `revision`, append-only `event`) | — |
| `.agents/plans` scan + `tasks.md` / `checklist.md` / `spec.md` parse, `plan_cache` with `mtime` short-circuit | — |
| Five-zone gate table as pure functions (`src/zones.ts`) | — |
| HTTP read surface: `state`, `events`, `plans`, `sessions`, `locale`, `stream` (SSE first snapshot), `scan` (POST import) | — |
| Tools `union_taskboard_list` / `union_taskboard_get` / `create` / `update` / `link` / `watch` | — |
| Client: navigation row + main page (footer entry + overlay on older hosts), plan and session progress, detail drawer, SSE with 5s polling fallback | — |
| Execution lane: plan-name chip per session (`planSlug` from the anchor) and an always-visible copy button for the full session id. Unfinished non-running rows with a non-empty objective (offline included, with the offline badge intact) stay in the parked column's collapsed stalled strip; rows with an empty objective are omitted from the strip (running sessions remain visible regardless). Completed sessions — a bound card in `done`, progress at its total, or an unbound row whose `planSlug` belongs to a `done` card — leave every live lane and are represented only by their card in the done column, never repeated as stalled or parked rows. A slug with an active non-done card is a re-run and keeps its row | — |
| Execution lane names the plan the way the card does: its title first, the slug only as the tooltip's second half (slug lookup covers a plan with no card bound) | — |
| Double click on a lane row opens that session in the current window (`uiWorkspace.openSession` chain, no `sessions.open` fallback when the host keeps `sessions.retain`); if every door is missing it copies the id and says so | — |
| Waiting-on-you alert from the same projection the sidebar's amber dot uses (`userQuestions`): `open` pulses, `continued` stays quiet, waiting rows move to the top of the lane, and the card, lane head and panel head all count them | — |
| Client: global sort selector (sequence / updated / title × asc / desc, persisted) | — |
| Client: per-column scroll rail (drag or click-to-jump, hidden without overflow) | — |
| Done-zone archiving: past `archiveAfterDays` (default 30) a card's plan directory moves to `<workspace>/.archive/<slug>` and the card folds into the column's archive group | — |
| Two progress readings per card: `tasks.md` percentage next to `checklist.md` percentage, because the done gate needs both | — |
| HTTP write surface gains `POST /archive` (`op: run` sweeps, `op: restore` puts one card back under `.agents/plans/`) | — |
| Anchor capability re-probed on read, so a late-loaded progress-union stops reading as absent | — |
| Plan-zone → done cross-zone drag for humans once the plan is ≥85% ticked, and a `parked` side branch that returns to execution | — |
| Session binding uses a searchable picker: the bound block lists the session title (full id on hover) with Unbind, and candidates filter by title or session id. `/sessions` now returns `title`, resolved from live/cached projections or `sessionTitle`, falling back to the id | — |
| Two-step human completion override: the drawer first summarises task/checklist counts, then asks for a second confirmation (an acceptance note is required). The request carries `override`; only `actor=user` with a non-empty `confirm` overrides an unfinished gate, models are rejected, and a real override writes `overridden: true, note` into `stage.moved` | — |
| Done gate: checklist at 90% closes without a note; below that a human `confirm` note is the only override | — |
| zh + en inline dictionaries, ten shipped locales, host `/locale` route | — |

## Entry: navigation row + full main page

When the host declares the `sidebar.panellist` and `main` seats, the board uses the
**plugin-page** entry: a "Task board" row in the sidebar (`order: 8`, between the
official "Plugins" row at 0 and "Scheduled tasks" at 10) that opens a full-page
board in the main pane. The row id, the `main` key and the panel id are all
`union-taskboard`; closing goes through `layout.selectPanel(null)` (header "Close"
and `Esc` share that path).

When either seat is absent (older hosts) the plugin falls back to the
`sidebar.footer.action` button + `shell.overlay` overlay. The form is decided by
`slots.inject` seat callbacks and **never by a host version check** — the same minor
version exposes different seats in different deployment shapes, so version tests lie
in both directions. The two forms are exclusive: only one is mounted at a time.

## Install

```console
npm pack
dsh plugin --profile <name> add ./dsh-union-taskboard-0.7.1.tgz
```

Host compatibility: `engines.dsh` is `>=0.2.0-0 <0.4.0-0`, and the four
optional `@deepseek-ai/dsh-client-*` peers carry the same string — the plugin
installs on the `0.3.0-rc.1` host line as well as on `0.2.x`.

The board state lives in `$DSH_HOME/union-taskboard/board.sqlite` (WAL). Two
host processes sharing `$DSH_HOME` can both read it; writes use short
transactions with `busy_timeout=3000`.

## Five-zone gates

A card may only move one zone forward, and only when the target zone's
preconditions hold. A rejection lists what is missing and changes no column;
`force` is user-only. `src/zones.ts` is the single source of truth.

| Transition | Preconditions |
| --- | --- |
| *new card* → `requirements` | `objective` ≥ 8 chars, `requirements` and `acceptance` non-empty (nothing is born in a concept zone) |
| `requirements → plan` | `planSlug`/`planRoot` set, `tasks.md` parses with ≥ 1 checkbox, `spec.md` present |
| `plan → execution` | ≥ 1 bound session whose anchor shows activity (`time.steps > 0` or `board.enabled`) |
| `execution → done` (plan card) | all tasks ticked and, when `checklist.md` exists, ≥ 90% of `Must Pass` rows ticked (the shortfall comes back as `gate.warnings`); a human `confirm` note overrides |
| `any → parked` | human only, no preconditions — shelving is a decision, not a readiness test |
| `parked → execution` | an `objective` to resume; the card already passed its gates once |
| `execution → done` (manual card) | `actor = user` **and** a `confirm` note; the model is always refused |

## HTTP surface (frozen names from 0.1.0)

| Route | Method | Purpose |
| --- | --- | --- |
| `/union-taskboard/state` | GET | `{ok, viewRev, cursor, tasks, counts, events, capability, plans}` |
| `/union-taskboard/events` | GET | audit events after `?since=<cursor>` |
| `/union-taskboard/plans` | GET | plan directories discovered in the known workspaces |
| `/union-taskboard/sessions` | GET | anchor mode and known sessions (empty when progress-union is absent) |
| `/union-taskboard/locale` | GET | `?lang=zh|en` dictionary from `locale/` |
| `/union-taskboard/stream` | GET | SSE, first frame is a snapshot; capped by `sseMaxClients` |
| `/union-taskboard/scan` | POST | import `.agents/plans` into the ledger |

Non-GET on a GET route returns `405` with `allow`; bad parameters return `400`;
an unavailable ledger returns `503 {code: "SQLITE_UNAVAILABLE"}`.

## Configuration

Every key renders in the settings card (each leaf is `.volatile()`):

| Key | Default | Notes |
| --- | --- | --- |
| `dbPath` | `$DSH_HOME/union-taskboard/board.sqlite` | restart required |
| `scanOnOpen` | `true` | scan `.agents/plans` when the plugin loads |
| `scanIntervalMs` | `0` | `0` = only on open / on demand |
| `streamThrottleMs` | `800` | SSE frame floor |
| `proposalsEnabled` | `true` | read-only proposals (0.5.0) |
| `allowModelStageMove` | `true` | `done` on manual cards stays human-only regardless |
| `maxCards` | `500` | cards assembled per view |
| `sseMaxClients` | `8` | concurrent SSE clients |

## Degradation paths

| Missing | Behaviour |
| --- | --- |
| `node:sqlite` | plugin still loads; routes return `503 SQLITE_UNAVAILABLE`, tools return the same code, UI shows a banner |
| `progressAnchor` service and HTTP route | capability badge `ANCHOR_ABSENT`; the board keeps rendering plan progress |
| SSE disconnect | client falls back to 5 s polling and labels itself offline |
| `sessionProjections` (or the `agents` read needed for it) | `capability.ask.mode = 'absent'`; no waiting badge is drawn, nothing throws, and the lane keeps its usual order |
| `uiWorkspace` / session-open doors | double click copies the session id and toasts instead of pretending it opened |

## Layout

| Path | Contents |
| --- | --- |
| `src/` | Host half, TypeScript only (`zones`, `ledger`, `live`, `routes`, `tools`, `index` assembly at the repo root) |
| `src/client/` | Client half modules (`core`, `styles`, `lookup`, `lanes`, `asks`, `cards`, `drawer`, `panel`, `types`, `index`) |
| `scripts/` | Zero-dependency gates (`check-file-size`, `check-locales`, `check-surface-classes`, `check-test-imports`, `assert-pack`, `release`, `bundle-client`) |
| `lib/` | Build output (`tsc` for the host, esbuild for the client); never edited by hand |
| `test/` | `node:test` suites, parity gates and the frozen legacy fixtures |

## Verification

```console
npm test           # typecheck → build → size → locales → classes → assert-pack → tests
npm run build      # tsc -p tsconfig.json → lib/index.js + lib/src/*.js
                   # esbuild src/client/index.ts → lib/client.js
npm run typecheck  # host (strict) + client halves
```

Measured on 2026-12-14: **186 tests pass / 0 fail**; every source file is well under
the 1000-line budget; 10 locale files × 89 keys; the packed tarball (70 files) carries
`lib/index.js`, `lib/client.js`, `lib/src/**`, the 10 locale files and `dsh.plugin.json`,
and installs into a host-farm cell serving `/union-taskboard/state` and `/union-taskboard/locale`.

## Limitations

- Session sub-progress (`percent`/`stale`/ETA) is not projected onto cards yet;
  the wire is frozen at 0.3.0, the UI badge at 0.4.0.
- No write routes and no `create`/`update`/`link` tools yet, so cards can only be
  created by plan import.
- The settings card does not hot-reload `dbPath`, `streamThrottleMs` or
  `sseMaxClients`; a restart is required.

## Read-only face: this plugin is not a watcher

`GET /union-taskboard/state?cursor=&waitMs=` and the `union_taskboard_watch` tool share one semantic: hang until a new event exists (25 s ceiling), otherwise answer the current snapshot with `timedOut:true`. `GET /union-taskboard/proposals` returns five read-only suggestions (`MISSING_DOD` / `PLAN_COMPLETE_STUCK` / `SESSION_STALE` / `SESSION_OFFLINE` / `READY_TO_ACCEPT`). This plugin does not dispatch, decide or close anything for you.
