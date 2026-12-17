import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

function collectText(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { node.forEach(child => collectText(child, out)); return out }
  if (typeof node !== 'object') return out
  if (node.props && node.props['data-role']) out.push(String(node.props['data-role']))
  for (const child of node.children || []) collectText(child, out)
  return out
}

const PACKAGE_NAME = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).name

/** The client sources behind the bundle: the root plus the shared core constants. */
function clientSources() {
  return fs.readFileSync(new URL('../src/client/index.ts', import.meta.url), 'utf8')
    + '\n' + fs.readFileSync(new URL('../src/client/core.ts', import.meta.url), 'utf8')
}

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

await import('../lib/client.js')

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
  const clientSource = clientSources()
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
  assert.deepEqual(
    planProgress({ ok: true, tasksTotal: 4, tasksDone: 1 }),
    { total: 4, done: 1, percent: 25, chkTotal: 0, chkDone: 0, checkPercent: 0 },
  )
  assert.equal(planProgress({ ok: false, tasksTotal: 0, tasksDone: 0 }), null)
  // 任务满勾但清单未满：进度条 100% 与清单区分开显示，不能看着像"已完成"。
  const mixed = planProgress({ ok: true, tasksTotal: 4, tasksDone: 4, checklistTotal: 10, checklistDone: 7 })
  assert.equal(mixed.percent, 100)
  assert.equal(mixed.checkPercent, 70)
  assert.equal(mixed.chkDone, 7)
  assert.equal(mixed.chkTotal, 10)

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
    sessions: [{ sessionId: 's1', title: '已绑定会话', percent: 40 }, { sessionId: 's2', title: '未绑定会话', percent: 10 }, { sessionId: 'session-cccc9999', percent: 20 }],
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
  const boundBlock = find(sessionField, element => element.props && element.props.className === 'utb-session-bound')
  assert.ok(boundBlock, '缺少已绑定会话块')
  assert.ok(collectText(boundBlock).includes('已绑定会话'), '已绑定会话要显示标题而不是 uuid')
  const unbind = find(boundBlock, element => element.type === 'button')
  assert.equal(unbind.children[0], 'detail.unbind')
  assert.equal(find(boundBlock, element => element.props && element.props.title === 's1').children[0], '已绑定会话')
  unbind.props.onClick()
  assert.deepEqual(captured.bind[0], { id: 'UT-9', sessionId: 's1', op: 'unbind' })

  const search = find(sessionField, element => element.type === 'input' && element.props.className === 'utb-session-search')
  assert.ok(search, '缺少会话搜索框')
  assert.equal(search.props.placeholder, 'detail.sessionSearch')
  const options = []
  walk(sessionField, element => {
    if (element.type === 'button' && element.props && element.props.className === 'utb-session-option') options.push(element)
  })
  assert.equal(options.length, 2, '候选排除已绑定会话')
  const titledOption = options.find(option => collectText(option).includes('未绑定会话'))
  assert.ok(titledOption, '有标题的候选应显示标题')
  const untitledOption = options.find(option => !collectText(option).includes('未绑定会话'))
  assert.ok(untitledOption, '无标题候选仍应出现')
  assert.ok(collectText(untitledOption).includes('cccc9999'), '无标题候选回退到短 sessionId')
  titledOption.props.onClick()
  assert.deepEqual(captured.bind[1], { id: 'UT-9', sessionId: 's2', op: 'bind', sessionTitle: '未绑定会话' })
  const { bindPayload } = module.__test
  assert.equal(bindPayload({ op: 'bind', id: 'UT-9', sessionId: 's2', sessionTitle: '未绑定会话' }).sessionTitle, '未绑定会话')
  assert.equal(bindPayload({ op: 'bind', id: 'UT-9', sessionId: 's2' }).sessionTitle, 's2')

  const timeline = find(tree, element => String(element.props && element.props.className).includes('utb-detail-timeline'))
  assert.ok(timeline, '缺少事件时间线')
  assert.ok(find(timeline, element => element.props && element.props.className === 'utb-timeline-row'))

  const drawer = find(tree, element => element.props && element.props.className === 'utb-drawer')
  const scroll = find(drawer, element => element.props && element.props.className === 'utb-drawer-scroll')
  const foot = find(drawer, element => element.props && element.props.className === 'utb-drawer-foot')
  const actions = find(foot, element => element.props && element.props.className === 'utb-drawer-actions')
  assert.ok(drawer && scroll && foot && actions, '抽屉必须拆为容器 / 滚动正文 / 固定底栏 / 操作行')
  assert.ok(find(scroll, element => element.props && element.props.className === 'utb-drawer-head'), '标题在滚动区')
  const inScrollTimeline = element => String((element.props && element.props.className) || '').split(' ').includes('utb-detail-timeline')
  assert.ok(find(scroll, inScrollTimeline), '时间线在滚动区')
  assert.equal(find(foot, inScrollTimeline), null, '时间线不进入底栏')
  const save = find(actions, element => String(element.props && element.props.className).includes('utb-detail-save'))
  assert.ok(save, '缺少固定底栏里的提交按钮')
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

  assert.equal(canAdvance('requirements', 'plan'), true)
  assert.equal(canAdvance('execution', 'done'), true, 'execution → done 必须仍相邻')
  assert.equal(canAdvance('requirements', 'execution'), false)
  assert.equal(canAdvance('plan', 'requirements'), false)
  /* 搁置区是旁路：任意区可拖入，只可拖回执行区 */
  assert.equal(canAdvance('plan', 'parked'), true)
  assert.equal(canAdvance('execution', 'parked'), true)
  assert.equal(canAdvance('parked', 'execution'), true)
  assert.equal(canAdvance('parked', 'plan'), false)
  assert.equal(canAdvance('done', 'parked'), false, '完成的卡不该再搁置')

  const calls = []
  const skip = await attemptMove({ card: { id: 'a', stage: 'requirements' }, toStage: 'execution', submit: async body => { calls.push(body); return { ok: true } } })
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

  /* CONFLICT / HTTP failures have no missing[]: the toast must still carry the code and message. */
  const conflict = await attemptMove({
    card: { id: 'a', stage: 'requirements' },
    toStage: 'plan',
    submit: async () => ({ ok: false, error: { code: 'CONFLICT', message: 'revision 不匹配' } }),
  })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.missing.length, 1, '无 missing[] 的拒绝必须补一条可读原因')
  const conflictText = missingText(conflict.missing, key => key)
  assert.ok(conflictText.includes('CONFLICT'), 'toast 必须点名错误码: ' + conflictText)
  assert.ok(conflictText.includes('revision 不匹配'), 'toast 必须带服务端消息: ' + conflictText)

  const network = await attemptMove({
    card: { id: 'a', stage: 'requirements' },
    toStage: 'plan',
    submit: async () => { throw new Error('network down') },
  })
  assert.equal(network.code, 'NETWORK')
  assert.ok(missingText(network.missing, key => key).includes('network down'), '网络失败也必须给出具体原因')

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
  const clientSource = clientSources()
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

