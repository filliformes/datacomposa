// The dataflou bridge, renderer side (modelled on Palinopsia's src/renderer/src/dataflou.ts).
// The node lives in main (src/main/dataflou9); here :
//   · values arriving on our destinations play the app : a Meta knob takes the value
//     like a MIDI CC (store + smoother), with each wire's smoothing and glide back;
//     GO, Stop and each scene are triggers, fired once each;
//   · the node's status (the dataflou section) is kept here, outside the store;
//   · the session's wires go to main with the session (engine:updateSession), and come
//     back here when the mesh unwires or reshapes one;
//   · the outside values watched in the data view, kept on this computer.
// What the app plays OUT to the mesh is fed in main, from the engine.

import { useSyncExternalStore } from 'react'
import { useStore } from './store'
import { setKnobTarget } from './metaSmooth'
import { stopAllTransport } from './components/TransportBar'
import { dcLayout, dfPublished, type DcLayout, type DfConfig, type DfStatus, type DfValue, type DfWireOpt } from '@shared/dataflou'
import type { Session } from '@shared/types'

export type MappingScope = 'computer' | 'session'

const EMPTY: DfStatus = {
  config: { enabled: false, label: '', universe: 'default', publish: [] },
  available: true, running: false, error: null, core: '', sku: '', label: '', universe: '', address: '', tcpPort: 0,
  nodes: [], dests: {}, listeners: {}, refused: [], universes: [], discovery: 'ok', halted: false, presentation: false,
  rxPerSec: 0, txPerSec: 0, published: 0, parked: [], visualizer: 0, visualizerAvailable: false
}

let status: DfStatus = EMPTY
const listeners = new Set<() => void>()
const setStatus = (s: DfStatus): void => {
  status = s
  for (const l of listeners) l()
}
export const dataflouStatusNow = (): DfStatus => status

/** The node's status, for the dataflou section (re-renders on each push). */
export function useDataflouStatus(): DfStatus {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => status
  )
}

// ── a short line for the section (what a toast says in Palinopsia) ──
let notice: { text: string; warn: boolean; at: number } | null = null
const noticeListeners = new Set<() => void>()
export function dfNotify(text: string, warn = false): void {
  notice = { text, warn, at: Date.now() }
  noticeListeners.forEach((l) => l())
}
export function useDfNotice(): { text: string; warn: boolean; at: number } | null {
  return useSyncExternalStore(
    (cb) => {
      noticeListeners.add(cb)
      return () => noticeListeners.delete(cb)
    },
    () => notice
  )
}

// ── the session's tree (the same as main's : dcLayout of the same session) ──
let layoutOf: Session | null = null
let layoutNow: DcLayout | null = null
export function dfLayout(): DcLayout {
  const s = useStore.getState().session
  if (s !== layoutOf || !layoutNow) {
    layoutOf = s
    layoutNow = dcLayout(s)
  }
  return layoutNow
}

/** What last arrived on each destination. */
export const dfLastIn = new Map<string, { value: DfValue; at: number }>()
const lastPlayed = new Map<string, number>()

/** A trigger of ours fired (once each). */
function fire(path: string, times: number): void {
  dfLastIn.set(path, { value: true, at: performance.now() })
  const st = useStore.getState()
  for (let i = 0; i < times; i++) {
    if (path === 'transport/go') {
      if (st.armedSceneId) st.fireArmed()
    } else if (path === 'transport/stop') {
      void stopAllTransport('stop')
    } else {
      const id = dfLayout().scenes.get(path)
      if (id) st.triggerSceneWithMorph(id)
    }
  }
}

/** A Meta knob played by the mesh : the smoother at once (it drives the dial and the
 *  OSC out), the knob's stored position in the session at most 4 times a second. A
 *  mesh source streams continuously (an LFO at 30 Hz), and every session change sends
 *  the whole session to main : committing each value would send a large session
 *  dozens of times a second. */
