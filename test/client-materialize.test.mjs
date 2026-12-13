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
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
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

function applyClient(module, options = {}) {
  const seats = options.seats === undefined ? null : new Set(options.seats)
  const slots = []
  const locales = []
  const ctx = {
    effect(fn) {
      return fn()
    },
    get(name) {
      return name === 'slots' ? ctx.slots : undefined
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
        // Absent seats never fire, exactly like the host probe.
        if (seats !== null && !seats.has(seat)) return () => {}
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

test('席位在场：注册导航行 + 主栏整页（不学参考的底栏浮层）', () => {
  const module = buildModule()
  const { slots } = applyClient(module, { seats: ['sidebar.panellist', 'main'] })
  assert.deepEqual(slots.map(entry => entry.definition.name).sort(), ['main', 'sidebar.panellist'])

  const row = slots.find(entry => entry.definition.name === 'sidebar.panellist')
  const page = slots.find(entry => entry.definition.name === 'main')
  assert.equal(row.definition.id, 'union-taskboard')
  assert.equal(row.definition.order, 8)
  assert.equal(row.definition.locale, 'unionTaskboard')
  assert.equal(typeof row.definition.label, 'function')
  assert.equal(row.definition.label(), 'entry.title')
  assert.equal(row.component, module.__test.TaskboardIcon, '导航行挂的就是图标组件')
  assert.equal(row.component({ size: 18 }).type, 'svg')
  assert.equal(row.component({ size: 18 }).props.width, 18, '图标跟随宿主给的尺寸')

  assert.equal(page.definition.key, 'union-taskboard')
  const pageElement = page.component()
  assert.equal(pageElement.type, module.__test.Page, '整页席位挂 Page')
  assert.equal(typeof pageElement.props.onClose, 'function', '整页需要真实关闭通道')
  const tree = module.__test.Page(pageElement.props)
  assert.equal(tree.props.className, 'utb-page')
  const inner = tree.children[0]
  assert.ok(String(inner.props.className).includes('utb-page-panel'))
  assert.equal(inner.children[0].type, module.__test.Board, '整页仍用同一个 Board')

  assert.ok(styles.some(element => element.id === 'dsh-union-taskboard-style'))
})

test('席位缺席：退回底栏按钮 + shell.overlay 浮层', () => {
  const module = buildModule()
  const { slots } = applyClient(module, { seats: ['shell.overlay', 'sidebar.footer.action'] })
  assert.deepEqual(slots.map(entry => entry.definition.name).sort(), ['shell.overlay', 'sidebar.footer.action'])
  const page = slots.find(entry => entry.definition.name === 'shell.overlay')
  const navigation = slots.find(entry => entry.definition.name === 'sidebar.footer.action')
  assert.equal(page.definition.id, 'union-taskboard.page')
  assert.equal(navigation.definition.id, 'union-taskboard.navigation')
  assert.equal(typeof page.component, 'function')
  assert.equal(typeof navigation.component, 'function')
})

test('两种入口形态互斥：任一时刻只挂一套', () => {
  const clientSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(/const PANEL_SEAT = 'sidebar\.panellist'/.test(clientSource), '导航行席位必须是 sidebar.panellist')
  assert.ok(/const MAIN_SEAT = 'main'/.test(clientSource), '整页席位必须是 main')
  assert.ok(/const want = rowSeat && mainSeat \? 'page' : 'overlay'/.test(clientSource), '形态选择必须由席位探测决定')
  assert.ok(/if \(mode === want\) return/.test(clientSource), '同一形态不得重复注册')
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

test('退路形态：底栏按钮可打开并切换浮层，图标随行字色', () => {
  const module = buildModule()
  applyClient(module, { seats: ['shell.overlay', 'sidebar.footer.action'] })
  const { FooterEntry, TaskboardIcon, isOpen } = module.__test
  assert.equal(isOpen(), false)
  const button = FooterEntry()
  assert.equal(button.type, 'button')
  assert.equal(button.props['aria-pressed'], 'false')
  button.props.onClick()
  assert.equal(isOpen(), true)

  const icon = TaskboardIcon({})
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 16)
  assert.equal(icon.props.viewBox, '0 0 16 16')
})

test('卡详情抽屉：三段编辑区 + 计划选择 + 会话绑定 + 事件时间线', () => {
  const module = buildModule()
  applyClient(module)
  const { Detail } = module.__test
  const bindings = [{ sessionId: 's1', sessionTitle: '已绑定会话' }]
  const captured = { save: null, bind: [] }
  const tree = Detail({
    card: {
      id: 'UT-9',
      code: 'UT-9',
      title: '详情',
      stage: 'requirements',
      revision: 4,
      objective: '目标正文',
      requirements: '需求正文',
      acceptance: '',
      planSlug: '',
      bindings,
    },
    plans: [{ slug: 'alpha' }, { slug: 'beta' }],
    sessions: [{ sessionId: 's1', percent: 40 }, { sessionId: 's2', percent: 10 }],
    events: [{ cursor: 3, kind: 'task.created', actor: 'user', taskId: 'UT-9' }],
    t: key => key,
    onClose: () => {},
    onSave: payload => { captured.save = payload },
    onBind: payload => { captured.bind.push(payload) },
  })

  for (const name of ['objective', 'requirements', 'acceptance']) {
    const field = find(tree, element => String(element.props && element.props.className).includes('utb-detail-' + name))
    assert.ok(field, '缺少编辑区: ' + name)
    const textarea = find(field, element => element.type === 'textarea')
    assert.equal(textarea.props.name, name)
    assert.ok(String(textarea.props.value).length >= 0)
  }

  const planSelect = find(tree, element => element.type === 'select' && element.props.name === 'planSlug')
  assert.ok(planSelect, '缺少计划目录选择')
  const planValues = planSelect.children.flat().map(option => option.props.value).filter(Boolean)
  assert.deepEqual(planValues.sort(), ['alpha', 'beta'])

  const sessionField = find(tree, element => String(element.props && element.props.className).includes('utb-detail-sessions'))
  assert.ok(sessionField, '缺少会话绑定区')
  const bindButtons = []
  walk(sessionField, element => {
    if (element.type === 'button') bindButtons.push(element)
  })
  assert.equal(bindButtons.length, 2)
  assert.equal(bindButtons[0].children[0], 'detail.unbind')
  assert.equal(bindButtons[1].children[0], 'detail.bind')
  bindButtons[1].props.onClick()
  assert.deepEqual(captured.bind[0], { id: 'UT-9', sessionId: 's2', op: 'bind' })

  const timeline = find(tree, element => String(element.props && element.props.className).includes('utb-detail-timeline'))
  assert.ok(timeline, '缺少事件时间线')
  assert.ok(find(timeline, element => element.props && element.props.className === 'utb-timeline-row'))

  const save = find(tree, element => String(element.props && element.props.className).includes('utb-detail-save'))
  assert.ok(save, '缺少提交按钮')
  save.props.onClick()
  assert.equal(captured.save.action, 'update')
  assert.equal(captured.save.id, 'UT-9')
  assert.equal(captured.save.objective, '目标正文')
  assert.equal(captured.save.revision, 4)
})

test('拖拽：仅相邻前进可放；被拒回原位并带 missing[]，绝不静默回弹', async () => {
  const module = buildModule()
  applyClient(module)
  const { canAdvance, attemptMove, missingText, Card } = module.__test

  assert.equal(canAdvance('concept', 'requirements'), true)
  assert.equal(canAdvance('concept', 'plan'), false)
  assert.equal(canAdvance('plan', 'requirements'), false)

  const calls = []
  const skip = await attemptMove({ card: { id: 'a', stage: 'concept' }, toStage: 'plan', submit: async body => { calls.push(body); return { ok: true } } })
  assert.equal(skip.ok, false)
  assert.equal(skip.code, 'STAGE_SKIP')
  assert.equal(calls.length, 0, '非相邻迁移不得发写请求')
  assert.ok(missingText(skip.missing, key => key).includes('stage'))

  const rejected = await attemptMove({
    card: { id: 'a', stage: 'requirements' },
    toStage: 'plan',
    submit: async () => ({ ok: false, error: { code: 'GATE_REJECTED' }, missing: [{ field: 'acceptance', why: '验收未填' }] }),
  })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.code, 'GATE_REJECTED')
  assert.deepEqual(rejected.missing, [{ field: 'acceptance', why: '验收未填' }])
  const text = missingText(rejected.missing, key => key)
  assert.ok(text.includes('acceptance'), 'toast 必须点名缺失字段: ' + text)
  assert.ok(text.includes('验收未填'))

  const accepted = await attemptMove({
    card: { id: 'a', stage: 'requirements' },
    toStage: 'plan',
    submit: async body => { calls.push(body); return { ok: true, task: { id: 'a' } } },
  })
  assert.equal(accepted.ok, true)
  assert.equal(calls[0].action, 'stage')
  assert.equal(calls[0].to, 'plan')
  assert.equal(calls[0].actor, 'user')

  const dragged = []
  const tree = Card({ card: { id: 'UT-5', code: 'UT-5', title: '拖我' }, t: key => key, onDragStart: card => dragged.push(card.id) })
  tree.props.onDragStart({ dataTransfer: { setData: (type, value) => dragged.push(type + '=' + value) } })
  assert.deepEqual(dragged, ['text/plain=UT-5', 'UT-5'])
})

test('离线退化：SSE 断开转 5s 轮询，恢复后清定时器（源码级接线断言）', () => {
  const clientSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(/const POLL_MS = 5000/.test(clientSource), '轮询间隔必须是 5000ms')
  assert.ok(/source\.onerror = \(\) => \{\s*setOffline\(true\)/.test(clientSource), 'onerror 必须先置离线')
  assert.ok(/if \(!pollRef\.current\) pollRef\.current = setInterval\(load, POLL_MS\)/.test(clientSource), '离线期间必须起轮询')
  assert.ok(/source\.onopen = \(\) => \{\s*setOffline\(false\)\s*\n\s*if \(pollRef\.current\)/.test(clientSource), '恢复后必须清定时器')
  assert.ok(clientSource.includes("offline ? t('page.offline') : t('page.online')"), '页头必须显示离线/实时徽标')
})

test('卡上渲染会话活性徽标（running/stale/offline/finished）', () => {
  const module = buildModule()
  applyClient(module)
  const { Card, LOCALES } = module.__test
  for (const state of ['running', 'stale', 'offline', 'finished']) {
    assert.ok('card.state.' + state in LOCALES.zh, 'zh 缺少 card.state.' + state)
    assert.ok('card.state.' + state in LOCALES.en, 'en 缺少 card.state.' + state)
    const tree = Card({ card: { id: 'a', code: 'UT-1', title: '卡', anchorState: state }, t: key => key })
    const chip = find(tree, element => element.children && element.children[0] === 'card.state.' + state)
    assert.ok(chip, '缺少活性徽标: ' + state)
  }
})