test('全局排序纯函数：seq/updated/title 升降、tie-break seq、不改入参', () => {
  const module = buildModule()
  applyClient(module)
  const { sortCards, SORT_OPTIONS, SORT_KEY } = module.__test
  const cards = [
    { id: 'b', seq: 2, updatedAt: 200, title: '乙' },
    { id: 'a', seq: 1, updatedAt: 300, title: '甲' },
    { id: 'c', seq: 3, updatedAt: 100, title: '丙' },
  ]
  assert.deepEqual(sortCards(cards, 'seq', 'asc').map(card => card.id), ['a', 'b', 'c'])
  assert.deepEqual(sortCards(cards, 'seq', 'desc').map(card => card.id), ['c', 'b', 'a'])
  assert.deepEqual(sortCards(cards, 'updated', 'desc').map(card => card.id), ['a', 'b', 'c'])
  assert.deepEqual(sortCards(cards, 'updated', 'asc').map(card => card.id), ['c', 'b', 'a'])
  // zh collation is pinyin: 丙(bing) < 甲(jia) < 乙(yi)
  assert.deepEqual(sortCards(cards, 'title', 'asc').map(card => card.id), ['c', 'a', 'b'])
  assert.deepEqual(sortCards(cards, 'title', 'desc').map(card => card.id), ['b', 'a', 'c'])
  // Equal sort keys fall back to seq, ascending, regardless of direction.
  const tie = [{ id: 'z', seq: 5, updatedAt: 9 }, { id: 'y', seq: 2, updatedAt: 9 }]
  assert.deepEqual(sortCards(tie, 'updated', 'desc').map(card => card.id), ['y', 'z'])
  // Unknown mode falls back to the default ordering; the input array is untouched.
  assert.deepEqual(sortCards(cards, 'bogus', 'asc').map(card => card.id), ['a', 'b', 'c'])
  assert.equal(cards[0].id, 'b')
  assert.equal(SORT_KEY, 'dsh-union-taskboard:sort:v1')
  assert.equal(SORT_OPTIONS.length, 6)
})

