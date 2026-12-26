/** Client behaviours for the two-step human override, parked stalled lane and accept drawer. */
import test from 'node:test'
import assert from 'node:assert/strict'

function collectText(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { node.forEach(child => collectText(child, out)); return out }
  if (typeof node !== 'object') return out
  for (const child of node.children || []) collectText(child, out)
  return out
}

const loads = []
globalThis.window = {
  __ModuleLoader__: { load: spec => loads.push(spec) },
  addEventListener() {},
  removeEventListener() {},
}
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ id: '', textContent: '' }),
  head: { appendChild() {} },
  documentElement: { lang: 'zh' },
}
const ReactStub = {
  createElement(type, props, ...children) {
    return { type, props: props || {}, children }
  },
  useState(initial) { return [initial, () => {}] },
  useEffect() {},
  useMemo(fn) { return fn() },
  useCallback(fn) { return fn },
  useRef(initial) { return { current: initial } },
}
await import('../lib/client.js')

function buildModule(ReactImpl = ReactStub) {
  const spec = loads[0]
  return spec.factory(name => {
    if (name === 'react') return ReactImpl
    throw new Error('unexpected require: ' + name)
  })
}

function applyClient(module) {
  const ctx = {
    effect(fn) { return fn() },
    get() { return undefined },
    locale: { register() { return () => {} }, bind() { return key => key } },
    slots: {
      inject(seat, register) { register(); return () => {} },
      register() { return () => {} },
    },
  }
  module.apply(ctx)
}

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

/** Minimal hook runtime that persists state between explicit renders. */
function statefulReact() {
  let states = []
  let cursor = 0
  const ReactImpl = {
    createElement: ReactStub.createElement,
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
    useEffect() {},
    useMemo: ReactStub.useMemo,
    useCallback: ReactStub.useCallback,
    useRef: ReactStub.useRef,
  }
  return {
    ReactImpl,
    render(Component, props) {
      cursor = 0
      return Component(props)
    },
  }
}

test('人工验收客户端：低进度 plan→done 与 parked→done 可提交，不再走 STAGE_SKIP', async () => {
  const module = buildModule()
  applyClient(module)
  const { attemptMove } = module.__test
  const calls = []
  const submit = async body => {
    calls.push(body)
    return { ok: true, task: { id: body.id } }
  }
  const lowPlan = { id: 'UT-1', stage: 'plan', plan: { ok: true, tasksTotal: 20, tasksDone: 4 } }
  const planned = await attemptMove({ card: lowPlan, toStage: 'done', confirm: '人工验收', submit })
  assert.equal(planned.ok, true, JSON.stringify(planned))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].to, 'done')
  assert.equal(calls[0].confirm, '人工验收')
  assert.equal(calls[0].override, false, '普通人工验收不伪装成 override')

  const parked = await attemptMove({ card: { ...lowPlan, id: 'UT-2', stage: 'parked' }, toStage: 'done', confirm: '人工确认', submit })
  assert.equal(parked.ok, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].to, 'done')

  const explicit = await attemptMove({ card: { ...lowPlan, id: 'UT-4', stage: 'execution' }, toStage: 'done', confirm: '人工二次确认', override: true, submit })
  assert.equal(explicit.ok, true)
  assert.equal(calls.length, 3)
  assert.equal(calls[2].override, true, '显式 override 仍照原样透传')

  const normal = await attemptMove({ card: { id: 'UT-3', stage: 'execution' }, toStage: 'done', confirm: '正常验收', submit })
  assert.equal(normal.ok, true)
  assert.equal(calls.length, 4)
  assert.equal(calls[3].override, false, '普通验收也必须明确传 false')
})

