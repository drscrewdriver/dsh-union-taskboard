import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { callRoute, mockHost, planMarkdown, tempDir } from './lib/harness.mjs'

const entry = await import('../index.js')

test('入口导出 name / inject / Config / apply', () => {
  assert.equal(entry.name, 'dsh-union-taskboard')
  assert.deepEqual(entry.inject, ['tools', 'webServer', 'agents'])
  assert.equal(typeof entry.apply, 'function')
  assert.ok(entry.Config, '缺少设置卡指南针 Config')
})

test('apply 注册 9 条路由 + 6 个工具，scanOnOpen 导入计划卡，dispose 后清空', async () => {
  const dataDir = tempDir('utb-apply-')
  const workspace = tempDir('utb-ws-')
  try {
    const planRoot = path.join(workspace, '.agents', 'plans', 'alpha')
    fs.mkdirSync(planRoot, { recursive: true })
    fs.writeFileSync(path.join(planRoot, 'tasks.md'), planMarkdown({ total: 2, done: 1 }), 'utf8')
    fs.writeFileSync(path.join(planRoot, 'spec.md'), '# Spec: Alpha 规格\n', 'utf8')

    const host = mockHost({ agents: [{ session: { header: { cwd: workspace } } }] })
    await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: true })

    assert.equal(host.webServer.routes.size, 9)
    const registeredNames = host.tools.registered.map(tool => tool.definition.name).sort()
    assert.deepEqual(registeredNames, ['union_taskboard_create', 'union_taskboard_get', 'union_taskboard_link', 'union_taskboard_list', 'union_taskboard_update', 'union_taskboard_watch'])

    // The manifest's declared tool list must equal what actually registers,
    // otherwise the plugin page advertises tools the model cannot call.
    const manifest = JSON.parse(fs.readFileSync(new URL('../dsh.plugin.json', import.meta.url), 'utf8'))
    assert.deepEqual([...manifest.contributes.tools].sort(), registeredNames)
    assert.equal(manifest.id, 'dsh-external/dsh-union-taskboard')

    const state = await callRoute(host.webServer, '/union-taskboard/state')
    assert.equal(state.status, 200)
    const body = state.json()
    assert.equal(body.tasks.length, 1)
    assert.equal(body.tasks[0].stage, 'plan')
    assert.equal(body.tasks[0].plan.tasksDone, 1)
    assert.equal(body.tasks[0].plan.tasksTotal, 2)
    assert.equal(body.plans.plans, 1)
    assert.equal(body.capability.sqlite.ok, true)

    const listTool = host.tools.registered.find(tool => tool.definition.name === 'union_taskboard_list')
    const listed = await listTool.definition.execute({ stage: 'plan' })
    assert.equal(listed.ok, true)
    assert.equal(listed.tasks.length, 1)
    assert.equal(listed.tasks[0].code, 'UT-1')

    const getTool = host.tools.registered.find(tool => tool.definition.name === 'union_taskboard_get')
    const fetched = await getTool.definition.execute({ id: 'UT-1' })
    assert.equal(fetched.ok, true)
    assert.equal(fetched.task.title, 'Alpha 规格')
    assert.deepEqual(fetched.task.bindings, [])

    host.disposeAll()
    assert.equal(host.webServer.routes.size, 0)
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true })
    fs.rmSync(workspace, { recursive: true, force: true })
  }
})

test('SQLite 打不开时降级：路由 503、工具返回 SQLITE_UNAVAILABLE', async () => {
  const host = mockHost({ agents: [] })
  const holder = tempDir('utb-bogus-')
  // A regular file where the parent directory should be: openDb() must fail and
  // the board must degrade instead of throwing out of apply().
  const blocker = path.join(holder, 'blocker')
  fs.writeFileSync(blocker, 'not-a-directory')
  const bogusPath = path.join(blocker, 'board.sqlite')
  try {
    await entry.apply(host.ctx, { dbPath: bogusPath, scanOnOpen: false })
    const state = await callRoute(host.webServer, '/union-taskboard/state')
    assert.equal(state.status, 503)
    assert.equal(state.json().error.code, 'SQLITE_UNAVAILABLE')
    const listTool = host.tools.registered.find(tool => tool.definition.name === 'union_taskboard_list')
    const listed = await listTool.definition.execute({})
    assert.equal(listed.ok, false)
    assert.equal(listed.error.code, 'SQLITE_UNAVAILABLE')
  } finally {
    host.disposeAll()
    fs.rmSync(holder, { recursive: true, force: true })
  }
})

test('工具的 when 谓词：子代理只见 list/get，谓词异常时 fail-open', async () => {
  const { toolWhen } = await import('../src/tools.js')
  const subagent = { agent: { session: { header: { origin: 'subagent' } } } }
  assert.equal(toolWhen('list')(subagent), true)
  assert.equal(toolWhen('get')(subagent), true)
  assert.equal(toolWhen('create')(subagent), false)
  const hostile = { get agent() { throw new Error('boom') } }
  assert.equal(toolWhen('create')(hostile), true)
})
