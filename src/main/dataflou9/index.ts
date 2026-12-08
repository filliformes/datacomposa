// datacomposa's seat on the dataflou mesh (core 9.3), in the main process. The node
// itself is dataflou's core behind its C interface (native/dataflou, addon.ts,
// node.ts); this file keeps its settings and identity (<userData>/dataflou-mesh.json,
// the sku kept from v0.6.7), builds its tree from the open session and the publish
// list (dcLayout / dcTree), keeps its wires (wires.ts : this computer's, and the
// session's), feeds it what the engine plays, hands the renderer what comes in (once
// a frame), and pushes a status for the dataflou section.
//
// Modelled on Palinopsia's src/main/dataflou/index.ts. Differences : the settings
// live here (not in the renderer), the values out come from the engine in this
// process, and the session's wires come with the session itself.

import { app, ipcMain, powerMonitor } from 'electron'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { hostname } from 'os'
import { join } from 'path'
import { primaryIPv4 } from './address'
import { dfAddonError, dfAddonVersion, loadDfAddon } from './addon'
import { DataflouNode } from './node'
import { Wires, nodeDir, type MappingScope } from './wires'
import { openVisualizer, stopVisualizer, visualizerAvailable, visualizerNodeChanged, visualizerSay } from './visualizer'
import {
  DF_DEFAULT_PUBLISH, DF_SELF, cleanPublish, cleanSessionWires, dcLayout, dcSeg, dcTree, dfPublished,
  type DcLayout, type DfConfig, type DfStatus, type DfSub, type DfType, type DfValue, type DfWireOpt
} from '@shared/dataflou'
import type { EngineState, Session } from '@shared/types'

/** What the engine hands over : an OSC argument as it was emitted. */
interface ArgLike {
  type: string
  value?: unknown
}

type Send = (channel: string, payload: unknown) => void
const log = (level: 'info' | 'warn', msg: string): void => (level === 'warn' ? console.warn(msg) : console.log(msg))

let send: Send = () => {}
let node: DataflouNode | null = null
let lastError: string | null = null
let session: Session | null = null
let layout: DcLayout | null = null
// what came in for the renderer, in order : values, triggers (times), how a
// destination stands; flushed once a frame
type In = { path: string; value: DfValue } | { path: string; fire: number } | { path: string; dest: string; live: number }
let inBuffer: In[] = []
let statusDirty = false
let lastStatusAt = 0
let publishedCount = 0
let watches: DfSub[] = []
// what our parameters stand at (a new node, or a new parameter, starts from it)
const values = new Map<string, DfValue>()
// what is waiting to be set on the node (the engine's emits, coalesced per frame)
let outBuffer: Record<string, DfValue> = {}
const lastOut = new Map<string, string>()
// when the mesh last played each of ours : the app's echo of it is not said back
// for a moment (a rounding off, as Palinopsia's ECHO_MS)
const inAt = new Map<string, number>()
const ECHO_MS = 300

// ── settings and identity ───────────────────────────────────────────────────
interface Stored extends DfConfig {
  sku: string
}
const NAME_MAX = 32
const base = (): string => {
  const d = join(app.getPath('userData'), 'dataflou')
  if (!existsSync(d)) mkdirSync(d, { recursive: true })
  return d
}
const configFile = (): string => join(app.getPath('userData'), 'dataflou-mesh.json')
/** At most `max` bytes of UTF-8, cut between characters (Palinopsia's fitUtf8). */
function fitUtf8(s: string, max: number): string {
  let out = ''
  let n = 0
  for (const ch of s) {
    n += Buffer.byteLength(ch)
    if (n > max) break
    out += ch
  }
  return out
}
// A name : 32 characters, and the module takes 64 bytes. A universe : 32 BYTES, the
// core's own limit (a longer one, an accent counting two, was refused by the module
// and the node never started : Palinopsia c5ab98b4).
const cleanLabel = (s: unknown, d: string): string =>
  (typeof s === 'string' ? fitUtf8([...s.trim().replace(/\s+/g, '-')].slice(0, NAME_MAX).join(''), 64) : '') || d
