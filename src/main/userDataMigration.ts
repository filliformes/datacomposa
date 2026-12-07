// datacomposa was called dataFLOU_compositor until v0.7. Electron names the
// settings folder after the package (`<appData>/datacomposa` now,
// `<appData>/dataflou-compositor` before), so the first launch under the new
// name would start with no theme, layout, libraries, autosaves or mesh
// identity. This copies the old folder's contents in, once, before anything
// else reads the folder (index.ts imports this module first).
//
// The old folder is left as it was: an older version still finds its own
// settings. Chromium's caches are not copied (they rebuild). A file already in
// the new folder is never overwritten, so a copy cut short (the old app still
// running and holding a file) is completed on the next launch.

import { app } from 'electron'
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'fs'
import { basename, join } from 'path'

const OLD_NAME = 'dataflou-compositor'
const MARKER = 'migrated-from-dataflou-compositor.json'
const SKIP = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Shared Dictionary',
  'Crashpad',
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
  '.running'
])

function migrate(): void {
  const dest = app.getPath('userData')
  // Only the app's own default folder: a test copy or a folder set on the
  // command line is left alone.
  if (basename(dest) !== app.getName()) return
  if (existsSync(join(dest, MARKER))) return
  const src = join(app.getPath('appData'), OLD_NAME)
  if (src === dest || !existsSync(src)) return
  mkdirSync(dest, { recursive: true })
  const copied: string[] = []
  const failed: string[] = []
  for (const entry of readdirSync(src)) {
    if (SKIP.has(entry)) continue
    try {
      cpSync(join(src, entry), join(dest, entry), { recursive: true, force: false, errorOnExist: false })
      copied.push(entry)
    } catch (e) {
      failed.push(`${entry}: ${(e as Error).message}`)
    }
  }
  if (failed.length) {
    console.warn('[userData] copied from', src, 'with errors (retried next launch):', failed)
    return
  }
  try {
    writeFileSync(join(dest, MARKER), JSON.stringify({ from: src, at: new Date().toISOString(), copied }, null, 2))
  } catch {
    /* the copy is done; it will be checked again next time */
  }
  console.log('[userData] settings copied from', src)
}

try {
  migrate()
} catch (e) {
  console.warn('[userData] migration skipped:', (e as Error).message)
}
