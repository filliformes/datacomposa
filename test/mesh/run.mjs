// npm run test:mesh
//
// Phase 1 of docs/mesh-core9-plan.md : datacomposa on dataflou 9.3 through the
// native addon (native/dataflou, built per checkout : see its README), next to
// Alex's dataflou-node 9.3. Bundles spike.ts with esbuild and runs it in Node.
//
//   DFNODE    dataflou-node(.exe) 9.3 (default : ../124_dataflou's Windows build)
//   DF_ADDON  the built module (default : native/dataflou/build/Release/dataflou.node)
//   DF_LOG=1  the nodes' own log lines; DF_PEER_LOG=1 dataflou-node's output on failure

import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..', '..')
const addon = process.env.DF_ADDON ?? path.join(repo, 'native', 'dataflou', 'build', 'Release', 'dataflou.node')
const exe = process.platform === 'win32' ? 'dataflou-node.exe' : 'dataflou-node'
const dfnode = process.env.DFNODE ?? path.resolve(repo, '..', '124_dataflou', 'windows', 'build', 'cmake', 'bin', exe)
for (const [what, p] of [['the addon (build it : native/dataflou/README.md)', addon], ['dataflou-node 9.3 (set DFNODE)', dfnode]]) {
  if (!existsSync(p)) {
    console.error(`missing ${what} : ${p}`)
    process.exit(1)
  }
}
const out = path.join(tmpdir(), `dcomp-mesh9-${process.pid}.cjs`)
await build({ entryPoints: [path.join(here, 'spike.ts')], outfile: out, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' })
spawn(process.execPath, [out], { stdio: 'inherit', env: { ...process.env, DF_ADDON: addon, DFNODE: dfnode } }).on('exit', (c) => process.exit(c ?? 1))