test('列归属：parked 的未完成停滞条渲染 utb-stalled；execution 即使收到已完成行也不渲染', () => {
  const module = buildModule()
  applyClient(module)
  const { Column } = module.__test
  const render = node => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(render)
    if (typeof node.type === 'function') return render(node.type({ ...node.props, children: node.children }))
    return { ...node, children: (node.children || []).map(render) }
  }
  const t = key => key
  const row = { sessionId: 'session-parked1234', percent: 70, done: 7, total: 10, state: 'stale', bound: false, planSlug: 'old-plan', items: [] }
  const parked = render(Column({ stage: 'parked', cards: [], stalled: [row], t }))
  assert.ok(find(parked, element => String((element.props || {}).className || '').split(' ').includes('utb-stalled')), '搁置区必须渲染停滞条')
  assert.equal(find(parked, element => String((element.props || {}).className || '').includes('utb-empty')), null, '有停滞条时不得再显示空态')

  const execution = render(Column({ stage: 'execution', cards: [], lane: [], stalled: [], t }))
  assert.equal(find(execution, element => String((element.props || {}).className || '').split(' ').includes('utb-stalled')), null, '执行区没有停滞条时不渲染')
  const completed = render(Column({ stage: 'execution', cards: [], lane: [], stalled: [{ ...row, state: 'finished' }], t }))
  assert.equal(find(completed, element => String((element.props || {}).className || '').split(' ').includes('utb-stalled')), null, '已完成会话不得在执行区停滞条渲染')
})

