import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { resolvePluginRoot } from '../lib/src/plugin-root.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')

test('a package root stays as given (source layout: entry at the root)', () => {
  assert.equal(resolvePluginRoot(REPO), REPO)
})

test('a build directory resolves to its package root (product layout: lib/)', () => {
  assert.equal(resolvePluginRoot(path.join(REPO, 'lib')), REPO)
})

test('the resolved root really holds the language packs', () => {
  const root = resolvePluginRoot(path.join(REPO, 'lib'))
  assert.ok(fs.existsSync(path.join(root, 'locale', 'zh.json')), 'locale/zh.json must sit under the resolved root')
  assert.ok(fs.existsSync(path.join(root, 'dsh.plugin.json')), 'dsh.plugin.json must sit under the resolved root')
})

test('an unrecognisable directory is returned unchanged instead of guessing upwards', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-root-'))
  try {
    assert.equal(resolvePluginRoot(dir), dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
