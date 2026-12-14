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
  return { type: node.type, props, children: (node.children || []).map(normalize) }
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