test('详情抽屉：人工验收先摘要再覆盖，空备注禁用最终按钮，取消不提交', () => {
  const runtime = statefulReact()
  const module = buildModule(runtime.ReactImpl)
  applyClient(module)
  const { Detail } = module.__test
  const t = key => key
  const base = { id: 'x', code: 'UT-9', title: '卡', revision: 1, stage: 'parked', plan: { ok: true, tasksTotal: 4, tasksDone: 2, checklistTotal: 3, checklistDone: 1 } }
  const accepted = []
  const props = { card: base, plans: [], sessions: [], events: [], t, onSave: () => {}, onAccept: (...args) => accepted.push(args) }
  let tree = runtime.render(Detail, props)
  let acceptButton = find(tree, element => element.type === 'button' && String((element.props || {}).className || '').split(' ').includes('utb-detail-accept'))
  assert.ok(acceptButton, 'parked 卡也必须有人工验收入口')
  const drawer = find(tree, element => (element.props || {}).className === 'utb-drawer')
  const scroll = find(drawer, element => (element.props || {}).className === 'utb-drawer-scroll')
  const foot = find(drawer, element => (element.props || {}).className === 'utb-drawer-foot')
  const actions = find(foot, element => (element.props || {}).className === 'utb-drawer-actions')
  assert.ok(scroll && foot && actions, '抽屉必须分离滚动区与固定底栏')
  assert.ok(find(actions, element => element === acceptButton), '人工验收按钮固定在底栏操作行')
  assert.equal(find(scroll, element => element === acceptButton), null, '人工验收按钮不随正文滚动')
  assert.ok(find(actions, element => String((element.props || {}).className || '').includes('utb-detail-save')), '保存按钮同在底栏操作行')
  assert.ok(find(scroll, element => element.props && element.props.name === 'confirm'), '验收备注在滚动正文内')
  acceptButton.props.onClick()
  tree = runtime.render(Detail, props)
  assert.equal(accepted.length, 0, '第一次点击只进入确认，不调用 onAccept')
  let confirm = find(tree, element => String((element.props || {}).className || '').split(' ').includes('utb-accept-confirm'))
  assert.ok(confirm, '第一次点击后出现确认块')
  let confirmFoot = find(tree, element => (element.props || {}).className === 'utb-drawer-foot')
  let confirmScroll = find(tree, element => (element.props || {}).className === 'utb-drawer-scroll')
  assert.ok(find(confirmFoot, element => element === confirm), '第一遍确认块固定在底栏，不随正文滚走')
  assert.equal(find(confirmScroll, element => element === confirm), null, '确认块不进入滚动正文')
  assert.equal(confirm.props['data-step'], '1')
  let confirmText = collectText(confirm).join(' ')
  assert.ok(confirmText.includes('detail.acceptConfirm1'))
  assert.ok(confirmText.includes('2/4'), '第一遍显示任务进度: ' + confirmText)
  assert.ok(confirmText.includes('1/3'), '第一遍显示清单进度: ' + confirmText)
  let cont = find(confirm, element => element.type === 'button' && String((element.props || {}).className || '').includes('utb-accept-continue'))
  assert.ok(cont, '第一遍需要继续按钮')
  cont.props.onClick()
  tree = runtime.render(Detail, props)
  assert.equal(accepted.length, 0, '第一遍继续仍不提交')
  confirm = find(tree, element => String((element.props || {}).className || '').split(' ').includes('utb-accept-confirm'))
  confirmFoot = find(tree, element => (element.props || {}).className === 'utb-drawer-foot')
  assert.ok(find(confirmFoot, element => element === confirm), '第二遍确认块仍固定在底栏')
  assert.equal(confirm.props['data-step'], '2')
  confirmText = collectText(confirm).join(' ')
  assert.ok(confirmText.includes('detail.acceptConfirm2'))
  assert.ok(confirmText.includes('detail.confirmRequired'), '备注为空时提示')
  let finalButton = find(confirm, element => element.type === 'button' && String((element.props || {}).className || '').split(' ').includes('utb-detail-accept-final'))
  assert.equal(finalButton.props.disabled, true, '备注为空禁用最终按钮')
  finalButton.props.onClick()
  tree = runtime.render(Detail, props)
  assert.equal(accepted.length, 0, '空备注点击不提交')

  const noteField = find(tree, element => element.type === 'textarea' && element.props && element.props.name === 'confirm')
  noteField.props.onChange({ target: { value: '  人工确认：剩余项已知  ' } })
  tree = runtime.render(Detail, props)
  confirm = find(tree, element => String((element.props || {}).className || '').split(' ').includes('utb-accept-confirm'))
  finalButton = find(confirm, element => element.type === 'button' && String((element.props || {}).className || '').split(' ').includes('utb-detail-accept-final'))
  assert.equal(finalButton.props.disabled, false)
  finalButton.props.onClick()
  assert.equal(accepted.length, 1)
  assert.equal(accepted[0][0], base)
  assert.equal(accepted[0][1], '  人工确认：剩余项已知  ')
  assert.equal(accepted[0][2], true, '确认覆盖必须显式透传 override=true')
  tree = runtime.render(Detail, props)
  assert.equal(find(tree, element => String((element.props || {}).className || '').includes('utb-accept-confirm')), null, '提交后回到 step0')

  acceptButton = find(tree, element => element.type === 'button' && String((element.props || {}).className || '').split(' ').includes('utb-detail-accept'))
  acceptButton.props.onClick()
  tree = runtime.render(Detail, props)
  confirm = find(tree, element => String((element.props || {}).className || '').includes('utb-accept-confirm'))
  let cancel = find(confirm, element => element.type === 'button' && (element.props || {}).className === 'utb-btn')
  cancel.props.onClick()
  tree = runtime.render(Detail, props)
  assert.equal(find(tree, element => String((element.props || {}).className || '').includes('utb-accept-confirm')), null, '第一遍取消关闭确认')
  assert.equal(accepted.length, 1)

  acceptButton = find(tree, element => element.type === 'button' && String((element.props || {}).className || '').split(' ').includes('utb-detail-accept'))
  acceptButton.props.onClick()
  tree = runtime.render(Detail, props)
  confirm = find(tree, element => String((element.props || {}).className || '').includes('utb-accept-confirm'))
  cont = find(confirm, element => element.type === 'button' && String((element.props || {}).className || '').includes('utb-accept-continue'))
  cont.props.onClick()
  tree = runtime.render(Detail, props)
  confirm = find(tree, element => String((element.props || {}).className || '').includes('utb-accept-confirm'))
  cancel = find(confirm, element => element.type === 'button' && (element.props || {}).className === 'utb-btn')
  cancel.props.onClick()
  tree = runtime.render(Detail, props)
  assert.equal(find(tree, element => String((element.props || {}).className || '').includes('utb-accept-confirm')), null, '第二遍取消关闭确认')
  assert.equal(accepted.length, 1, '取消路径不调用 onAccept')

  tree = runtime.render(Detail, { ...props, card: { ...base, plan: null } })
  acceptButton = find(tree, element => element.type === 'button' && String((element.props || {}).className || '').split(' ').includes('utb-detail-accept'))
  acceptButton.props.onClick()
  tree = runtime.render(Detail, { ...props, card: { ...base, plan: null } })
  confirm = find(tree, element => String((element.props || {}).className || '').includes('utb-accept-confirm'))
  assert.ok(collectText(confirm).join(' ').includes('detail.acceptUnreadable'), '计划不可读显示未读取')

  const doneTree = runtime.render(Detail, { ...props, card: { ...base, stage: 'done' } })
  assert.equal(find(doneTree, element => element.props && element.props.name === 'confirm'), null, '已完成的卡不再显示备注位')
  assert.equal(find(doneTree, element => String((element.props || {}).className || '').split(' ').includes('utb-detail-accept')), null)
})
