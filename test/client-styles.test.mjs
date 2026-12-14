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
