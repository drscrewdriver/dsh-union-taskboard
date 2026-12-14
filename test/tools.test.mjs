import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { mockHost, tempDir } from './lib/harness.mjs'
import { hostSupportsWhen, publicToolName, TOOL_SUFFIXES } from '../lib/src/tools.js'

const entry = await import('../lib/index.js')

async function buildHost(config = {}) {
  const dataDir = tempDir('utb-tools-data-')
  const workspace = tempDir('utb-tools-ws-')
  const host = mockHost({ agents: [{ session: { header: { cwd: workspace } } }], hostShape: config.hostShape })
  await entry.apply(host.ctx, { dbPath: path.join(dataDir, 'board.sqlite'), scanOnOpen: false, ...config })
  return {
    host,
    cleanup() {
      host.disposeAll()
      fs.rmSync(dataDir, { recursive: true, force: true })
      fs.rmSync(workspace, { recursive: true, force: true })
    },
  }
}

function toolOf(host, suffix) {
  return host.tools.registered.find(item => item.definition.name === publicToolName(suffix))
}

test('hostSupportsWhen 不信 Function.length：0.2.2 宿主第二参带默认值仍是 when 线', () => {
  // 宿主原文 register(definition, options: ToolRegistrationOptions = {})：默认值让 length 恒为 1，
  // 与 0.2.1 的真·单参无法用 length 区分。判据是形参表 + include 缺席。
  const whenLine = {
    register(definition, registrationOptions = {}) {
      return () => {}
    },
  }
  assert.equal(whenLine.register.length, 1, '默认值把 length 压回 1')
  assert.equal(hostSupportsWhen(whenLine), true, '有第二个形参就是 0.2.2 线')
  assert.equal(hostSupportsWhen({ register(definition) {} }), false, '真·单参（0.2.1）不是 when 线')
  assert.equal(hostSupportsWhen({
    register(definition) {
      return () => {}
    },
    include() {},
  }), false, 'rc.1 有 include，when 已被删除')
})

test('工具面放出 6 个，名字全部来自 publicToolName', async () => {
  const built = await buildHost()
  try {
    const names = built.host.tools.registered.map(item => item.definition.name).sort()
    const expected = TOOL_SUFFIXES.map(suffix => publicToolName(suffix)).sort()
    assert.deepEqual(names, expected)
    assert.equal(names.length, 6)
  } finally {
    built.cleanup()
  }
})

test('子代理只见 list/get；谓词抛错时仍然注册（fail-open）', async () => {
  const built = await buildHost()
  try {
    const subagent = { agent: { session: { header: { origin: 'subagent' } } } }
    const visible = built.host.tools.registered
      .filter(item => item.registrationOptions.when(subagent))
      .map(item => item.definition.name)
      .sort()
    assert.deepEqual(visible, [publicToolName('get'), publicToolName('list')].sort())

    const hostile = { get agent() { throw new Error('boom') } }
    for (const item of built.host.tools.registered) {
      assert.equal(item.registrationOptions.when(hostile), true, item.definition.name + ' 谓词必须 fail-open')
    }
  } finally {
    built.cleanup()
  }
})

test('create 工具建卡落在概念区；update 工具补字段', async () => {
  const built = await buildHost()
  try {
    const create = toolOf(built.host, 'create').definition
    const created = await create.execute({ title: '工具建的卡' })
    assert.equal(created.ok, true)
    assert.equal(created.task.stage, 'requirements')

    const update = toolOf(built.host, 'update').definition
    const patched = await update.execute({ id: created.task.id, objective: '把写面补齐到可用' })
    assert.equal(patched.ok, true)
    assert.equal(patched.task.stage, 'requirements')
  } finally {
    built.cleanup()
  }
})

test('update 推进 done：手工卡 HUMAN_ONLY，被拒时返回 missing 且卡不动', async () => {
  const built = await buildHost()
  try {
    const create = toolOf(built.host, 'create').definition
    const update = toolOf(built.host, 'update').definition
    const created = await create.execute({ title: '手工卡', objective: '目标写清楚一点', requirements: '需求', acceptance: '验收' })
    const rejected = await update.execute({ id: created.task.id, stage: 'done' })
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error.code, 'HUMAN_ONLY')
    const get = toolOf(built.host, 'get').definition
    const after = await get.execute({ id: created.task.id })
    assert.equal(after.task.stage, 'requirements')
  } finally {
    built.cleanup()
  }
})

test('link 工具绑定/解绑会话；watch 工具超时即返回且只读', async () => {
  const built = await buildHost()
  try {
    const create = toolOf(built.host, 'create').definition
    const link = toolOf(built.host, 'link').definition
    const created = await create.execute({ title: '绑定卡' })
    const bound = await link.execute({ id: created.task.id, sessionId: 'sess-9', sessionTitle: '九号会话' })
    assert.equal(bound.ok, true)
    assert.equal(bound.bindings.length, 1)
    const unbound = await link.execute({ id: created.task.id, sessionId: 'sess-9', action: 'unbind' })
    assert.equal(unbound.removed, true)
    assert.equal(unbound.bindings.length, 0)

    const watch = toolOf(built.host, 'watch').definition
    const tick = await watch.execute({ cursor: 999_999, timeoutMs: 0 })
    assert.equal(tick.ok, true)
    assert.equal(tick.timedOut, true)
    assert.ok(Array.isArray(tick.events))
  } finally {
    built.cleanup()
  }
})

// --- registry 形状（0.2.3-alpha.3+：单参 register + include） -----------------
// 反向验证：把 createToolSink 的 registry 分支删掉 → 下面两条必红
// （工具会退回 legacy 全量可见，include 也不会被调用）。

test('registry 形状：6 个工具只进注册表，include 已接、宿主未被直接注册', async () => {
  const built = await buildHost({ hostShape: 'registry' })
  try {
    assert.equal(built.host.tools.registered.length, 0, 'registry 路不得直接向宿主注册')
    assert.ok(built.host.tools.included !== undefined, 'bind() 必须把注册表接进宿主作用域')
    assert.equal(built.host.tools.included.getAll().length, 6)
  } finally {
    built.cleanup()
  }
})

test('registry 形状：子代理经 agent/created 只收窄到 list/get', async () => {
  const built = await buildHost({ hostShape: 'registry' })
  try {
    const subagent = { session: { header: { origin: 'subagent' } } }
    built.host.emit('agent/created', { agent: subagent })
    const visible = built.host.tools.included.getAll(subagent).map(tool => tool.name).sort()
    assert.deepEqual(visible, [publicToolName('get'), publicToolName('list')].sort())

    const main = { session: { header: { origin: 'user' } } }
    built.host.emit('agent/created', { agent: main })
    assert.equal(built.host.tools.included.getAll(main).length, 6)
  } finally {
    built.cleanup()
  }
})

test('registry 形状：set() 抛错时该 agent 保持全量可见（fail-open），不抛回宿主', async () => {
  const built = await buildHost({ hostShape: 'registry' })
  try {
    // visibleNames() 读 header 时抛错 → 判定不出就该 fail-open 成全量，而不是收窄成空。
    const hostile = { get session() { throw new Error('boom') } }
    assert.doesNotThrow(() => built.host.emit('agent/created', { agent: hostile }))
    assert.equal(
      built.host.tools.included.getAll(hostile).length,
      6,
      'fail-open 必须是全量 6 个，不是 0 个（收窄失败不能变成"一个工具都没有"）',
    )
  } finally {
    built.cleanup()
  }
})
