import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const root = new URL('../', import.meta.url)
const zh = JSON.parse(fs.readFileSync(new URL('locale/zh.json', root), 'utf8'))
const en = JSON.parse(fs.readFileSync(new URL('locale/en.json', root), 'utf8'))
const clientSource = fs.readdirSync(new URL('src/client', root))
  .filter(name => name.endsWith('.ts'))
  .map(name => fs.readFileSync(new URL('src/client/' + name, root), 'utf8'))
  .join('\n')

const loads = []
globalThis.window = { __ModuleLoader__: { load: spec => loads.push(spec) }, addEventListener() {}, removeEventListener() {} }
globalThis.document = {
  getElementById: () => ({ id: 'x' }),
  createElement: () => ({ id: '', textContent: '' }),
  head: { appendChild() {} },
  documentElement: { lang: 'zh' },
}
const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  useState: initial => [initial, () => {}],
  useEffect() {},
  useMemo: fn => fn(),
  useCallback: fn => fn,
  useRef: initial => ({ current: initial }),
}
await import('../lib/client.js')

function registeredDict() {
  const dicts = []
  const ctx = {
    effect: fn => fn(),
    locale: { register: (namespace, dict) => { dicts.push(dict); return () => {} }, bind: () => key => key },
    slots: { inject: (seat, register) => { register(); return () => {} }, register: () => () => {} },
  }
  loads[0].factory(name => {
    if (name === 'react') return ReactStub
    throw new Error('unexpected require: ' + name)
  }).apply(ctx)
  return dicts[0]
}

test('中文与英文键集一致且无空值', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const [key, value] of Object.entries(zh)) assert.ok(String(value).trim(), 'zh 空值: ' + key)
  for (const [key, value] of Object.entries(en)) assert.ok(String(value).trim(), 'en 空值: ' + key)
})

test('客户端内联字典与 locale/*.json 逐键相等（防漂移）', () => {
  const inline = registeredDict()
  assert.deepEqual(inline.zh, zh)
  assert.deepEqual(inline.en, en)
})

test('客户端用到的键都在字典里', () => {
  const used = new Set()
  for (const match of clientSource.matchAll(/(?<![A-Za-z0-9_$.])t\('([^']+)'\)/g)) used.add(match[1])
  for (const key of used) {
    assert.ok(key in zh, 'zh 缺少键: ' + key)
    assert.ok(key in en, 'en 缺少键: ' + key)
  }
  /* 五区必须有列名；concept 已退休，不应再有 zone.concept。 */
  for (const stage of ['requirements', 'plan', 'execution', 'parked', 'done']) {
    assert.ok('zone.' + stage in zh)
    assert.ok('zone.' + stage in en)
  }
  for (const source of ['plan', 'manual', 'model']) {
    assert.ok('card.source.' + source in zh)
    assert.ok('card.source.' + source in en)
  }
  for (const key of ['entry.title', 'page.title', 'page.empty']) {
    assert.ok(key in zh && key in en, '缺少键: ' + key)
  }
})