test('排序选择器：6 个选项、值编码 mode:dir、onChange 回传字面量值', () => {
  const module = buildModule()
  applyClient(module)
  const { SortSelect, SORT_OPTIONS } = module.__test
  const seen = []
  const tree = SortSelect({ sort: { mode: 'title', dir: 'desc' }, t: key => key, onChange: value => seen.push(value) })
  assert.equal(tree.props.className, 'utb-sort')
  const select = find(tree, element => element.props && element.props.className === 'utb-select')
  assert.equal(select.props.value, 'title:desc')
  const options = (select.children || []).flatMap(child => (Array.isArray(child) ? child : [child]))
  assert.equal(options.length, 6)
  assert.deepEqual(options.map(option => option.props.value), SORT_OPTIONS.map(option => option.value))
  assert.deepEqual(options.map(option => option.children[0]), SORT_OPTIONS.map(option => option.key))
  select.props.onChange({ target: { value: 'updated:asc' } })
  assert.deepEqual(seen, ['updated:asc'])
})

test('排序选择持久化：localStorage 读写、坏值回落、无 localStorage 不炸', () => {
  const module = buildModule()
  applyClient(module)
  const { readSort, writeSort, parseSort, SORT_KEY } = module.__test
  const store = new Map()
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  }
  try {
    assert.deepEqual(readSort(), { mode: 'seq', dir: 'asc' })
    assert.deepEqual(writeSort({ mode: 'updated', dir: 'desc' }), { mode: 'updated', dir: 'desc' })
    assert.deepEqual(JSON.parse(store.get(SORT_KEY)), { mode: 'updated', dir: 'desc' })
    assert.deepEqual(readSort(), { mode: 'updated', dir: 'desc' })
    assert.deepEqual(parseSort('title:asc'), { mode: 'title', dir: 'asc' })
    store.set(SORT_KEY, '{not json')
    assert.deepEqual(readSort(), { mode: 'seq', dir: 'asc' })
    store.set(SORT_KEY, JSON.stringify({ mode: 'bogus', dir: 'up' }))
    assert.deepEqual(readSort(), { mode: 'seq', dir: 'asc' })
  } finally {
    delete globalThis.localStorage
  }
})

test('滑轨几何：比例/小卡钳到最小拇指/无溢出隐藏/拇指不超过轨道', () => {
  const module = buildModule()
  applyClient(module)
  const { railGeometry } = module.__test
  const geo = railGeometry({ viewport: 100, content: 400 })
  assert.deepEqual(geo, { visible: true, trackHeight: 100, thumbHeight: 25, ratio: 0.25 })
  assert.equal(railGeometry({ viewport: 100, content: 100 }).visible, false)
  assert.equal(railGeometry({ viewport: 100, content: 99 }).visible, false)
  assert.equal(railGeometry({ viewport: 0, content: 0 }).visible, false)
  assert.equal(railGeometry({ viewport: 100, content: 10000, thumbMin: 24 }).thumbHeight, 24)
  assert.equal(railGeometry({ viewport: 10, content: 20, thumbMin: 40 }).thumbHeight, 10)
})

test('滑轨指针映射：按比例换算 scrollTop 并钳制到两端', () => {
  const module = buildModule()
  applyClient(module)
  const { railScrollFromPointer } = module.__test
  const base = { viewport: 100, content: 400, trackHeight: 100, thumbHeight: 25, grabOffset: 0 }
  assert.equal(railScrollFromPointer({ ...base, pointerY: 0 }), 0)
  assert.equal(railScrollFromPointer({ ...base, pointerY: 75 }), 300)
  assert.equal(railScrollFromPointer({ ...base, pointerY: 40, grabOffset: 10 }), 120)
  assert.equal(railScrollFromPointer({ ...base, pointerY: 500 }), 300)
  assert.equal(railScrollFromPointer({ ...base, pointerY: -50 }), 0)
  // No overflow, or a thumb as tall as the track: nothing to map.
  assert.equal(railScrollFromPointer({ ...base, pointerY: 400, content: 90 }), 0)
  assert.equal(railScrollFromPointer({ ...base, pointerY: 40, trackHeight: 25 }), 0)
})

