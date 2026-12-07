#!/usr/bin/env node
/** Assert every shipped dictionary has the same keys as zh and no empty value. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIR = path.join(ROOT, 'locale')
const files = fs.readdirSync(DIR).filter(name => name.endsWith('.json')).sort()
if (!files.includes('zh.json')) {
  console.error('locale/zh.json 缺失（真理源）')
  process.exit(1)
}
const zh = JSON.parse(fs.readFileSync(path.join(DIR, 'zh.json'), 'utf8'))
const zhKeys = Object.keys(zh).sort()
let failed = false
for (const name of files) {
  const dict = JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'))
  const keys = Object.keys(dict).sort()
  const missing = zhKeys.filter(key => !keys.includes(key))
  const extra = keys.filter(key => !zhKeys.includes(key))
  const empty = keys.filter(key => !String(dict[key] ?? '').trim())
  if (missing.length || extra.length || empty.length) {
    failed = true
    console.error(`${name}: missing=${missing.join(',') || '-'} extra=${extra.join(',') || '-'} empty=${empty.join(',') || '-'}`)
  }
}
if (failed) process.exit(1)
console.log(`locales ok: ${files.length} files × ${zhKeys.length} keys`)
