#!/usr/bin/env node
/**
 * Fail when a test or helper imports a module straight out of `src/`.
 *
 * Tests must read the built products under `lib/`, because that is what ships.
 * While the sources were still hand-written `.js` both trees resolved, so a
 * stray `../../src/db.js` stayed green — and only broke once that module became
 * `.ts` (0.9.0-rc.1). Catch it here instead of in a later phase.
 *
 * Reads are fine (a source-shape assertion may `readFileSync` a file); this gate
 * only looks at import/require specifiers.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEST_DIR = path.join(ROOT, 'test')

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.js')) out.push(full)
  }
}

const files = []
walk(TEST_DIR, files)

const offenders = []
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8')
  for (const match of text.matchAll(SPECIFIER)) {
    const specifier = match[1]
    if (!specifier.startsWith('.')) continue
    const resolved = path.resolve(path.dirname(file), specifier)
    const rel = path.relative(ROOT, resolved).replace(/\\/g, '/')
    // A relative path that lands in the source tree instead of the build tree.
    if (rel.startsWith('src/')) {
      offenders.push({ file: path.relative(ROOT, file).replace(/\\/g, '/'), specifier })
    }
  }
}

if (offenders.length > 0) {
  for (const { file, specifier } of offenders) {
    console.error(`test-import check: ${file} imports ${specifier} (source tree, not the build)` )
  }
  console.error(`test-import check: ${offenders.length} import(s) must point at lib/ instead of src/`)
  process.exit(1)
}

console.log(`test-import check ok: ${files.length} files, every relative import stays inside the build tree`)