const knobPending = new Map<number, number>()
let knobCommit = 0
function commitKnobs(): void {
  knobCommit = 0
  const st = useStore.getState()
  for (const [i, v] of knobPending) st.setMetaKnobValueFromMidi(i, v)
  knobPending.clear()
}
function setKnob(index: number, v: number): void {
  const knob = useStore.getState().session.metaController.knobs[index]
  if (!knob) return
  const x = Math.max(0, Math.min(1, v))
  setKnobTarget(index, x, knob.smoothMs)
  knobPending.set(index, x)
  if (!knobCommit) knobCommit = window.setTimeout(commitKnobs, 250)
}
function knobNow(index: number): number {
  const st = useStore.getState()
  return knobPending.get(index) ?? st.metaKnobDisplayValues[index] ?? st.session.metaController.knobs[index]?.value ?? 0
}

function play(path: string, value: DfValue): void {
  const n = typeof value === 'boolean' ? (value ? 1 : 0) : typeof value === 'number' ? value : Array.isArray(value) ? (value[0] ?? 0) : Number(value) || 0
  if (!Number.isFinite(n)) return
  const k = dfLayout().knobs.get(path)
  if (k === undefined) return
  dfLastIn.set(path, { value: n, at: performance.now() })
  const opt = wireOptOf(path)
  if (anims.get(path)?.kind === 'back') anims.delete(path) // (the source is here again)
  // smoothing : the value is a target the knob glides to (a slew)
  if (opt?.slewMs) {
    const a = anims.get(path)
    if (!a && lastPlayed.get(path) === n) return
    const from = a ? a.cur : lastPlayed.get(path) ?? knobNow(k)
    anims.set(path, { kind: 'slew', cur: from, to: n, ms: opt.slewMs, from, t0: performance.now(), knob: k })
    startAnims()
    return
  }
  const prev = lastPlayed.get(path)
  if (prev !== undefined && Math.abs(prev - n) < 1e-6) return
  lastPlayed.set(path, n)
  setKnob(k, n)
}

// ── a wire begins and ends : the mesh says so (bound, waiting, free) ──
const standing = new Map<string, string>()
const preOf = new Map<string, { v: number; at: number }>()
function stands(path: string, state: string): void {
  const was = standing.get(path) ?? 'free'
  standing.set(path, state)
  const k = dfLayout().knobs.get(path)
  if (k === undefined) return
  if (state === 'bound' && was !== 'bound' && was !== 'waiting') {
    if (anims.get(path)?.kind !== 'back' || !preOf.has(path)) preOf.set(path, { v: knobNow(k), at: performance.now() })
    return
  }
  if (state !== 'free' || was === 'free') return
  const pre = preOf.get(path)
  const opt = wireOptOf(path)
  if (opt?.onLoss !== 'return' || !pre || (dfLastIn.get(path)?.at ?? 0) < pre.at) return
  const cur = anims.get(path)?.cur ?? lastPlayed.get(path) ?? knobNow(k)
  anims.set(path, { kind: 'back', cur, to: pre.v, ms: (opt.returnSec ?? 2) * 1000, from: cur, t0: performance.now(), knob: k })
  startAnims()
}

// ── a wire's smoothing and its glide back : one loop, only while something glides ──
type Anim = { kind: 'slew' | 'back'; cur: number; to: number; ms: number; from: number; t0: number; knob: number }
const anims = new Map<string, Anim>()
let animTimer = 0
let lastAnim = 0

/** How the wires into a destination glide here : the longest smoothing of its wires,
 *  a glide back when any of them asks for one (over the longest time). */
