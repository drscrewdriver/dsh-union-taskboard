import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as esbuild from 'esbuild'

/**
 * Frozen baseline gate: `test/fixtures/legacy-client-css.txt` is the stylesheet the
 * pre-0.14.0 `client.js` shipped. `src/client/styles.ts` must stay byte-identical
 * to it — the module split is a move, never a rewrite. The fixture is the snapshot;
 * deleting the legacy entry file does not weaken the assertion.
 */
const FIXTURE = new URL('./fixtures/legacy-client-css.txt', import.meta.url)

async function typedCss() {
  const tmpRoot = fileURLToPath(new URL('../.tmp', import.meta.url))
  fs.mkdirSync(tmpRoot, { recursive: true })
  const outdir = fs.mkdtempSync(path.join(tmpRoot, 'styles-'))
  const outfile = path.join(outdir, 'styles.mjs')
  await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/client/styles.ts', import.meta.url))],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2020',
    logLevel: 'warning',
  })
  const module = await import(pathToFileURL(outfile).href)
  return module.CSS
}

test('styles.ts 与冻结的 legacy CSS 基线完全一致（切分不是重写）', async () => {
  const legacy = fs.readFileSync(FIXTURE, 'utf8')
  assert.ok(legacy.length > 1000, 'legacy CSS 基线意外地短')
  assert.equal(await typedCss(), legacy)
})

test('抽屉布局：边界盒限宽高，正文滚动，底部操作区固定且可换行', async () => {
  const css = await typedCss()
  const rule = selector => {
    const start = css.indexOf(selector + '{')
    assert.ok(start >= 0, '缺少样式规则: ' + selector)
    const end = css.indexOf('}', start)
    return css.slice(start + selector.length + 1, end)
  }
  const drawer = rule('.utb-drawer')
  assert.match(drawer, /box-sizing:border-box/, '抽屉必须 border-box，否则 height:100% + padding 会溢出底部')
  assert.match(drawer, /height:100%/)
  assert.match(drawer, /overflow:hidden/, '抽屉本身不滚动，避免操作栏被滚出视口')
  assert.match(drawer, /display:flex/)
  assert.match(drawer, /flex-direction:column/)

  const scroll = rule('.utb-drawer-scroll')
  assert.match(scroll, /flex:1 1 auto/)
  assert.match(scroll, /min-height:0/, '滚动区必须允许在 flex 列里收缩')
  assert.match(scroll, /overflow:auto/)

  const foot = rule('.utb-drawer-foot')
  assert.match(foot, /flex:0 0 auto/, '底部操作区不可被压缩')
  assert.match(foot, /border-top:/)

  const actions = rule('.utb-drawer-actions')
  assert.match(actions, /display:flex/)
  assert.match(actions, /flex-wrap:wrap/)
})
