import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const PACKAGE_NAME = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name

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

const ReactStub = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children }
  },
  useState(initial) {
    return [initial, () => {}]
  },
  useEffect() {},
  useMemo(fn) {
    return fn()
  },
  useCallback(fn) {
    return fn
  },
  useRef(initial) {
    return { current: initial }
  },
}

await import('../client.js')

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const child of node.children || []) walk(child, visit)
}

function find(node, predicate) {
  let hit = null
  walk(node, element => {
    if (!hit && predicate(element)) hit = element
  })
  return hit
}

function buildModule() {
  const spec = loads[0]
  return spec.factory(name => {
    if (name === 'react') return ReactStub
    throw new Error('unexpected require: ' + name)
  })
}

function applyClient(module) {
  const slots = []
  const locales = []
  const ctx = {
    effect(fn) {
      return fn()
    },
    locale: {
      register(namespace, dict) {
        locales.push({ namespace, dict })
        return () => {}
      },
      bind() {
        return key => key
      },
    },
    slots: {
      inject(seat, register) {
        register()
        return () => {}
      },
      register(definition, component) {
        slots.push({ definition, component })
        return () => {}
      },
    },
  }
  module.apply(ctx)
  return { slots, locales }
}

test('客户端 id 等于包名（改错名测试必红）', () => {
  assert.equal(loads.length, 1)
  assert.equal(loads[0].id, PACKAGE_NAME)
})

test('两个槽位均已注册且 id 稳定', () => {
  const module = buildModule()
  const { slots } = applyClient(module)
  assert.equal(slots.length, 2)
  const names = slots.map(entry => entry.definition.name).sort()
  assert.deepEqual(names, ['shell.overlay', 'sidebar.footer.action'])
  const page = slots.find(entry => entry.definition.name === 'shell.overlay')
  const navigation = slots.find(entry => entry.definition.name === 'sidebar.footer.action')
  assert.equal(page.definition.id, 'union-taskboard.page')
  assert.equal(navigation.definition.id, 'union-taskboard.navigation')
  assert.equal(typeof page.component, 'function')
  assert.equal(typeof navigation.component, 'function')
  assert.ok(styles.some(element => element.id === 'dsh-union-taskboard-style'))
})

test('五列看板渲染标题与卡计数', () => {
  const module = buildModule()
  applyClient(module)
  const { Column } = module.__test
  const stages = ['concept', 'requirements', 'plan', 'execution', 'done']
  for (const stage of stages) {
    const tree = Column({ stage, cards: [{ id: 'a', code: 'UT-1', title: '卡' }], t: key => key })
    const head = find(tree, element => element.props && element.props.className === 'utb-col-head')
    assert.ok(head, stage + ' 缺少列头')
    const texts = (head.children || []).map(child => (typeof child === 'object' && child ? child.children?.[0] : child))
    assert.ok(texts.includes('zone.' + stage), stage + ' 列标题缺失：' + JSON.stringify(texts))
    assert.ok(texts.includes('1'), stage + ' 卡计数缺失：' + JSON.stringify(texts))
  }
})

test('卡片同时显示计划进度与会话子进度', () => {
  const module = buildModule()
  applyClient(module)
  const { Card, planProgress } = module.__test
  assert.deepEqual(planProgress({ ok: true, tasksTotal: 4, tasksDone: 1 }), { total: 4, done: 1, percent: 25 })
  assert.equal(planProgress({ ok: false, tasksTotal: 0, tasksDone: 0 }), null)

  const tree = Card({
    card: {
      id: 'a',
      code: 'UT-2',
      title: '实时子进度',
      source: 'plan',
      revision: 3,
      plan: { ok: true, tasksTotal: 4, tasksDone: 1, currentPhase: 'Phase 1' },
      sessionPercent: 42,
    },
    t: key => key,
  })
  const fill = find(tree, element => element.props && element.props.className === 'utb-bar-fill')
  assert.equal(fill.props.style.width, '25%')
  const metaText = find(tree, element => element.props && element.props.className === 'utb-meta' && (element.children || []).some(child => typeof child === 'object' && child && child.children && String(child.children[0]).includes('card.sessions')))
  assert.ok(metaText, '会话子进度 chip 缺失')
  const code = find(tree, element => element.props && element.props.className === 'utb-code')
  assert.equal(code.children[0], 'UT-2')
})

test('侧栏入口按钮可打开并切换看板', () => {
  const module = buildModule()
  applyClient(module)
  const { FooterEntry, isOpen } = module.__test
  assert.equal(isOpen(), false)
  const button = FooterEntry()
  assert.equal(button.type, 'button')
  assert.equal(button.props['aria-pressed'], 'false')
  button.props.onClick()
  assert.equal(isOpen(), true)
})