function wireOptOf(path: string): DfWireOpt | undefined {
  const me = status.nodes.find((x) => x.local)
  let slewMs = 0, returnSec = 0, back = false
  for (const s of me?.subs[path] ?? []) {
    const o = s.opt
    if (!o) continue
    if (o.slewMs && o.slewMs > slewMs) slewMs = o.slewMs
    if (o.onLoss === 'return') {
      back = true
      returnSec = Math.max(returnSec, o.returnSec ?? 2)
    }
  }
  if (!slewMs && !back) return undefined
  return { ...(slewMs ? { slewMs } : {}), ...(back ? { onLoss: 'return' as const, returnSec } : {}) }
}
function startAnims(): void {
  if (animTimer) return
  lastAnim = performance.now()
  animTimer = window.setInterval(stepAnims, 16)
}
function stepAnims(): void {
  const now = performance.now()
  const dt = now - lastAnim
  lastAnim = now
  for (const [path, a] of anims) {
    let next: number
    if (a.kind === 'slew') {
      const k = 1 - Math.exp(-dt / Math.max(1, a.ms / 4))
      next = a.cur + (a.to - a.cur) * k
      if (Math.abs(a.to - next) < 1e-4 * (Math.abs(a.to) + 1)) next = a.to
    } else {
      const u = Math.min(1, (now - a.t0) / Math.max(1, a.ms))
      const e = u * u * (3 - 2 * u)
      next = u >= 1 ? a.to : a.from + (a.to - a.from) * e
    }
    a.cur = next
    lastPlayed.set(path, next)
    setKnob(a.knob, next)
    if (next === a.to) anims.delete(path)
  }
  if (!anims.size) {
    window.clearInterval(animTimer)
    animTimer = 0
  }
}

/** A short name for a mesh value : its group and its own name ("glove-l pitch"). */
export function meshName(path: string, label?: string): string {
  const segs = path.split('/')
  const leaf = label || segs[segs.length - 1]
  return (segs.length > 1 ? `${segs[segs.length - 2]} ${leaf}` : leaf).slice(0, 24)
}

/** The first Meta knob nobody uses (-1 : none) : no wire into it on the mesh, and
 *  not set up : still named "Knob N", with no destination or only the one every new
 *  knob comes with (127.0.0.1:9000 /meta/N, factory.ts makeMetaKnob). */
export function freeMetaKnob(): number {
  const s = useStore.getState()
  const me = status.nodes.find((x) => x.local)
  const l = dfLayout()
  return s.session.metaController.knobs.findIndex((k, i) => {
    const path = [...l.knobs].find(([, j]) => j === i)?.[0]
    if (path && me?.subs[path]?.length) return false
    if (k.name && k.name !== `Knob ${i + 1}`) return false
    const d = k.destinations
    return d.length === 0 || (d.length === 1 && d[0].destIp === '127.0.0.1' && d[0].destPort === 9000 && d[0].oscAddress === `/meta/${i + 1}`)
  })
}

/** Wire a mesh value to a free Meta knob, named after it. */
export async function wireToFreeMeta(src: { sku: string; path: string; label?: string }): Promise<number> {
  const k = freeMetaKnob()
  const name = meshName(src.path, src.label)
  if (k < 0) {
    dfNotify('All 32 Meta knobs are in use (renamed, given destinations, or wired) : free one first', true)
    return -1
  }
  const path = [...dfLayout().knobs].find(([, j]) => j === k)?.[0]
  if (!path) return -1
  const ok = await dataflouBind(status.sku, path, src.sku, src.path, true)
  if (!ok) {
    dfNotify('That node is not reachable now', true)
    return -1
  }
  useStore.getState().updateMetaKnob?.(k, { name })
  dfNotify(`${name} plays Meta knob ${path.slice(5)} : give the knob destinations in the Meta Controller`)
  return k
}

// ── learn from the mesh (Palinopsia's) : every remote value streams for a moment; the
// one that moves the most (a quarter of its range at least) is the answer ──
let learnOn: (() => void) | null = null
const learnListeners = new Set<() => void>()
let learnWhat = '' // which control is learning, '' : none
const setLearn = (w: string): void => {
  learnWhat = w
  learnListeners.forEach((l) => l())
}
export function useMeshLearning(): string {
  return useSyncExternalStore(
    (cb) => {
      learnListeners.add(cb)
      return () => learnListeners.delete(cb)
    },
    () => learnWhat
  )
}