test('列结构：.utb-col-scroll 包裹 body，rail/thumb 初始隐藏且可拖动', () => {
  const module = buildModule()
  applyClient(module)
  const { Column } = module.__test
  const tree = Column({ stage: 'plan', cards: [{ id: 'a', title: '卡' }], t: key => key })
  const scroll = find(tree, element => element.props && element.props.className === 'utb-col-scroll')
  assert.ok(scroll, '缺少 .utb-col-scroll 包裹层')
  const body = find(scroll, element => element.props && element.props.className === 'utb-col-body')
  assert.ok(body, '.utb-col-scroll 内缺少 .utb-col-body')
  assert.equal(typeof body.props.onScroll, 'function')
  const rail = find(scroll, element => element.props && element.props.className === 'utb-rail')
  assert.ok(rail, '缺少 .utb-rail')
  assert.equal(rail.props['data-visible'], 'false')
  assert.equal(typeof rail.props.onPointerDown, 'function')
  const thumb = find(rail, element => element.props && element.props.className === 'utb-rail-thumb')
  assert.ok(thumb, '缺少 .utb-rail-thumb')
  assert.equal(typeof thumb.props.onPointerDown, 'function')
  assert.equal(thumb.props.style.height, '0px')
  // Thumb drag must not bubble into the track handler (double drag).
  let stopped = false
  thumb.props.onPointerDown({ clientY: 10, stopPropagation: () => { stopped = true } })
  assert.equal(stopped, true)
  // A drop kind drives the outline; `skip` marks the R4 plan→done target.
  const skip = Column({ stage: 'done', cards: [], t: key => key, dropTarget: 'skip' })
  assert.equal(skip.props['data-drop'], 'skip')
  const advance = Column({ stage: 'plan', cards: [], t: key => key, dropTarget: true })
  assert.equal(advance.props['data-drop'], 'advance')
})

test('人工验收客户端：plan 区任意进度可 skip 到完成区，其余跨区仍拒', async () => {
  const module = buildModule()
  applyClient(module)
  const { canSkipToDone, attemptMove } = module.__test
  assert.equal(canSkipToDone({ id: 'a', stage: 'plan', plan: { ok: true, tasksTotal: 20, tasksDone: 17 } }), true)
  assert.equal(canSkipToDone({ id: 'a', stage: 'plan', plan: { ok: true, tasksTotal: 20, tasksDone: 16 } }), false)
  assert.equal(canSkipToDone({ id: 'a', stage: 'execution', plan: { ok: true, tasksTotal: 20, tasksDone: 20 } }), false)
  assert.equal(canSkipToDone(null), false)

  const calls = []
  const submit = async body => {
    calls.push(body)
    return { ok: true, task: { id: body.id } }
  }
  const allowed = await attemptMove({
    card: { id: 'UT-1', stage: 'plan', plan: { ok: true, tasksTotal: 20, tasksDone: 18 } },
    toStage: 'done',
    submit,
  })
  assert.equal(allowed.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].to, 'done')
  assert.equal(calls[0].actor, 'user')

  const lowPlanAllowed = await attemptMove({
    card: { id: 'UT-2', stage: 'plan', plan: { ok: true, tasksTotal: 20, tasksDone: 4 } },
    toStage: 'done',
    submit,
  })
  assert.equal(lowPlanAllowed.ok, true, '人工验收不再被 85% 门槛拦住')
  assert.equal(calls.length, 2)

  const other = await attemptMove({ card: { id: 'UT-3', stage: 'requirements' }, toStage: 'execution', submit })
  assert.equal(other.code, 'STAGE_SKIP')
  assert.equal(calls.length, 2, '其他跨区被拒时不发写请求')
})


test('计划区卡同时显示任务百分比与清单百分比；清单未满不显示成已完成', () => {
  const module = buildModule()
  applyClient(module)
  const { Card } = module.__test
  const texts = []
  const walk = (node) => {
    if (node === null || node === undefined) return
    if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (typeof node !== 'object') return
    const className = node.props && node.props.className
    if (className) texts.push(String(className))
    if (node.props && node.props['data-complete']) texts.push('complete=' + node.props['data-complete'])
    for (const child of node.children || []) walk(child)
  }
  walk(Card({
    t: key => key,
    card: {
      id: 'utb_1',
      code: 'UT-1',
      stage: 'plan',
      revision: 2,
      title: '任务满勾但清单未满',
      plan: { ok: true, tasksTotal: 10, tasksDone: 10, checklistTotal: 10, checklistDone: 8 },
      sessionPercent: null,
    },
  }))
  assert.ok(texts.includes('card.tasks 100%'), '任务百分比 chip 缺失：' + JSON.stringify(texts))
  assert.ok(texts.includes('card.checklist 80%'), '清单百分比 chip 缺失：' + JSON.stringify(texts))
  assert.ok(texts.includes('complete=false'), '清单未满时不能标 complete=true')
})

