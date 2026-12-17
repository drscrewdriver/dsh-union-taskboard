/**
 * Parity gate for the 0.14.0 client module split. The legacy `client.js` stays the
 * shipped entry until rc.5, so every extracted module is compared against the real
 * `__test` surface: lookups by return value, lane components by rendered element tree.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as esbuild from 'esbuild'

const loads = []
const styles = []
globalThis.window = {
  __ModuleLoader__: { load: spec => loads.push(spec) },
  addEventListener() {},
  removeEventListener() {},
}
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ id: '', textContent: '' }),
  head: { appendChild: element => styles.push(element) },
  documentElement: { lang: 'zh' },
}
globalThis.localStorage = null

const ReactStub = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children }
  },
  useState(initial) {
    return [initial, () => {}]
  },
  useEffect() {},
  useMemo(fn) { return fn() },
  useCallback(fn) { return fn },
  useRef(initial) { return { current: initial } },
}

await import('../lib/client.js')

const legacy = loads[0].factory(name => {
  if (name === 'react') return ReactStub
  throw new Error('unexpected require: ' + name)
}).__test

async function bundleModule(source) {
  const tmpRoot = fileURLToPath(new URL('../.tmp', import.meta.url))
  fs.mkdirSync(tmpRoot, { recursive: true })
  const outdir = fs.mkdtempSync(path.join(tmpRoot, 'client-mod-'))
  const outfile = path.join(outdir, 'module.mjs')
  await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../' + source, import.meta.url))],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2020',
    logLevel: 'warning',
  })
  return import(pathToFileURL(outfile).href)
}

/** Element trees carry callback props; compare their shape, not function identity. */
function normalize(node) {
  if (node === null || node === undefined) return node
  if (Array.isArray(node)) return node.map(normalize)
  if (typeof node !== 'object') return node
  const props = {}
  for (const [key, value] of Object.entries(node.props || {})) {
    if (typeof value === 'function') props[key] = '[fn]'
    else if (value && typeof value === 'object' && !Array.isArray(value)) props[key] = JSON.parse(JSON.stringify(value))
    else props[key] = value
  }
  const type = typeof node.type === 'function' ? (node.type.name || '[fn]') : node.type
  return { type, props, children: (node.children || []).map(normalize) }
}

const lookupModule = await bundleModule('src/client/lookup.ts')
const lanesModule = await bundleModule('src/client/lanes.ts')

test('lookup：planProgress / 排序 / 排序持久化与 legacy 逐值一致', () => {
  const plans = [null, undefined, {}, { ok: false, tasksTotal: 4 }, { ok: true, tasksTotal: 4, tasksDone: 1 }, { ok: true, tasksTotal: 4, tasksDone: 4, checklistTotal: 10, checklistDone: 7 }]
  for (const plan of plans) assert.deepEqual(lookupModule.planProgress(plan), legacy.planProgress(plan), JSON.stringify(plan))

  const cards = [
    { id: 'a', seq: 2, title: '乙', updatedAt: 30 },
    { id: 'b', seq: 1, title: '丙', updatedAt: 10 },
    { id: 'c', seq: 3, title: '甲', updatedAt: 20 },
  ]
  for (const mode of ['seq', 'updated', 'title', 'bogus']) {
    for (const dir of ['asc', 'desc']) {
      assert.deepEqual(lookupModule.sortCards(cards, mode, dir), legacy.sortCards(cards, mode, dir), mode + ':' + dir)
    }
  }
  const tie = [{ id: 'z', seq: 1, updatedAt: 5 }, { id: 'y', seq: 1, updatedAt: 5 }]
  assert.deepEqual(lookupModule.sortCards(tie, 'updated', 'desc'), legacy.sortCards(tie, 'updated', 'desc'))
  assert.deepEqual(lookupModule.SORT_OPTIONS, legacy.SORT_OPTIONS)
  assert.equal(lookupModule.SORT_KEY, legacy.SORT_KEY)
  assert.equal(lookupModule.ARCHIVE_DAYS, legacy.ARCHIVE_DAYS)

  const store = new Map()
  globalThis.localStorage = { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, String(value)) }
  try {
    assert.deepEqual(lookupModule.readSort(), legacy.readSort())
    for (const next of [{ mode: 'updated', dir: 'desc' }, { mode: 'title', dir: 'asc' }, { mode: 'bogus', dir: 'asc' }, null]) {
      assert.deepEqual(lookupModule.writeSort(next), legacy.writeSort(next))
      assert.deepEqual(lookupModule.readSort(), legacy.readSort())
    }
    assert.deepEqual(lookupModule.parseSort('title:desc'), legacy.parseSort('title:desc'))
    assert.deepEqual(lookupModule.parseSort(undefined), legacy.parseSort(undefined))
  } finally {
    globalThis.localStorage = null
  }
})

