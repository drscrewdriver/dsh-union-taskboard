#!/usr/bin/env node
/** Fail when any shipped source file exceeds the 1000-line budget. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIMIT = 1000
const SKIP = new Set(['node_modules', '.git', '.tmp', 'coverage', 'lib'])
const EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.json', '.yml'])

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (EXTENSIONS.has(path.extname(entry.name))) out.push(full)
  }
}

const files = []
walk(ROOT, files)
const offenders = []
let longest = { file: '', lines: 0 }
for (const file of files) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').length
  if (lines > longest.lines) longest = { file, lines }
  if (lines > LIMIT) offenders.push({ file: path.relative(ROOT, file), lines })
}
if (offenders.length > 0) {
  for (const offender of offenders) console.error(`OVER LIMIT ${offender.lines}: ${offender.file}`)
  process.exit(1)
}
console.log(`file-size ok: ${files.length} files, longest ${longest.lines} lines (${path.relative(ROOT, longest.file)}), limit ${LIMIT}`)
