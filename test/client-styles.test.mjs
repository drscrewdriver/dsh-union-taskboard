import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as esbuild from 'esbuild'

/**
 * Parity gate: the extracted `src/client/styles.ts` must carry the exact stylesheet
 * the legacy `client.js` shipped. Both strings are compared verbatim, so neither
 * side can drift silently while the panel is still served from the old file.
 */
function legacyCss() {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const start = source.indexOf('const CSS = [')
  const end = source.indexOf("].join('')", start)
  assert.ok(start >= 0 && end > start, 'client.js 里找不到 CSS 数组')
  const literal = source.slice(start + 'const CSS = '.length, end + 1)
  const sandbox = {}
  const css = vm.runInNewContext(`${literal}.join('')`, sandbox)
  assert.equal(typeof css, 'string')
  assert.ok(css.length > 1000, 'legacy CSS 意外地短')
  return css
}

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

test('styles.ts 与 client.js 的 CSS 完全一致（切分不是重写）', async () => {
  const leg = legacyCss()
  const typed = await typedCss()
  assert.equal(typed, leg)
})