test('lookup：滑轨几何 / 文本格式化与 legacy 逐值一致', () => {
  const geoInputs = [null, {}, { viewport: 0, content: 0 }, { viewport: 100, content: 400 }, { viewport: 100, content: 120 }, { viewport: 100, content: 400, thumbMin: 30 }]
  for (const input of geoInputs) assert.deepEqual(lookupModule.railGeometry(input), legacy.railGeometry(input), JSON.stringify(input))
  const pointerInputs = [{}, { viewport: 100, content: 400, trackHeight: 100, thumbHeight: 40, pointerY: 30, grabOffset: 10 }, { viewport: 100, content: 20, trackHeight: 100, thumbHeight: 90, pointerY: 50 }]
  for (const input of pointerInputs) assert.equal(lookupModule.railScrollFromPointer(input), legacy.railScrollFromPointer(input), JSON.stringify(input))
  const makeThumb = () => ({ style: { transform: 'none' } })
  for (const geo of [null, { visible: false }, { visible: true, trackHeight: 100, thumbHeight: 40 }]) {
    const node = { scrollHeight: 400, clientHeight: 100, scrollTop: 120 }
    const a = makeThumb(), b = makeThumb()
    lookupModule.paintThumb(node, a, geo)
    legacy.paintThumb(node, b, geo)
    assert.deepEqual(a, b)
  }
  for (const id of ['', 'short', 'abcdefgh12345678']) assert.equal(lookupModule.shortId(id), legacy.shortId(id))
  /* splitStep 不在 legacy `__test` 导出面里；它的真实调用路径由下面的 LaneRow 树覆盖，
     这里按行为逐条钉住（前缀 + 分隔符 + 剩余文本）。 */
  for (const [text, expected] of [
    ['', { code: '', rest: '' }],
    ['T01: 开箱', { code: 'T01', rest: '开箱' }],
    ['utb-12 do it', { code: 'utb-12', rest: 'do it' }],
    ['无前缀的一步', { code: '', rest: '无前缀的一步' }],
    ['ABC123', { code: '', rest: 'ABC123' }],
  ]) assert.deepEqual(lookupModule.splitStep(text), expected, text)
  const long = 'x'.repeat(70)
  for (const text of ['', '短问题', long]) assert.equal(lookupModule.askText(text), legacy.askText(text))
  assert.equal(lookupModule.RAIL_MIN_THUMB, legacy.RAIL_MIN_THUMB)
  /* num 不在 legacy 导出面里，按语义钉住：非负数字或 0。 */
  for (const [raw, expected] of [['12', 12], [-3, 0], ['abc', 0], [null, 0], [undefined, 0], [2.7, 2.7]]) {
    assert.equal(lookupModule.num(raw), expected, String(raw))
  }
})

test('lanes：行元素树与 legacy 逐子树一致', () => {
  const lanes = lanesModule.createLanes({ h: ReactStub.createElement, useState: ReactStub.useState })
  const t = key => key
  const item = { sessionId: 'sess-abcdefgh1234', percent: 42, state: 'stale', objective: '把泳道拆出来', planSlug: 'p', planTitle: '计划', total: 3, done: 1, todoDone: 1, todoTotal: 2, etaMin: 5, bound: true, cardId: 'UT-1', step: 'T07: 类型化 live', doing: 2, blocked: 1, items: [{ status: 'doing', title: 'a' }, { status: 'blocked', title: 'b' }, { status: 'done', title: 'c' }], ask: { kind: 'open', count: 2, question: '继续吗？' } }
  const cases = [
    [lanes.RunningStrip, 'RunningStrip', { running: [], t }],
    [lanes.RunningStrip, 'RunningStrip', { running: [{ sessionId: 'abcdefgh12345678', percent: 33 }], t }],
    [lanes.LaneRow, 'LaneRow', { item, t }],
    [lanes.LaneRow, 'LaneRow', { item, t, open: true, copied: item.sessionId }],
    [lanes.LaneRow, 'LaneRow', { item: { sessionId: 'x', percent: 0, state: 'offline' }, t }],
    [lanes.LiveLane, 'LiveLane', { lane: [], t }],
    [lanes.LiveLane, 'LiveLane', { lane: [item, { sessionId: 'y', percent: 10, state: 'running', ask: { kind: 'continued', count: 1, question: 'q' } }], t }],
    [lanes.StalledLane, 'StalledLane', { stalled: [], t }],
    [lanes.StalledLane, 'StalledLane', { stalled: [item], t }],
  ]
  for (const [fn, name, props] of cases) {
    const mine = normalize(fn(props))
    const theirs = normalize(legacy[name](props))
    assert.deepEqual(mine, theirs, name + ' ' + JSON.stringify(Object.keys(props)))
  }
  assert.deepEqual(normalize(lanes.askStrip(item, t)), normalize(legacy.askStrip(item, t)))
  /* laneMeta 同样是内部函数，经 LaneRow 的整棵树逐字覆盖。 */
})