/** Listen for the mesh value that moves (`who` : what is asking, for its button).
 *  Asked again by the same, or by another learn : stops. */
export async function learnFromMesh(who: string): Promise<{ sku: string; path: string; label: string; node: string } | null> {
  if (learnOn) {
    const same = learnWhat === who
    learnOn()
    if (same) return null
  }
  if (!status.running) {
    dfNotify('Join the dataflou mesh first', true)
    return null
  }
  setLearn(who)
  await window.api.dataflouLearn('start')
  return new Promise((resolve) => {
    let done = false
    const t0 = performance.now()
    const finish = (r: { sku: string; path: string; label: string; node: string } | null): void => {
      if (done) return
      done = true
      window.clearInterval(iv)
      learnOn = null
      setLearn('')
      void window.api.dataflouLearn('stop')
      resolve(r)
    }
    learnOn = () => finish(null)
    const iv = window.setInterval(() => {
      if (performance.now() - t0 > 20_000) {
        dfNotify('Nothing moved on the mesh : learn stopped', true)
        finish(null)
        return
      }
      void window.api.dataflouLearn('peek').then((r) => {
        if (r) finish(r)
      })
    }, 150)
  })
}

/** Learn a mesh control onto the first free Meta knob. */
export async function learnToFreeMeta(): Promise<void> {
  const r = await learnFromMesh('meta')
  if (r) await wireToFreeMeta({ sku: r.sku, path: r.path, label: r.label })
}

// ── watched outside values (◉ in the node list) : kept on this computer, per
// universe, sent to main whenever they change and when the node starts ──
type Watch = { sku: string; path: string }
const WATCH_KEY = 'datacomposa.dfWatch'
let watchAll: Record<string, Watch[]> = (() => {
  try {
    const j = JSON.parse(localStorage.getItem(WATCH_KEY) ?? '{}') as Record<string, Watch[]>
    return j && typeof j === 'object' ? j : {}
  } catch {
    return {}
  }
})()
const watchListeners = new Set<() => void>()
let watchVersion = 0
const universeNow = (): string => status.config.universe || 'default'
export function dfWatches(): Watch[] {
  return watchAll[universeNow()] ?? []
}
function sendWatches(): void {
  window.api.dataflouWatch(dfWatches())
}
export function toggleDfWatch(sku: string, path: string): void {
  const u = universeNow()
  const list = watchAll[u] ?? []
  const i = list.findIndex((w) => w.sku === sku && w.path === path)
  watchAll = { ...watchAll, [u]: i >= 0 ? list.filter((_, j) => j !== i) : [...list, { sku, path }].slice(-64) }
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(watchAll))
  } catch {
    /* storage blocked : this run only */
  }
  watchVersion++
  watchListeners.forEach((l) => l())
  sendWatches()
}
export function useDfWatches(): Watch[] {
  useSyncExternalStore(
    (cb) => {
      watchListeners.add(cb)
      return () => watchListeners.delete(cb)
    },
    () => watchVersion
  )
  return dfWatches()
}

// ── where a new wire into datacomposa goes : this computer, or the session ──
const SCOPE_KEY = 'datacomposa.dfScope'
let scope: MappingScope = (() => {
  try {
    return localStorage.getItem(SCOPE_KEY) === 'session' ? 'session' : 'computer'
  } catch {
    return 'computer'
  }
})()
const scopeListeners = new Set<() => void>()
export function setDfNewWireScope(s: MappingScope): void {
  scope = s
  try {
    localStorage.setItem(SCOPE_KEY, s)
  } catch {
    /* this run only */
  }
  scopeListeners.forEach((l) => l())
}
export function useDfNewWireScope(): MappingScope {
  return useSyncExternalStore(
    (cb) => {
      scopeListeners.add(cb)
      return () => scopeListeners.delete(cb)
    },
    () => scope
  )
}