const cleanUniverse = (s: unknown): string => (typeof s === 'string' ? fitUtf8(s.replace(/[/\\:*?"<>|]/g, '').trim(), 32).trim() : '') || 'default'

function loadConfig(): Stored {
  const def: Stored = {
    enabled: false,
    label: `datacomposa-${dcSeg(hostname(), 'host').slice(0, 20)}`.slice(0, NAME_MAX),
    universe: 'default',
    publish: [...DF_DEFAULT_PUBLISH],
    sceneRecall: false,
    sku: randomUUID()
  }
  try {
    // (v0.6.7's file : enabled, label, universe, sku; the sku is kept so the mesh knows us)
    const raw = JSON.parse(readFileSync(configFile(), 'utf8')) as Partial<Stored>
    return {
      enabled: raw.enabled === true,
      label: cleanLabel(raw.label, def.label),
      universe: cleanUniverse(raw.universe),
      publish: raw.publish === undefined ? def.publish : cleanPublish(raw.publish),
      sceneRecall: raw.sceneRecall === true,
      sku: typeof raw.sku === 'string' && /^[0-9a-f-]{36}$/i.test(raw.sku) ? raw.sku.toLowerCase() : def.sku
    }
  } catch {
    saveConfig(def)
    return def
  }
}
function saveConfig(c: Stored): void {
  try {
    writeFileSync(configFile(), JSON.stringify(c, null, 2))
  } catch {
    /* read-only profile : the settings hold for this run */
  }
}
let stored: Stored | null = null
const cfg = (): Stored => (stored ??= loadConfig())
const publicConfig = (): DfConfig => {
  const { sku: _sku, ...c } = cfg()
  return c
}

/** Load the addon once. In dev getAppPath() is the project root; a packaged build
 *  unpacks it (asarUnpack). */
function addonThere(): boolean {
  const root = app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked')
  const was = dfAddonError()
  const ok = !!loadDfAddon(join(root, 'native', 'dataflou', 'build', 'Release', 'dataflou.node'))
  if (!ok && !was) log('warn', `[dataflou] unavailable : ${dfAddonError()}`)
  return ok
}

// ── wires ───────────────────────────────────────────────────────────────────
const wires = new Wires(base, () => cfg().sku, {
  log,
  // unwired, reshaped or moved on the mesh : the session's list follows (the renderer
  // keeps the session)
  sessionChanged: (list) => {
    send('dataflou:sessionWires', list)
    statusDirty = true
  },
  changed: () => {
    statusDirty = true
  },
  refreshTree: () => refreshTree('the session changed')
})

let visClients = 0

function status(): DfStatus {
  const elsewhere = new Map<string, number>()
  const here = cfg().universe
  for (const w of wires.sessionAll()) if (w.universe !== here) elsewhere.set(w.universe, (elsewhere.get(w.universe) ?? 0) + 1)
  const off: DfStatus = {
    config: publicConfig(),
    available: !dfAddonError(), running: false, error: dfAddonError() || lastError, core: dfAddonVersion()?.core ?? '', sku: cfg().sku, label: cfg().label, universe: here, address: '', tcpPort: 0,
    nodes: [], dests: {}, listeners: {}, refused: [], universes: [], discovery: 'ok', halted: false, presentation: false, rxPerSec: 0, txPerSec: 0,
    published: 0, parked: [], session: wires.sessionKeys(), silenced: [], sessionElsewhere: [...elsewhere].map(([universe, count]) => ({ universe, count })),
    visualizer: visClients, visualizerAvailable: visualizerAvailable()
  }
  const n = node
  if (!n) return off
  const nodes = n.nodes.map((x) => (x.local ? { ...x, subs: wires.subs() } : x))
  return {
    ...off, error: null, running: true, sku: n.sku(), address: n.address, tcpPort: n.port, nodes, dests: Object.fromEntries(n.dests),
    listeners: n.listeners, refused: n.refused, universes: n.universes, discovery: n.discovery, halted: n.halted, presentation: n.presentation,
    rxPerSec: n.rxPerSec, txPerSec: n.txPerSec, published: publishedCount, parked: wires.parked(), sessionPublished, silenced: wires.silenced()
  }
}

// ── the tree ────────────────────────────────────────────────────────────────
// What the open session's wires need on the mesh and this computer does not
// publish : on the tree only while that session is open, never written to the
// publish list (a session never makes this computer publish anything for good).
function sessionExtras(): string[] {
  const l = layout
  if (!l) return []
  const pub = new Set(cfg().publish)
  const out = new Set<string>()
  const add = (path: string): void => {
    const g = l.groupOf.get(path)
    if (g !== undefined && !dfPublished(pub, g, path)) out.add(path)
  }
  for (const w of wires.sessionHere()) {
    add(w.dest)
    if (w.sku === DF_SELF) add(w.path)
  }
  return [...out]
}
let sessionPublished: string[] = []
let treeSig = ''
const treeSigNow = (): string => JSON.stringify([cfg().publish, sessionExtras(), layout ? [...layout.nodes.entries()] : null])

function tree(): ReturnType<typeof dcTree> {
  treeSig = treeSigNow()
  if (!layout) return []
  sessionPublished = sessionExtras()
  const params = dcTree(layout, cfg().publish, sessionPublished)
  publishedCount = params.filter((p) => p.kind !== 'group').length
  return params
}

/** A new tree if what it is built from changed (the publish list, the session, its wires). */
function refreshTree(why: string): void {
  if (!node || treeSigNow() === treeSig) return
  void node.setParams(tree(), values)
  wires.treeChanged()
  statusDirty = true
  log('info', `[dataflou] ${why} : ${publishedCount} parameters published (${sessionPublished.length} for the session only)`)
}

function pushStatus(): void {
  statusDirty = false
  lastStatusAt = Date.now()
  send('dataflou:status', status())
}

// One configure at a time (two overlapping would each start a node).
let configureOp: Promise<unknown> = Promise.resolve()
function configure(patch: Partial<DfConfig>): Promise<DfStatus> {
  const p = configureOp.then(() => configureNow(patch))
  configureOp = p.catch(() => undefined)
  return p
}

function drop(): void {
  wires.detach()
  node?.stop()
  node = null
}

let announced = ''

async function startNode(): Promise<void> {
  const c = cfg()
  lastError = null
  if (!addonThere()) return
  wires.setUniverse(c.universe)
  const n = new DataflouNode(
    { sku: c.sku, label: c.label, universe: c.universe, product: 'datacomposa', dir: nodeDir(base(), c.universe), params: tree() },
    {
      log: (m) => console.log(`[dataflou] ${m}`),
      onValues: (vs) => {
        const now = Date.now()
        for (const v of vs) {
          inAt.set(v.path, now)
          if (inBuffer.length < 4000) inBuffer.push({ path: v.path, value: v.value })
        }
      },
      onFire: (path, times) => {
        inBuffer.push({ path, fire: times })
      },
      onDest: (path, d) => {
        inBuffer.push({ path, dest: d.state, live: d.live })
        statusDirty = true
      },
      onLocate: (path, on) => {
        send('dataflou:locate', { path, on })
        visualizerSay({ type: 'locate', path, on })
      },
      onHalt: (on) => {
        log('info', `[dataflou] the mesh ${on ? 'is halted' : 'is no longer halted'}`)
        visualizerSay({ type: 'halt', on })
        statusDirty = true
      },
      onScene: (op, slot, state, skipped) => {
        log('info', `[dataflou] scene ${op} ${slot} : ${state}${skipped ? `, ${skipped} skipped` : ''}`)
        visualizerSay({ type: 'scene', op, slot, state, skipped })
        // (connections only, unless the section says datacomposa's scene follows)
        if (op === 'recall' && cfg().sceneRecall) send('dataflou:scene', slot)
      },
      onChange: () => {
        statusDirty = true
      },
      onWorld: (w) => wires.world(w.mine),
      onStopped: (why) => {
        lastError = why
        log('warn', `[dataflou] stopped : ${why}`)
        if (node === n) drop()
        statusDirty = true
      }
    }
  )
  try {
    node = n
    await n.start(values, (w) => wires.attach(n, c.universe, w.mine))
    if (node !== n) return
    n.setWatches(watches)
    visualizerNodeChanged()
    announced = await primaryIPv4()
    log('info', `[dataflou] on the mesh as ${c.label} (universe ${c.universe}), ${publishedCount} parameters published`)
  } catch (e) {
    lastError = (e as Error).message
    log('warn', `[dataflou] could not start : ${lastError}`)
    if (node === n) drop()
    else n.stop()
  }
}

async function configureNow(patch: Partial<DfConfig>): Promise<DfStatus> {
  const was = cfg()
  const next: Stored = {
    ...was,
    ...(patch.enabled !== undefined ? { enabled: !!patch.enabled } : {}),
    ...(patch.label !== undefined ? { label: cleanLabel(patch.label, was.label) } : {}),
    ...(patch.universe !== undefined ? { universe: cleanUniverse(patch.universe) } : {}),
    ...(patch.publish !== undefined ? { publish: cleanPublish(patch.publish) } : {}),
    ...(patch.sceneRecall !== undefined ? { sceneRecall: patch.sceneRecall === true } : {})
  }
  stored = next
  saveConfig(next)
  const same = was.enabled === next.enabled && was.label === next.label && was.universe === next.universe
  if (same && node) {
    // the publish list (or the scene option) only : a new tree, no new connection
    refreshTree('the publish list changed')
    pushStatus()
    return status()
  }
  if (same && !next.enabled) {
    pushStatus()
    return status()
  }
  drop()
  wires.setUniverse(next.universe)
  lastError = null
  if (next.enabled) await startNode()
  else addonThere()
  pushStatus()
  return status()
}

/** The node again, where the network is now (a wake, an address that changed). */
function restart(why: string): void {
  configureOp = configureOp
    .then(async () => {
      if (!node || !cfg().enabled) return
      log('info', `[dataflou] ${why} : on the mesh again`)
      drop()
      await startNode()
      pushStatus()
    })
    .catch(() => undefined)
}

// ── what the app plays, for the mesh ────────────────────────────────────────
function out(path: string, v: DfValue, again = false): void {
  values.set(path, v)
  if (!node) return
  // the mesh is playing this one now : it says it itself
  if (Date.now() - (inAt.get(path) ?? 0) < ECHO_MS) return
  const k = Array.isArray(v) ? v.join() : String(v)
  // (again : a scene played anew says its value anew, the same one too)
  if (lastOut.get(path) === k && !again) return
  lastOut.set(path, k)
  outBuffer[path] = v
}

function argNum(a: ArgLike | undefined): number | null {
  if (!a) return null
  if (a.type === 'T') return 1
  if (a.type === 'F') return 0
  const n = typeof a.value === 'number' ? a.value : Number(a.value)
  return Number.isFinite(n) ? n : null
}
function toValue(type: DfType, args: Array<ArgLike | undefined>, unit: boolean, min: number, max: number): DfValue | null {
  const num = (a: ArgLike | undefined): number | null => {
    const n = argNum(a)
    return n === null ? null : unit ? min + n * (max - min) : n
  }
  switch (type) {
    case 'number': {
      return num(args[0])
    }
    case 'v2':
    case 'v3':
    case 'v4':
    case 'array': {
      const len = type === 'array' ? args.length : Number(type[1])
      const v: number[] = []
      for (let i = 0; i < len; i++) v.push(num(args[i]) ?? 0)
      return v
    }
    case 'bool': {
      const a = args[0]
      if (!a) return null
      return a.type === 'T' || (a.type !== 'F' && !!a.value && a.value !== '0' && a.value !== 'false')
    }
    case 'string':
      return args[0] ? String(args[0].value).slice(0, 255) : null
  }
  return null
}

/** A Parameter row emitted (the engine's hook). `fresh` : its first value since
 *  its cell (re)triggered. */
export function dataflouTrackOutput(trackId: string, args: ArgLike[], scaleToUnit: boolean, fresh = false): void {
  const b = layout?.tracks.get(trackId)
  if (!b) return
  const picked = b.editable && args.length > Math.max(...b.editable, -1) ? b.editable.map((i) => args[i]) : args
  if (b.path && b.type) {
    const v = toValue(b.type, picked, scaleToUnit, b.min, b.max)
    if (v !== null) out(b.path, v, fresh)
    return
  }
  b.split?.forEach((c, i) => {
    const v = toValue(c.type, [picked[i]], scaleToUnit && c.type === 'number', b.min, b.max)
    if (v !== null) out(c.path, v, fresh)
  })
}

let lastSceneId: string | null | undefined
/** The engine's state (the playing scene). */
export function dataflouEngineState(st: EngineState): void {
  const id = st.activeSceneId
  if (id === lastSceneId) return
  lastSceneId = id
  const sc = id ? session?.scenes.find((x) => x.id === id) : undefined
  out('transport/scene', sc?.name ?? '')
  out('transport/playing', !!id)
}

/** A Meta knob moved (in the app). */
export function dataflouMetaValue(index: number, value: number): void {
  const name = layout ? [...layout.knobs].find(([, i]) => i === index)?.[0] : undefined
  if (name && Number.isFinite(value)) out(name, Math.max(0, Math.min(1, value)))
}

/** The session, as the renderer pushes it (on every edit : cheap when nothing the
 *  tree reads changed). Its wires come with it. */
export function dataflouSession(s: Session): void {
  session = s
  const next = dcLayout(s)
  const sig = (l: DcLayout): string => JSON.stringify([...l.nodes.entries()])
  if (!layout || sig(layout) !== sig(next)) {
    layout = next
    lastSceneId = undefined
    refreshTree('the session changed')
  } else layout = next // (ids may have moved : the same paths)
  out('transport/bpm', s.globalBpm)
  s.metaController?.knobs.forEach((k, i) => dataflouMetaValue(i, k.value))
  if (wires.setSession(cleanSessionWires((s as Session & { dataflouWires?: unknown }).dataflouWires))) statusDirty = true
}

/** Leave the mesh (quitting). */
export function closeDataflou(): void {
  stopVisualizer()
  drop()
}

export function initDataflou(sendToRenderer: Send): void {
  send = sendToRenderer
  const str = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length > 0 && x.length < max
  ipcMain.handle('dataflou:configure', (_e, patch: Partial<DfConfig>) => configure(patch ?? {}).catch((e: Error) => ({ ...status(), error: e.message })))
  ipcMain.handle('dataflou:status', () => {
    addonThere()
    return status()
  })
  ipcMain.handle('dataflou:visualizer', (_e, open?: boolean) =>
    openVisualizer(
      () => node,
      (n) => {
        visClients = n
        statusDirty = true
      },
      open !== false,
      // the page moves the node to another universe
      (name) => void configure({ universe: name })
    )
  )
  ipcMain.handle('dataflou:bind', (_e, a: { destSku: string; destPath: string; srcSku: string; srcPath: string; on: boolean; scope?: MappingScope }) => {
    if (!node || !str(a?.destSku, 64) || !str(a.destPath, 256) || !str(a.srcSku, 64) || !str(a.srcPath, 256)) return false
    // a new wire into datacomposa saved with the session : straight into its list
    if (a.on && a.scope === 'session' && a.destSku === cfg().sku) return wires.addSession(a.destPath, a.srcSku, a.srcPath)
    return a.on ? node.connect(a.destSku, a.destPath, a.srcSku, a.srcPath) : node.disconnect(a.destSku, a.destPath, a.srcSku, a.srcPath)
  })
  ipcMain.handle('dataflou:wireScope', (_e, a: { dest?: unknown; sku?: unknown; path?: unknown; to?: unknown }) =>
    str(a?.dest, 256) && str(a.sku, 64) && str(a.path, 256) && (a.to === 'computer' || a.to === 'session' || a.to === null) ? wires.move(a.dest, a.sku, a.path, a.to) : false
  )
  ipcMain.handle('dataflou:io', async () => (node ? [await node.io()] : []))
  // the outside values watched in the data view (the renderer keeps the list)
  ipcMain.on('dataflou:watch', (_e, list: unknown) => {
    if (!Array.isArray(list)) return
    watches = list
      .filter((m): m is DfSub => !!m && str(m.sku, 64) && str(m.path, 256))
      .slice(0, 64)
      .map((m) => ({ sku: m.sku, path: m.path }))
    node?.setWatches(watches)
  })
  ipcMain.handle('dataflou:wireOpt', (_e, a: { dest?: unknown; sku?: unknown; path?: unknown; opt?: unknown }) =>
    str(a?.dest, 256) && str(a.sku, 64) && str(a.path, 256) ? wires.setOpt(a.dest, a.sku, a.path, (a.opt ?? null) as DfWireOpt | null) : false
  )
  ipcMain.handle('dataflou:forget', (_e, s: unknown) => {
    if (str(s, 64)) node?.forget(s)
    return true
  })
  ipcMain.handle('dataflou:locate', (_e, a: { sku?: unknown; path?: unknown }) => (node && str(a?.sku, 64) && str(a.path, 256) ? node.locate(a.sku, a.path, 1500) : false))
  ipcMain.on('dataflou:identify', () => node?.identify())
  ipcMain.on('dataflou:halt', (_e, on: unknown) => node?.halt(on === true))
  // learn from the mesh : start, peek (the value that moved the most), stop
  ipcMain.handle('dataflou:learn', (_e, op: unknown) => {
    if (!node) return null
    if (op === 'start') node.learnStart()
    else if (op === 'stop') node.learnStop()
    else if (op === 'peek') return node.learnPeek()
    return null
  })
  // Back from sleep, or the network changed under us.
  powerMonitor.on('resume', () => restart('the computer woke up'))
  let addrBusy = false
  const watch = setInterval(() => {
    if (!node || addrBusy || !announced) return
    addrBusy = true
    void primaryIPv4()
      .then((a) => {
        if (node && a !== announced) restart(`the network changed (${a})`)
      })
      .finally(() => {
        addrBusy = false
      })
  }, 10_000)
  // Once a frame : what came in to the renderer, what the app played to the node;
  // the status at most 4 times a second, and once a second while running.
  const t = setInterval(() => {
    if (inBuffer.length) {
      const batch = inBuffer
      inBuffer = []
      send('dataflou:in', batch)
    }
    if (node && Object.keys(outBuffer).length) {
      const batch = outBuffer
      outBuffer = {}
      node.setValues(batch)
    } else outBuffer = {}
    const now = Date.now()
    if ((statusDirty && now - lastStatusAt > 250) || (node && now - lastStatusAt > 1000)) pushStatus()
  }, 16)
  app.on('will-quit', () => {
    clearInterval(watch)
    clearInterval(t)
    closeDataflou()
  })
  // On at launch when it was on last time.
  if (cfg().enabled) void configure({})
}