test('lanes：probeService 软读顺序与 legacy 一致', () => {
  const lanes = lanesModule.createLanes({ h: ReactStub.createElement, useState: ReactStub.useState })
  const workspace = { openSession() {} }, sessions = { retain() {} }
  const plain = { uiWorkspace: workspace }
  const viaGet = { get: name => (name === 'uiWorkspace' ? workspace : undefined) }
  const viaReflect = { reflect: { get: name => (name === 'sessions' ? sessions : undefined) }, get: () => { throw new Error('should not fall through') } }
  const throwing = { get() { throw new Error('boom') } }
  for (const ctx of [null, undefined, plain, viaGet, viaReflect, throwing]) {
    for (const name of ['uiWorkspace', 'sessions', 'missing']) {
      assert.deepEqual(lanes.probeService(ctx, name), legacy.probeService(ctx, name))
    }
  }
  assert.equal(lanes.openHostSession(''), legacy.openHostSession(''))
  assert.equal(lanes.openHostSession('sess-1'), legacy.openHostSession('sess-1'))
})
const cardsModule = await bundleModule('src/client/cards.ts')
const drawerModule = await bundleModule('src/client/drawer.ts')

test('cards：卡片 / 计划条 / 归档钮元素树与 legacy 一致', () => {
  const cards = cardsModule.createCards({ h: ReactStub.createElement })
  const t = key => key
  const base = { id: 'utk_1', code: 'UT-1', title: '把卡片拆出来', source: 'plan', stage: 'execution', revision: 3 }
  const fixtures = [
    { card: base, t },
    { card: { ...base, stage: 'done', archived: true, bindings: [{ sessionId: 's1' }, { sessionId: 's2' }] }, t, onArchive() {}, onUnarchive() {} },
    { card: { ...base, plan: null, sessionPercent: 42, anchorState: 'running', ask: { kind: 'open', count: 2, question: '继续？' } }, t },
    { card: { ...base, plan: { ok: true, tasksTotal: 4, tasksDone: 1, checklistTotal: 10, checklistDone: 7, currentPhase: 'Phase 2' } }, t, dragging: true, onOpen() {}, onDragStart() {} },
    { card: { ...base, plan: { ok: false } }, t, onArchive() {} },
  ]
  for (const props of fixtures) assert.deepEqual(normalize(cards.Card(props)), normalize(legacy.Card(props)), JSON.stringify(props.card))
  assert.deepEqual(normalize(cards.metaChip('x')), normalize(legacy.metaChip('x')))
  /* chipCard 是内部函数：经 Card 覆盖，这里按语义钉住 null / 有值两条路径。 */
  assert.equal(cards.chipCard(null, 'l'), null)
  assert.equal(cards.chipCard(undefined, 'l'), null)
  assert.deepEqual(normalize(cards.chipCard(30, 'l')), normalize(cards.metaChip('l 30%')))
  const progress = { total: 4, done: 1, percent: 25, chkTotal: 10, chkDone: 7, checkPercent: 70 }
  /* legacy planBar 直接读 card.plan（Card 只在有解析缓存时调用它），
     所以喂给两边的是同一批合法卡片。 */
  for (const card of [{ plan: { currentPhase: 'Phase 1' } }, { plan: { currentPhase: '' } }, { plan: {} }]) {
    assert.deepEqual(normalize(cards.planBar(progress, card, t)), normalize(legacy.planBar(progress, card, t)))
  }
  for (const archived of [true, false]) {
    assert.deepEqual(normalize(cards.archiveButton(base, archived, () => {}, () => {}, t)), normalize(legacy.archiveButton(base, archived, () => {}, () => {}, t)))
  }
})