/** Change the node's settings (on / off, name, universe, publish list, scene option). */
export async function applyDataflou(patch: Partial<DfConfig>): Promise<void> {
  try {
    setStatus(await window.api.dataflouConfigure(patch))
    sendWatches() // (the node may be new : its universe's list)
  } catch (e) {
    setStatus({ ...status, error: (e as Error).message })
  }
  lastPlayed.clear()
  standing.clear()
}

/** Mount once (App) : status, values and triggers in, the session's wires back. */
export function initDataflou(): () => void {
  const offStatus = window.api.onDataflouStatus((s) => setStatus(s))
  const offIn = window.api.onDataflouIn((batch) => {
    for (const v of batch) {
      if ('fire' in v) fire(v.path, v.fire)
      else if ('dest' in v) stands(v.path, v.dest)
      else play(v.path, v.value)
    }
  })
  // one of ours is being located : say where it is
  const offLocate = window.api.onDataflouLocate((l) => {
    if (!l.on) return
    const item = dfLayout().groups.flatMap((g) => g.items).find((i) => i.path === l.path)
    dfNotify(`Located from the dataflou mesh : ${item?.label ?? l.path} (${l.path})`)
  })
  // a mesh scene recalled, and datacomposa's scene of that number with it
  const offScene = window.api.onDataflouScene((slot) => {
    const id = dfLayout().sceneOrder[slot - 1]
    if (id) useStore.getState().triggerSceneWithMorph(id)
  })
  // the session's wires, as the mesh changed them (they go back to main with the session)
  const offWires = window.api.onDataflouSessionWires((list) => useStore.getState().setSessionDfWires(list))
  void window.api.dataflouStatus().then((s) => {
    setStatus(s)
    sendWatches()
  }).catch(() => {})
  return () => {
    offStatus()
    offIn()
    offLocate()
    offScene()
    offWires()
  }
}

export async function openDataflouVisualizer(): Promise<{ ok: boolean; error?: string }> {
  return window.api.dataflouVisualizer()
}

/** Is one of our paths published (this computer's list) ? */
export function isDfPublished(path: string): boolean {
  const g = dfLayout().groupOf.get(path)
  return g !== undefined && dfPublished(new Set(status.config.publish), g, path)
}

/** Publish these paths (one by one) if they are not yet, and wait for the new tree. */
async function ensurePublished(paths: string[]): Promise<void> {
  const missing = paths.filter((p) => dfLayout().groupOf.has(p) && !isDfPublished(p))
  if (!missing.length) return
  await applyDataflou({ publish: [...status.config.publish, ...missing.map((p) => `p:${p}`)] })
}

/** Bind a destination (any node's) to a source (any node's). A new wire into
 *  datacomposa goes where "new wires" says (this computer, or the session). */
export async function dataflouBind(destSku: string, destPath: string, srcSku: string, srcPath: string, on: boolean, to?: MappingScope): Promise<boolean> {
  const where = to ?? scope
  // Wiring one of ours publishes it (a session wire : for that session only, main adds it)
  const toSession = where === 'session' && destSku === status.sku
  if (on && !toSession) {
    const mine = [destSku === status.sku ? destPath : null, srcSku === status.sku ? srcPath : null].filter((x): x is string => !!x)
    await ensurePublished(mine)
  }
  return window.api.dataflouBind({ destSku, destPath, srcSku, srcPath, on, scope: where })
}

/** Move a wire into datacomposa to this computer or to the session (null : a computer
 *  wire the session silences, removed). */
export async function dataflouWireScope(dest: string, sku: string, path: string, to: MappingScope | null): Promise<boolean> {
  if (to === 'computer') await ensurePublished([dest, ...(sku === status.sku ? [path] : [])])
  return window.api.dataflouWireScope({ dest, sku, path, to })
}

/** The destinations whose saved wires wait (not published now) that can be published. */
export function publishableParked(): string[] {
  return status.parked.filter((p) => dfLayout().groupOf.has(p) && !isDfPublished(p))
}
export async function publishParked(): Promise<void> {
  await ensurePublished(publishableParked())
}
