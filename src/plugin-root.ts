import fs from 'node:fs'
import path from 'node:path'

/** The file-existence probe the resolver uses (injectable for tests). */
export type ExistsFn = (target: string) => boolean

/**
 * Resolve the plugin package root from the directory of the running entry file.
 *
 * The entry lives at `<pkg>/index.js` while the sources are still hand-written
 * JS and at `<pkg>/lib/index.js` once tsc emits the build, so the same code
 * runs from two different depths. Rather than hard-code either, walk one level
 * up when the current directory is not a package root (no `dsh.plugin.json`).
 *
 * Resource paths such as `locale/` are resolved against the returned root, so a
 * wrong answer silently loses the language packs — assert it, do not eyeball it.
 *
 * @param dir - directory of the running entry file
 * @param exists - injectable file-existence probe
 * @returns the package root that holds `dsh.plugin.json`
 */
export function resolvePluginRoot(dir: string, exists: ExistsFn = (target: string) => fs.existsSync(target)): string {
  if (exists(path.join(dir, 'dsh.plugin.json'))) return dir
  const parent = path.resolve(dir, '..')
  if (exists(path.join(parent, 'dsh.plugin.json'))) return parent
  return dir
}