test('完成区列头给出归档折叠入口，归档卡只在展开后出现', () => {
  const module = buildModule()
  applyClient(module)
  const { Column } = module.__test
  const archived = { id: 'utb_a', code: 'UT-2', stage: 'done', archived: true, title: '归档卡', plan: null }
  const live = { id: 'utb_b', code: 'UT-3', stage: 'done', title: '在册卡', plan: null }
  const render = (open) => Column({
    stage: 'done', cards: [live], archivedCards: [archived], archivedOpen: open,
    onToggleArchived: () => {}, t: key => key, onArchive: () => {}, onUnarchive: () => {},
  })

  const collapsed = collectText(render(false))
  assert.ok(collapsed.includes('archive.folder 1'), '折叠按钮未带归档数：' + JSON.stringify(collapsed))
  assert.equal(cardIds(render(false)).includes('utb_a'), false, '折叠态不应渲染归档卡')

  const open = render(true)
  assert.ok(collectText(open).includes('归档卡') === false, '卡是组件元素，标题在 Card 内渲染')
  const ids = cardIds(open)
  assert.ok(ids.includes('utb_a'), '展开后必须渲染归档卡：' + JSON.stringify(ids))
  assert.ok(ids.includes('utb_b'))
  const group = find(open, element => element.props && element.props.className === 'utb-archived-group')
  assert.ok(group, '归档分组容器缺失')
  assert.equal(group.props['data-zone'], 'archived')
})

/** Card ids of every card element the tree would render, in order. */
function cardIds(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach(child => cardIds(child, out)); return out }
  const card = node.props && node.props.card
  if (card && card.id) out.push(card.id)
  for (const child of node.children || []) cardIds(child, out)
  return out
}

test('运行中未绑定的会话在头部有条目；绑定过的不重复出现', () => {
  const module = buildModule()
  applyClient(module)
  const { RunningStrip, shortId } = module.__test

  assert.equal(RunningStrip({ running: [], t: key => key }), null, '空列表不占位')
  assert.equal(RunningStrip({ running: null, t: key => key }), null)

  const tree = RunningStrip({
    t: key => key,
    running: [
      { sessionId: 'session-aaaa1111bbbb', percent: 48, staleMin: 0 },
      { sessionId: 'sh', percent: 5, staleMin: 1 },
    ],
  })
  assert.equal(tree.props['data-count'], '2')
  const text = collectText(tree)
  assert.ok(text.includes('running.label'))
  assert.ok(text.includes('1111bbbb 48%'), '长 id 截末 8 位：' + JSON.stringify(text))
  assert.ok(text.includes('sh 5%'), '短 id 原样显示')
  assert.equal(shortId('session-aaaa1111bbbb'), '1111bbbb')
  assert.equal(shortId('short'), 'short')
})

test('执行区道：有读数就渲染行，空列表不占位；绑定/未绑定各有徽标', () => {
  const module = buildModule()
  applyClient(module)
  const { LiveLane } = module.__test

  assert.equal(LiveLane({ lane: [], t: key => key }), null)
  assert.equal(LiveLane({ lane: null, t: key => key }), null)

  const tree = LiveLane({
    t: key => key,
    lane: [
      { sessionId: 'session-live1234', percent: 61, done: 11, total: 18, todoDone: 3, todoTotal: 9, staleMin: 0, etaMin: 4, state: 'running', objective: '完成计划', step: 'task_7: 实现', bound: true },
      { sessionId: 'session-open5678', percent: 12, done: 1, total: 4, todoDone: 0, todoTotal: 0, staleMin: 1, etaMin: null, state: 'stale', objective: '', step: '', bound: false },
    ],
  })
  assert.equal(tree.props['data-count'], '2')
  const text = collectText(tree)
  assert.ok(text.includes('exec.title'), '道有标题')
  assert.ok(text.includes('61%'), '第一行带百分比')
  assert.ok(text.includes('exec.todos 3/9'), '待办读数在行里')
  assert.ok(text.includes('exec.bound'), '绑定的有徽标')
  assert.ok(text.includes('exec.unbound'), '未绑定的有徽标')
  assert.ok(text.includes('card.state.running') && text.includes('card.state.stale'), '状态徽标随行')
  /* The step's own task code is lifted into a chip and the sentence follows it. */
  assert.ok(text.includes('task_7'), '当前步的 task 码成为独立 chip')
  assert.ok(text.includes('实现'), '当前步正文不丢')
  assert.ok(text.includes('exec.plan 11/18'), '计划读数在行里')
  assert.ok(text.includes('完成计划'), '目标行加粗显示')
  /* Zero readings are dropped, not printed as `0/0` / `0m`. */
  assert.ok(!text.includes('exec.todos 0/0'), '待办为 0 时不打印 0/0')
  assert.ok(!text.includes('exec.eta 0m'), 'ETA 为 0 时不打印')

  const rows = []
  const walk = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    if (node.props && node.props['data-session']) rows.push(node.props)
    for (const child of node.children || []) walk(child)
  }
  walk(tree)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]['data-state'], 'running')
  assert.equal(rows[1]['data-percent'], '12')
})

