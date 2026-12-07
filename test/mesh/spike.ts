// Phase 1 of docs/mesh-core9-plan.md : datacomposa as a dataflou 9.3 node, through
// the addon copied from Palinopsia (native/dataflou), next to Alex's dataflou-node
// 9.3 and a second addon node (a stand-in for Palinopsia : the same module). A
// private universe; run.mjs bundles and runs this file.

import { spawn, type ChildProcess } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DfNative, dfAddonError, dfAddonVersion, loadDfAddon, type DfEvent } from '../../src/main/dataflou9/addon'
import { dfTreeJson, type DfParam, type DfValue } from '../../src/shared/dataflou'

if (!loadDfAddon(process.env.DF_ADDON!)) {
  console.error('no module : ' + dfAddonError())
  process.exit(1)
}
setInterval(() => {}, 1000) // (the module never holds the process alive)

const UNI = `dcomp-spike-${process.pid}`
const BASE = mkdtempSync(join(tmpdir(), 'dcomp-spike-'))
const DFNODE = process.env.DFNODE!
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean | Promise<boolean>, ms = 10000): Promise<boolean> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await f()) return true
    await wait(25)
  }
  return false
}
let passed = 0
const failed: string[] = []
function ok(name: string, cond: unknown, detail: unknown = ''): void {
  if (cond) passed++
  else failed.push(name)
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? ` : ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
}

const P = (path: string, p: Partial<DfParam>): DfParam => ({
  path, kind: 'param', type: 'number', mode: 'discrete', flow: 'source', access: 'readwrite', rate: 0,
  min: 0, max: 1, init: 0, unit: '', label: path, desc: '', nature: 'lin', topology: 'span', ...p
})
const G = (path: string, label = path): DfParam => P(path, { kind: 'group', label })

// datacomposa's tree, shaped like v0.6.7's (transport, Meta knobs, instruments, scenes)
// with the 9.3 kinds : triggers for GO / Stop / a scene, an array for a 9-axis sensor.
const COMP_TREE: DfParam[] = [
  G('transport', 'Transport'),
  P('transport/go', { type: 'trigger', flow: 'destination', label: 'GO' }),
  P('transport/stop', { type: 'trigger', flow: 'destination', label: 'Stop' }),
  P('transport/playing', { type: 'bool', access: 'read', label: 'Playing' }),
  P('transport/bpm', { min: 20, max: 300, init: 120, access: 'read', label: 'BPM', unit: 'bpm' }),
  G('meta', 'Meta knobs'),
  P('meta/A1', { flow: 'bidir', label: 'A1' }),
  G('instruments', 'Instruments'),
  G('instruments/imu', 'IMU'),
  P('instruments/imu/axes', { type: 'array', size: 9, mode: 'streaming', rate: 50, access: 'read', min: -1, max: 1, label: '9 axes' }),
  G('scenes', 'Scenes'),
  P('scenes/intro', { type: 'trigger', flow: 'destination', label: 'Intro' })
]
const COMP_TRIGGERS = ['transport/go', 'transport/stop', 'scenes/intro']
// what comes in : a trigger reports its firings only when watched too (as Palinopsia's)
const COMP_WATCH = ['meta/A1', ...COMP_TRIGGERS]

// Alex's dataflou-node : a config of its own (its --simulate moves its sources)
const PEER_SKU = '9d3c1f0e-0000-4000-8000-00000000df93'
const PEER_LABEL = 'df-node-peer'
const PEER_TREE: DfParam[] = [
  G('k', 'Peer'),
  P('k/lfo', { mode: 'streaming', rate: 30, label: 'LFO' }),
  P('k/level', { flow: 'destination', max: 100, label: 'Level' }),
  P('k/hit', { type: 'trigger', flow: 'destination', label: 'Hit' }),
  P('k/bands', { type: 'array', size: 9, flow: 'destination', min: -1, max: 1, label: 'Bands' })
]

class Node {
  n: DfNative
  got: DfEvent[] = []
  constructor(public label: string, public sku: string, public dir: string) {
    this.n = new DfNative((l) => {
      for (const e of l) {
        if (e.k !== 'log') this.got.push(e)
        else if (process.env.DF_LOG) console.log(`      ${this.label}: ${e.text}`)
      }
    })
  }
  async start(tree: DfParam[], triggers: string[], watch: string[]): Promise<number> {
    const port = await this.n.open({ name: this.label, sku: this.sku, product: 'datacomposa', universe: UNI, dir: this.dir, config: dfTreeJson(tree) })
    if (triggers.length) this.n.post('triggers', { s: triggers })
    if (watch.length) this.n.post('watch', { s: watch })
    this.n.go()
    return port
  }
  set(path: string, v: DfValue | null): void {
    this.n.post('set', { sets: [[path, v]] })
  }
  async world(): Promise<{ nodes: Array<{ sku: string; label?: string; online: boolean }> }> {
    return JSON.parse((await this.n.call<string>('world')) ?? '{"nodes":[]}')
  }
  async online(sku: string): Promise<boolean> {
    return (await this.world()).nodes.some((x) => x.sku === sku && x.online)
  }
  async params(sku: string): Promise<Map<string, DfValue>> {
    const r = await this.n.call<Record<string, Array<[string, DfValue]>>>('params', { s: [sku] })
    return new Map((r?.[sku] ?? []).map((x) => [x[0], x[1]]))
  }
  values(path: string): DfValue[] {
    return this.got.filter((e): e is Extract<DfEvent, { k: 'value' }> => e.k === 'value' && e.path === path).map((e) => e.value!)
  }
  fires(path: string): number {
    return this.got.reduce((n, e) => n + (e.k === 'fire' && e.path === path ? e.times : 0), 0)
  }
  stop(): void {
    this.n.close()
  }
}

let peer: ChildProcess | null = null
let peerOut = ''
function startPeer(): void {
  const cfg = JSON.parse(dfTreeJson(PEER_TREE))
  const file = join(BASE, 'peer.json')
  writeFileSync(file, JSON.stringify({ universe: UNI, identity: { sku: PEER_SKU, label: PEER_LABEL, product: 'dataflou-node', version: 1, state: 'active' }, ...cfg }, null, 2))
  peer = spawn(DFNODE, ['--config', file, '--storage', join(BASE, 'peer-store'), '--universe', UNI, '--simulate'], { stdio: ['pipe', 'pipe', 'pipe'] })
  peer.stdout!.on('data', (d) => (peerOut += d.toString()))
  peer.stderr!.on('data', (d) => (peerOut += d.toString()))
}
async function peerSays(cmd: string, expect: RegExp, ms = 6000): Promise<boolean> {
  // (asked again every 1.5 s : the first answer may come before it has met us)
  const from = peerOut.length
  let last = 0
  return until(() => {
    if (Date.now() - last > 1500) {
      last = Date.now()
      peer!.stdin!.write(cmd + '\n')
    }
    return expect.test(peerOut.slice(from))
  }, ms)
}

async function main(): Promise<void> {
  const v = dfAddonVersion()
  ok('the module : core 9.3, C API 0.6', v?.core === '9.3' && v.api.startsWith('0.6'), v)

  startPeer()
  const comp = new Node('datacomposa-spike', 'd0c0c0ab-5e00-4000-8000-0000000000c1', join(BASE, 'comp'))
  const opsia = new Node('opsia-standin', 'd0c0c0ab-5e00-4000-8000-0000000000c2', join(BASE, 'opsia'))
  const port = await comp.start(COMP_TREE, COMP_TRIGGERS, COMP_WATCH)
  ok('datacomposa node started', port > 0, `TCP ${port}`)
  await opsia.start([G('o'), P('o/x'), P('o/bands', { type: 'array', size: 9, flow: 'destination', min: -1, max: 1 })], [], ['o/bands'])
  // the other node reads live values of everyone's params, as a visualizer does
  opsia.n.post('monitor', { n: [1] })

  // ── meeting ──
  ok('datacomposa sees dataflou-node 9.3', await until(() => comp.online(PEER_SKU), 15000))
  const want = ['k/lfo', 'k/level', 'k/hit', 'k/bands']
  let peerParams = new Map<string, DfValue>()
  ok("dataflou-node's tree is readable", await until(async () => { peerParams = await comp.params(PEER_SKU); return want.every((p) => peerParams.has(p)) }, 8000), [...peerParams.keys()])
  // (dataflou-node's console is buffered on a pipe : its listing is read once it quits, at the end)
  peer!.stdin!.write('ls\n')
  ok('the second addon node sees datacomposa', await until(() => opsia.online(comp.sku), 15000))
  const compParams = await opsia.params(comp.sku)
  ok("datacomposa's tree as others read it", COMP_TREE.filter((p) => p.kind === 'param').every((p) => compParams.has(p.path)), [...compParams.keys()])

  // ── values in : a Meta knob listens to dataflou-node's LFO by name ──
  ok('listen meta/A1 <- df-node-peer k/lfo (by name)', await comp.n.call('listen', { s: ['meta/A1', PEER_LABEL, 'k/lfo'] }))
  ok('values from dataflou-node reach meta/A1', await until(() => new Set(comp.values('meta/A1').map(String)).size >= 3, 8000), comp.values('meta/A1').slice(-3))

  // ── values out : dataflou-node's destination wired to our BPM, from here ──
  ok('connect df-node-peer k/level <- transport/bpm (asked of it)', await comp.n.call('connect', { s: [PEER_SKU, 'k/level', comp.sku, 'transport/bpm'] }))
  comp.set('transport/bpm', 160)
  const lv = async (): Promise<number> => Number((await opsia.params(PEER_SKU)).get('k/level'))
  ok('BPM 160 arrives as k/level (range 20..300 -> 0..100)', await until(async () => Math.abs((await lv()) - 50) < 0.6, 8000), await lv())
  comp.set('transport/bpm', 300)
  ok('BPM 300 -> k/level 100', await until(async () => Math.abs((await lv()) - 100) < 0.6, 8000), await lv())

  // ── an array : the 9 axes into dataflou-node's 9 bands ──
  ok('connect df-node-peer k/bands <- instruments/imu/axes', await comp.n.call('connect', { s: [PEER_SKU, 'k/bands', comp.sku, 'instruments/imu/axes'] }))
  const axes = [0.1, -0.2, 0.3, -0.4, 0.5, -0.6, 0.7, -0.8, 0.9]
  comp.set('instruments/imu/axes', axes)
  // (a quick read of another node's array gives its length; its elements come as an array event)
  ok("dataflou-node's k/bands holds 9 elements", await until(async () => (await opsia.params(PEER_SKU)).get('k/bands') === 9, 8000))
  ok('the other node listens o/bands <- datacomposa 9 axes (by name)', await opsia.n.call('listen', { s: ['o/bands', 'datacomposa-spike', 'instruments/imu/axes'] }))
  const lastBands = (): number[] => (opsia.values('o/bands').slice(-1)[0] as number[]) ?? []
  await wait(300)
  comp.set('instruments/imu/axes', axes.map((x) => x / 2))
  await wait(100)
  comp.set('instruments/imu/axes', axes) // (a stream sends on change)
  ok('the array arrives whole', await until(() => { const b = lastBands(); return Array.isArray(b) && b.length === 9 && b.every((x, i) => Math.abs(x - axes[i]) < 1e-3) }, 8000), lastBands())

  // ── triggers : GO and a scene fired from another node, a hit fired at dataflou-node ──
  ok('fire datacomposa transport/go from the other node', await opsia.n.call('setRemote', { s: [comp.sku, 'transport/go', 'fire'] }))
  ok('GO fired once', await until(() => comp.fires('transport/go') === 1, 5000), comp.fires('transport/go'))
  await opsia.n.call('setRemote', { s: [comp.sku, 'scenes/intro', 'fire'] })
  await opsia.n.call('setRemote', { s: [comp.sku, 'scenes/intro', 'fire'] })
  ok('scene trigger fired twice, never doubled', await until(() => comp.fires('scenes/intro') === 2, 5000) && (await wait(400), comp.fires('scenes/intro') === 2), comp.fires('scenes/intro'))
  ok('Stop untouched', comp.fires('transport/stop') === 0)
  ok('fire dataflou-node k/hit from datacomposa (accepted)', await comp.n.call('setRemote', { s: [PEER_SKU, 'k/hit', 'fire'] }))

  // ── quits cleanly, comes back with its connections ──
  comp.stop()
  ok('datacomposa quits : seen absent', await until(async () => !(await opsia.online(comp.sku)), 12000))
  const comp2 = new Node('datacomposa-spike', comp.sku, comp.dir)
  await comp2.start(COMP_TREE, COMP_TRIGGERS, COMP_WATCH)
  ok('datacomposa restarts with the same sku : back on the mesh', await until(() => opsia.online(comp.sku), 15000))
  ok('its Meta knob listen came back by itself', await until(() => new Set(comp2.values('meta/A1').map(String)).size >= 3, 10000))
  comp2.set('transport/bpm', 20)
  ok("dataflou-node's connection to our BPM came back (k/level 0)", await until(async () => Math.abs(await lv()) < 0.6, 10000), await lv())

  comp2.stop()
  opsia.stop()
}

main()
  .catch((e) => ok('no exception', false, String((e as Error).stack ?? e)))
  .finally(async () => {
    if (peer) {
      const gone = new Promise<void>((r) => peer!.once('exit', () => r()))
      peer.stdin!.write('quit\n')
      await Promise.race([gone, wait(4000)])
      peer.kill()
      ok("dataflou-node listed datacomposa (its own 'ls', read after it quit)", /datacomposa-spike/.test(peerOut), peerOut.match(/.*datacomposa-spike.*/)?.[0]?.trim() ?? peerOut.slice(-400))
    }
    if (process.env.DF_KEEP) console.log('kept', BASE)
    else rmSync(BASE, { recursive: true, force: true })
    console.log(`\n${passed} passed, ${failed.length} failed${failed.length ? ' : ' + failed.join(' | ') : ''}`)
    if (failed.length && process.env.DF_PEER_LOG) console.log(peerOut.slice(-3000))
    process.exit(failed.length ? 1 : 0)
  })