test('drawer：详情抽屉元素树与 legacy 一致', () => {
  const drawer = drawerModule.createDrawer({ h: ReactStub.createElement, useState: ReactStub.useState })
  const t = key => key
  const card = { id: 'utk_1', code: 'UT-1', title: '抽屉', source: 'plan', stage: 'plan', revision: 2, objective: 'o', requirements: 'r', acceptance: 'a', planSlug: 'demo', bindings: [{ sessionId: 's1', sessionTitle: '一号会话' }] }
  const props = {
    card,
    plans: [{ slug: 'demo' }, { slug: 'other' }],
    sessions: [{ sessionId: 's1', title: '一号会话', percent: 30 }, { sessionId: 's2', title: '二号会话' }],
    events: [{ cursor: 3, kind: 'task.created', actor: 'user' }, { cursor: 1, kind: 'stage.moved' }],
    t,
  }
  assert.deepEqual(normalize(drawer.Detail(props)), normalize(legacy.Detail(props)))
  assert.deepEqual(normalize(drawer.Detail({ ...props, card: { ...card, stage: 'done' }, plans: [], sessions: [], events: [] })), normalize(legacy.Detail({ ...props, card: { ...card, stage: 'done' }, plans: [], sessions: [], events: [] })))
  assert.equal(drawer.Detail({ ...props, card: null }), null)
})
const asksModule = await bundleModule('src/client/asks.ts')
const panelModule = await bundleModule('src/client/panel.ts')

test('asks：等待条 / 卡片等待章与 legacy 树一致', () => {
  const asks = asksModule.createAsks({ h: ReactStub.createElement })
  const t = key => key
  for (const ask of [null, undefined, { kind: 'open', count: 2, question: '继续吗？' }, { kind: 'continued', count: 1 }]) {
    assert.deepEqual(normalize(asks.askStrip({ ask }, t)), normalize(legacy.askStrip({ ask }, t)))
  }
  assert.equal(asks.askChip(null, t), null)
  assert.equal(asks.askChip(undefined, t), null)
  const chip = normalize(asks.askChip({ kind: 'open', count: 2, question: 'q' }, t))
  assert.equal(chip.props.className, 'utb-meta')
  assert.equal(chip.children[0].props.className, 'utb-chip utb-ask-chip')
  assert.equal(chip.children[0].props['data-ask-kind'], 'open')
  assert.equal(chip.children[0].children[0], 'card.ask 2')
})

test('panel：列 / 排序选择器元素树与 legacy 一致', () => {
  const t = key => key
  const cards = cardsModule.createCards({ h: ReactStub.createElement })
  const lanes = lanesModule.createLanes({ h: ReactStub.createElement, useState: ReactStub.useState })
  const asks = asksModule.createAsks({ h: ReactStub.createElement })
  void asks
  const panel = panelModule.createPanel({
    h: ReactStub.createElement,
    useState: ReactStub.useState,
    useRef: ReactStub.useRef,
    useCallback: ReactStub.useCallback,
    useEffect: ReactStub.useEffect,
    Card: cards.Card,
    LiveLane: lanes.LiveLane,
    StalledLane: lanes.StalledLane,
  })
  const card = { id: 'utk_1', code: 'UT-1', title: '列卡片', source: 'manual', stage: 'execution', bindings: [] }
  const row = { sessionId: 's1', percent: 30, state: 'running', planSlug: 'p', total: 2, done: 1, bound: true }
  const fixtures = [
    { stage: 'execution', cards: [card], t, lane: [row], stalled: [row], onDrop() {} },
    { stage: 'requirements', cards: [], t },
    { stage: 'done', cards: [card], archivedCards: [card], archivedOpen: true, onToggleArchived() {}, t, onArchive() {} },
  ]
  for (const props of fixtures) assert.deepEqual(normalize(panel.Column(props)), normalize(legacy.Column(props)), props.stage)
  for (const sort of [null, { mode: 'updated', dir: 'desc' }, { mode: 'bogus', dir: 'asc' }]) {
    assert.deepEqual(normalize(panel.SortSelect({ sort, t })), normalize(legacy.SortSelect({ sort, t })))
  }
})