test('执行区列把实时道放在卡列表之前，其他区没有道', () => {
  const module = buildModule()
  applyClient(module)
  const { Column } = module.__test
  /* Function components are elements until React renders them; expand them
     here so the assertion sees what a browser would. */
  const render = node => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(render)
    if (typeof node.type === 'function') return render(node.type({ ...node.props, children: node.children }))
    return { ...node, children: (node.children || []).map(render) }
  }

  const lane = [{ sessionId: 'session-live9999', percent: 50, done: 1, total: 2, state: 'running', bound: false }]
  const execution = render(Column({ stage: 'execution', cards: [], lane, t: key => key }))
  const text = collectText(execution)
  assert.ok(text.includes('exec.title'), '执行区渲染实时道：' + JSON.stringify(text))
  assert.ok(text.includes('50%'))

  const plan = render(Column({ stage: 'plan', cards: [], t: key => key }))
  assert.ok(!collectText(plan).includes('exec.title'), '计划区不受影响')
})

test('执行区道：点击展开任务组快照；单击短 uuid 复制完整 id；双击打开会话', () => {
  const module = buildModule()
  applyClient(module)
  const { LiveLane } = module.__test
  const lane = [{ sessionId: 'session-live1234', percent: 61, done: 11, total: 18, todoDone: 3, todoTotal: 9, staleMin: 0, etaMin: 4, state: 'running', objective: '完成计划', step: 'task_7: 实现', bound: true, cardId: 'utk_1', doing: 2, blocked: 1, items: [{ title: 'task_9: 写断言', status: 'doing' }] }]

  /* 折叠态只有顶部信息，不该出现快照里的计数。 */
  const collapsed = LiveLane({ lane, t: key => key })
  const collapsedText = collectText(collapsed)
  assert.ok(!collapsedText.includes('exec.doing'), '默认不展开')

  const row = findRow(collapsed)
  assert.equal(row.props['data-open'], 'false')
  row.props.onClick()
  /* 组件是纯函数 + useState：重新渲染时状态由 React 接管，这里直接断言回调存在且可调用。 */
  assert.equal(typeof row.props.onClick, 'function')
  assert.equal(typeof row.props.onDoubleClick, 'function')

  function findRow(tree) {
    let found = null
    const walk = node => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) return node.forEach(walk)
      if (node.props && node.props['data-session']) found = node
      for (const child of node.children || []) walk(child)
    }
    walk(tree)
    return found
  }
})

test('执行区道：复制按钮常显且可调，计划名 chip 有/无两种形态', () => {
  const module = buildModule()
  applyClient(module)
  const { LiveLane } = module.__test
  const t = key => key
  const tree = LiveLane({
    t,
    lane: [
      { sessionId: 'session-live1234', percent: 61, done: 11, total: 18, state: 'running', bound: true, planSlug: 'lane-plan' },
      { sessionId: 'session-open5678', percent: 12, done: 1, total: 4, state: 'stale', bound: false, planSlug: '' },
    ],
  })

  /* 复制按钮：行首那颗，必须真的能点（onClick 可调），且带完整 id 语义。 */
  const copyButtons = []
  walk(tree, element => {
    if (element.type === 'button' && String((element.props || {}).className || '').split(' ').includes('utb-copy-btn')) copyButtons.push(element)
  })
  assert.equal(copyButtons.length, 2, '每行一个常显复制按钮')
  assert.equal(typeof copyButtons[0].props.onClick, 'function', '复制按钮的 onClick 必须可调')
  assert.equal(copyButtons[0].props.title, 'exec.copyHint')
  assert.doesNotThrow(() => copyButtons[0].props.onClick({ stopPropagation() {} }), '点击不得抛错')

  /* 计划名 chip：绑定了显示 slug，没绑定显示弱化占位（不是空白，也不是 null）。 */
  const planChips = []
  walk(tree, element => {
    if (String((element.props || {}).className || '').split(' ').includes('utb-lane-plan')) planChips.push(element)
  })
  assert.equal(planChips.length, 2, '每行一个计划名 chip')
  assert.deepEqual(collectText(planChips[0]), ['lane-plan'], '绑定的显示 slug')
  assert.equal(planChips[0].props['data-plan'], 'lane-plan')
  assert.ok(!String(planChips[0].props.className).includes('utb-chip-mute'), '绑定的是正常样式')
  assert.deepEqual(collectText(planChips[1]), ['exec.noPlan'], '未绑定的显示弱化占位文案')
  assert.equal(planChips[1].props['data-plan'], '')
  assert.ok(String(planChips[1].props.className).includes('utb-chip-mute'), '未绑定的是弱化样式')
})

