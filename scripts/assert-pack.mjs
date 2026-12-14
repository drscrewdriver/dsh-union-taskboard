#!/usr/bin/env node
/**
 * Fail when the packed tarball is missing any entry the host will load.
 *
 * `npm test` reads test files from the source tree, so a wrong `main` /
 * `exports` / `dsh.plugin.json` path stays green until an installation tries
 * to load it. This gate closes that hole by packing for real and asserting
 * every declared entry point is inside the tarball.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const fail = (msg) => {
  console.error(`assert-pack: ${msg}`)
  process.exit(1)
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, 'dsh.plugin.json'), 'utf8'))

/** Collect every path the host or an installer would resolve. */
const declared = []
const add = (label, value) => {
  if (typeof value !== 'string' || value.length === 0) fail(`${label} is not a path string`)
  declared.push({ label, rel: value.replace(/^\.\//, '') })
}

add('package.json#main', pkg.main)
if (pkg.exports && typeof pkg.exports === 'object') {
  for (const [key, value] of Object.entries(pkg.exports)) {
    if (typeof value === 'string') add(`package.json#exports["${key}"]`, value)
    else if (value && typeof value === 'object') {
      for (const [cond, target] of Object.entries(value)) {
        if (typeof target === 'string') add(`package.json#exports["${key}"].${cond}`, target)
      }
    }
  }
}
add('dsh.plugin.json#main', plugin.main)
if (plugin.client && typeof plugin.client.main === 'string') add('dsh.plugin.json#client.main', plugin.client.main)

// Declared entries must exist on disk before we even look at the tarball.
for (const { label, rel } of declared) {
  if (!fs.existsSync(path.join(ROOT, rel))) fail(`${label} points at "${rel}", which does not exist on disk`)
}

const pack = spawnSync('npm', ['pack', '--dry-run', '--json'], {
  cwd: ROOT,
  encoding: 'utf8',
  shell: process.platform === 'win32',
})
if (pack.status !== 0) fail(`npm pack --dry-run exited ${pack.status}: ${(pack.stderr || '').trim().split('\n').slice(-3).join(' ')}`)

let entries = []
try {
  entries = (JSON.parse(pack.stdout)[0]?.files || []).map((f) => f.path)
} catch {
  fail('could not parse npm pack --json output')
}
if (entries.length === 0) fail('the packed tarball lists no files')

const present = new Set(entries)
const missing = declared.filter(({ rel }) => !present.has(rel))
if (missing.length > 0) {
  for (const { label, rel } of missing) console.error(`assert-pack: MISSING ${rel}  (declared by ${label})`)
  fail(`${missing.length} declared entry file(s) are not in the tarball`)
}

// The manifest must ship, and the locale set must stay complete.
if (!present.has('dsh.plugin.json')) fail('dsh.plugin.json is not in the tarball')
const locales = entries.filter((e) => /^locale\/[^/]+\.json$/.test(e))
if (locales.length !== 10) fail(`expected 10 locale files, found ${locales.length}: ${locales.join(', ')}`)

console.log(`assert-pack ok: ${entries.length} files, ${declared.length} declared entries, ${locales.length} locales`)
for (const { label, rel } of declared) console.log(`  ${rel}  <- ${label}`)
