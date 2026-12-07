# Changelog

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