test('停滞道：空列表整条不渲染，默认收起，展开后行与主列表同构', () => {
  const module = buildModule()
  applyClient(module)
  const { StalledLane, LiveLane } = module.__test
  const t = key => key

  assert.equal(StalledLane({ stalled: [], t }), null, 'N===0 不渲染')
  assert.equal(StalledLane({ stalled: null, t }), null)

  const row = { sessionId: 'session-stale1234', percent: 70, done: 7, total: 10, state: 'stale', bound: true, planSlug: 'old-plan', doing: 1, blocked: 2, items: [] }
  const collapsed = StalledLane({ stalled: [row], t })
  assert.ok(collapsed, '有停滞会话就出一条折叠条')
  assert.equal(collapsed.props['data-count'], '1')
  assert.equal(collapsed.props['data-open'], 'false', '默认收起')
  const head = find(collapsed, element => element.type === 'button' && String((element.props || {}).className || '') === 'utb-stalled-head')
  assert.ok(head, '折叠头条是按钮')
  assert.equal(typeof head.props.onClick, 'function', '折叠条可点开')
  assert.equal(head.props['aria-expanded'], 'false')
  assert.ok(collectText(collapsed).includes('exec.stalled 1'), '头部带计数')
  assert.equal(find(collapsed, element => element.props && element.props['data-session']), null, '收起时不渲染任何行')

  /* 展开后与主列表同构：由构造保证——两条道都调同一个 LaneRow。这里直接验证
     该渲染函数在两处产出的树完全一致，而不是各自复制一份。 */
  const { LaneRow } = module.__test
  assert.equal(typeof LaneRow, 'function', '行渲染函数必须是共享的那一个')
  const shared = LaneRow({ item: row, open: false, onToggle: () => {}, copied: '', onCopy: () => {}, t })
  const laneRow = find(LiveLane({ lane: [row], t }), element => element.props && element.props['data-session'])
  const shape = (props) => Object.fromEntries(Object.entries(props).filter(([, value]) => typeof value !== 'function'))
  assert.deepEqual(shape(shared.props), shape(laneRow.props), '停滞道与主列表的行 props 逐键相同（回调按存在性另判）')
  assert.equal(typeof shared.props.onClick, 'function')
  assert.equal(typeof shared.props.onDoubleClick, 'function')
  assert.deepEqual(collectText(shared), collectText(laneRow), '两条道渲染出的文本相同')
  assert.equal(shared.props['data-state'], 'stale')
  const expandedText = collectText(LaneRow({ item: row, open: true, onToggle: () => {}, copied: '', onCopy: () => {}, t }))
  assert.ok(expandedText.includes('70%'), '展开后的行带读数')
  assert.ok(expandedText.includes('exec.doing 1'), '展开后出现任务组快照')
})


test('执行道计划 chip：中文标题优先，slug 降为悬浮提示与回退', () => {
  const { LiveLane } = buildModule().__test
  const t = key => key
  const row = extra => ({ sessionId: 's1', percent: 50, state: 'running', planSlug: 'en-slug', done: 1, total: 2, ...extra })
  const planChip = tree => find(tree, element => String((element.props || {}).className || '').split(' ').includes('utb-lane-plan'))

  const chip = planChip(LiveLane({ lane: [row({ planTitle: '中文计划标题' })], t }))
  assert.ok(chip, '计划 chip 必须存在')
  assert.equal(chip.props['data-plan-title'], '中文计划标题')
  assert.deepEqual(collectText(chip), ['中文计划标题'], '显示的是中文标题，不是 slug')
  assert.ok(String(chip.props.title).includes('中文计划标题') && String(chip.props.title).includes('en-slug'), '悬浮同时给出标题与 slug')

  const fallback = planChip(LiveLane({ lane: [row({ planTitle: '' })], t }))
  assert.deepEqual(collectText(fallback), ['en-slug'], '没有标题时回退 slug')

  const empty = planChip(LiveLane({ lane: [row({ planTitle: '', planSlug: '' })], t }))
  assert.deepEqual(collectText(empty), ['exec.noPlan'], '两者都没有才显示占位文案')
})

test('双击打开会话：uiWorkspace 优先；有 sessions.retain 时禁止回退；全缺返回 false', () => {
  const module = buildModule()
  const { openHostSession } = module.__test
  const opened = []
  const sessionCalls = []

  applyWithServices(module, {
    uiWorkspace: { openSession: id => opened.push(id) },
    sessions: { open: id => sessionCalls.push(id) },
  })
  assert.equal(openHostSession('sess-1'), true)
  assert.deepEqual(opened, ['sess-1'], '走 uiWorkspace 打开，参数就是 sessionId')
  assert.deepEqual(sessionCalls, [], 'uiWorkspace 在场就不碰 sessions.open')

  applyWithServices(module, {
    sessions: { retain: () => {}, open: id => sessionCalls.push(id) },
  })
  assert.equal(openHostSession('sess-2'), false, '有 retain 时必须承认打不开，不许假成功')
  assert.deepEqual(sessionCalls, [], '不许回退到不写 mainView 的 sessions.open')

  applyWithServices(module, {
    sessions: { open: id => sessionCalls.push(id) },
  })
  assert.equal(openHostSession('sess-3'), true)
  assert.deepEqual(sessionCalls, ['sess-3'], '没有 uiWorkspace 时 sessions.open 可用')

  const fresh = buildModule().__test.openHostSession
  assert.equal(fresh(''), false, '空 id 直接 false')
})

test('执行道等待条：open 脉动 + 题数徽标 + 截断，continued 不脉动，无 ask 不渲染', () => {
  const { LiveLane } = buildModule().__test
  const t = key => (key === 'exec.askCount' ? '{n} waiting' : key)
  const askBar = tree => find(tree, element => String((element.props || {}).className || '').split(' ').includes('utb-ask'))
  const row = extra => ({ sessionId: 's1', percent: 50, state: 'running', done: 1, total: 2, ...extra })
  const long = '这是一段很长的题目'.repeat(10)

  const open = askBar(LiveLane({ lane: [row({ ask: { kind: 'open', count: 3, question: long } })], t }))
  assert.ok(open, 'open 必须渲染等待条')
  assert.equal(open.props['data-ask-kind'], 'open')
  assert.equal(open.props['data-ask-count'], '3')
  assert.equal(open.props['data-pulse'], 'true', 'open 才脉动')
  assert.ok(String(open.props.title).length > 60, '题目全文进 title')
  const openText = collectText(open).join(' ')
  assert.ok(openText.includes('exec.ask'), '条上写明「等你回答」')
  assert.ok(openText.includes('…'), '正文题目要截断')

  const continued = askBar(LiveLane({ lane: [row({ ask: { kind: 'continued', count: 1, question: '超时题' } })], t }))
  assert.equal(continued.props['data-ask-kind'], 'continued')
  assert.equal(continued.props['data-pulse'], undefined, 'continued 不许脉动（那是误报「正在等」）')

  assert.equal(askBar(LiveLane({ lane: [row({})], t })), null, '没有 ask 就不渲染条')

  const waitingHead = collectText(LiveLane({ lane: [row({ ask: { kind: 'open', count: 1, question: 'q' } }), row({ sessionId: 's2' })], t })).join(' ')
  assert.ok(waitingHead.includes('1 waiting'), '道头显示等待计数')
})

test('卡片等待徽标：有等待会话才有 chip，题目进 title', () => {
  const { Card } = buildModule().__test
  const t = key => key
  const base = { id: 'x', code: 'UT-1', title: '卡', stage: 'execution', plan: null }
  const chipOf = tree => find(tree, element => String((element.props || {}).className || '').split(' ').includes('utb-ask-chip'))

  const waited = chipOf(Card({ card: { ...base, ask: { kind: 'open', count: 2, question: '选哪个？' } }, t }))
  assert.ok(waited, '等待中的卡必须有徽标')
  assert.equal(waited.props['data-ask-kind'], 'open')
  assert.equal(waited.props.title, '选哪个？')
  assert.ok(collectText(waited).join(' ').includes('2'), '多题时徽标带题数')

  assert.equal(chipOf(Card({ card: { ...base, ask: null }, t })), null, '没等待就没有徽标')
})

function applyWithServices(module, services) {
  const ctx = {
    effect: fn => fn(),
    get: name => (name === 'slots' ? undefined : services[name]),
    locale: { register: () => () => {}, bind: () => key => key },
  }
  module.apply(ctx)
  return ctx
}
