// dataflou : the decentralized parameter mesh (core 9.3, through its C interface :
// native/dataflou). datacomposa joins it as ONE node : it declares the parts of the
// open session the dataflou section chose to publish (transport, Meta knobs, scenes,
// Instruments' Parameters), and every other node of the same universe sees them and
// can wire them to its own. Shared between main (the node, src/main/dataflou9) and the
// renderer (the section, the value bridge).
//
// The generic part (types, wires, the status) is Palinopsia's src/shared/dataflou.ts,
// copied 2026-11-28 : keep the two in step. The tree (dcLayout) is datacomposa's.

export type DfType = 'bool' | 'number' | 'string' | 'v2' | 'v3' | 'v4' | 'blob' | 'colour' | 'trigger' | 'array'
export type DfMode = 'streaming' | 'discrete' | 'polling'
export type DfFlow = 'source' | 'destination' | 'bidir'
export type DfAccess = 'read' | 'write' | 'readwrite'
export type DfNature = 'lin' | 'log' | 'exp'
export type DfTopology = 'span' | 'centered' | 'cyclic' | 'free'
export type DfValue = boolean | number | string | number[]

/** One entry of a node's parameter tree. */
export interface DfParam {
  path: string // 'meta/1' : no leading slash, '/'-separated
  kind: 'group' | 'param'
  type: DfType
  mode: DfMode
  flow: DfFlow
  access: DfAccess
  rate: number // Hz, 0 = unspecified
  min: number
  max: number
  init: number
  unit: string
  label: string
  desc: string
  nature: DfNature
  topology: DfTopology
  size?: number // an array : how many elements (floats, ours)
  slots?: number // a population : how many slots (its children are left out)
}

export interface DfSub {
  sku: string
  path: string
  /** How a wire into datacomposa plays (ours only : the connections list's ⚙). */
  opt?: DfWireOpt
}

/** A wire into datacomposa, shaped : the part of the destination's range it covers
 *  (lo..hi, 0..1 of that range) and turned the other way (dataflou's own link
 *  transform), smoothed (a slew in ms, the renderer's), and what happens when its
 *  source is gone : hold the last value, or glide back over returnSec to where the
 *  control was before the wire began to play it. */
export interface DfWireOpt {
  lo?: number
  hi?: number
  invert?: boolean
  slewMs?: number
  onLoss?: 'hold' | 'return'
  returnSec?: number
  /** Shaped on the mesh (the visualizer) in a way these words cannot say : a curve,
   *  a source range. Kept as it is until this wire's range or invert is set here. */
  mesh?: boolean
}

/** Clean a wire's options : only what differs from the plain wire is kept
 *  (null : a plain wire). */
export function cleanWireOpt(o: unknown): DfWireOpt | null {
  if (!o || typeof o !== 'object') return null
  const x = o as Record<string, unknown>
  const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined)
  const out: DfWireOpt = {}
  const lo = num(x.lo, 0, 1), hi = num(x.hi, 0, 1)
  if (lo !== undefined && lo !== 0) out.lo = lo
  if (hi !== undefined && hi !== 1) out.hi = hi
  if (x.invert === true) out.invert = true
  const slew = num(x.slewMs, 0, 10_000)
  if (slew) out.slewMs = Math.round(slew)
  if (x.onLoss === 'return') {
    out.onLoss = 'return'
    out.returnSec = num(x.returnSec, 0.1, 60) ?? 2
  }
  return Object.keys(out).length ? out : null
}

/** A wire saved with the session (the session file's `mappings.dataflou`) : one
 *  of datacomposa's destinations and the source that plays it, in the universe it
 *  was made in. A wire of the session plays only while the node is on that
 *  universe (the others wait in the session, kept). On its destination, and on
 *  its source, it takes the place of this computer's wires (silenced, kept), as
 *  a session's MIDI and OSC mappings do on their inputs. `sku` DF_SELF : one of
 *  datacomposa's own sources (each computer has its own SKU). */
export interface DfSessionWire {
  universe: string
  dest: string
  sku: string
  path: string
  opt?: DfWireOpt
}
export const DF_SELF = '@self'
export const DF_SESSION_WIRES_MAX = 128

/** One wire's key : its destination, its source's node and path. */
export const dfWireKey = (dest: string, sku: string, path: string): string => `${dest}\n${sku}\n${path}`

/** A session's wires, cleaned : well formed, no twice the same, at most
 *  DF_SESSION_WIRES_MAX. */
export function cleanSessionWires(raw: unknown): DfSessionWire[] {
  if (!Array.isArray(raw)) return []
  const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
  const out: DfSessionWire[] = []
  const seen = new Set<string>()
  for (const x of raw) {
    if (out.length >= DF_SESSION_WIRES_MAX) break
    const w = x as Partial<DfSessionWire> | null
    if (!w || !str(w.universe, 32) || !str(w.dest, 200) || !str(w.sku, 64) || !str(w.path, 200)) continue
    const k = `${w.universe}\n${dfWireKey(w.dest, w.sku, w.path)}`
    if (seen.has(k)) continue
    seen.add(k)
    const opt = cleanWireOpt(w.opt)
    out.push({ universe: w.universe, dest: w.dest, sku: w.sku, path: w.path, ...(opt ? { opt } : {}) })
  }
  return out
}

/** Another node as datacomposa sees it (the monitor). */
export interface DfNodeView {
  sku: string
  label: string
  product: string
  online: boolean
  local: boolean
  connected: boolean // a direct TCP link (a node can be known only through another)
  address: string
  lastSeenMs: number // ms since epoch (offline : when it left, or when we first saw it so)
  params: DfParam[]
  // its connections : destination path → its sources
  subs: Record<string, DfSub[]>
}

/** How one of our destinations stands (the mesh's own words) : fed by a live
 *  connection, waiting (its last source just went), returning to its rest value, or
 *  free; and where its last end came from. A later core may add words. */
export type DfDestState = 'free' | 'bound' | 'waiting' | 'grounding'
export type DfEndOrigin = 'none' | 'source' | 'connection' | 'destination' | 'outside' | 'lost'
export interface DfDestView {
  state: DfDestState
  origin: DfEndOrigin
  connections: number
  live: number
}

const END_WORDS: Record<DfEndOrigin, string> = {
  none: '',
  source: 'its source finished',
  connection: 'the connection undid itself',
  destination: 'unwired here',
  outside: 'undone from the mesh',
  lost: 'its source is gone'
}
/** How a destination stands, in words ("waiting : its source is gone"). */
export function dfStateWords(d: DfDestView | undefined): string {
  if (!d) return 'free'
  if (d.state === 'bound') return d.live < d.connections ? `bound, ${d.live} of ${d.connections} sources here` : 'bound'
  const why = END_WORDS[d.origin] ?? ''
  const words = d.state === 'grounding' ? 'going back to rest' : d.state
  return why ? `${words} : ${why}` : words
}

/** One row of the Connect tab's data view : a destination of ours and what feeds
 *  it (in), or one of our sources and where it goes (out). */
export interface DfIoRow {
  path: string
  label: string
  value: DfValue | null // the last that arrived (in) / ours now (out)
  peers: string[] // node/path : its sources (in) or its destination (out)
  ageMs: number | null // since the last value (null : none yet)
  perSec: number
  live: boolean // connected to the node(s) it talks with
  sku?: string // a watched row : the node it belongs to
}
export interface DfIo {
  sku: string
  label: string
  in: DfIoRow[]
  out: DfIoRow[]
  /** Outside values watched (◉ in the node list) : streamed here only to be seen. */
  watched: DfIoRow[]
  rxPerSec: number
  txPerSec: number
}

export interface DfStatus {
  /** This node's settings, as main keeps them. */
  config: DfConfig
  /** Is the dataflou node in this build ? (its native module loaded) */
  available: boolean
  running: boolean
  error: string | null
  /** The core's version ('9.3'), '' when the module is missing. */
  core: string
  sku: string
  label: string
  universe: string
  address: string // the address the others reach us on
  tcpPort: number
  nodes: DfNodeView[] // every node of the world, ourselves first
  // how our destinations stand : local path → state (those never wired are left out)
  dests: Record<string, DfDestView>
  // our sources someone streams from : local path → destinations (node label + path)
  listeners: Record<string, string[]>
  // nodes on this universe that speak another protocol (8.x, 9.0) : seen, refused
  refused: Array<{ sku: string; label: string; product: string; core: string; address: string }>
  // the other universes nodes on this network were seen in
  universes: string[]
  discovery: string // 'ok', or why the network cannot be browsed
  halted: boolean // the mesh-wide stop is on : no value is taken anywhere
  presentation: boolean // the mesh's phase : preparation, or presentation (the show)
  rxPerSec: number // values that came in per second
  txPerSec: number // values given to what listens, per second
  published: number // the parameters on the mesh now (groups aside)
  // our destinations with saved wires that wait : not published now
  parked: string[]
  // published for the open session only (its wires need them, this computer's
  // list does not have them) : on the tree while it is open, never saved
  sessionPublished?: string[]
  // the session's wires playing now (dfWireKey, with the source's SKU resolved);
  // this computer's wires set aside because the session wires their destination
  // or their source; the session's wires waiting for another universe
  session?: string[]
  silenced?: Array<{ dest: string; sku: string; path: string }>
  sessionElsewhere?: Array<{ universe: string; count: number }>
  visualizer: number // visualizer pages open on this node now
  visualizerAvailable: boolean // does this build carry the visualizer page ?
}

export const dfPublished = (publish: ReadonlySet<string>, group: string, path: string): boolean =>
  publish.has(`g:${group}`) || publish.has(`p:${path}`)

// ── the modulators' mesh inputs ───────────────────────────────────────────
// A Controller modulator played by a value of another node : a destination of ours of
// its own, declared only while a modulator uses it, its connection made and undone
// with the modulator (the composition's, never this computer's list of wires).
export const DF_INPUT_GROUP = 'input'
export const dfInputPath = (slot: number): string => `${DF_INPUT_GROUP}/${slot + 1}`
export interface DfListen {
  sku: string
  path: string
  slot: number
}

/** A tree as the config the core takes ({ "params": [...] }). */
export function dfTreeJson(params: readonly DfParam[]): string {
  type J = Record<string, unknown> & { children?: J[] }
  const roots: J[] = []
  const groups = new Map<string, J>()
  for (const p of params) {
    const cut = p.path.lastIndexOf('/')
    const name = p.path.slice(cut + 1)
    const into = cut < 0 ? roots : (groups.get(p.path.slice(0, cut))?.children ?? roots)
    if (p.kind === 'group') {
      const g: J = { name, kind: 'group', label: p.label, children: [] }
      groups.set(p.path, g)
      into.push(g)
      continue
    }
    const j: J = { name, kind: 'param', type: p.type, flow: p.flow, mode: p.mode, rate: p.rate, access: p.access, label: p.label }
    if (p.unit) j.unit = p.unit
    if (p.desc) j.desc = p.desc
    if (p.nature !== 'lin') j.nature = p.nature
    if (p.topology !== 'span') j.topology = p.topology
    if (p.type === 'array') {
      j.of = 'float'
      j.size = p.size ?? 1
    }
    if (p.type === 'number' || p.type === 'array') j.range = { min: p.min, max: p.max, init: p.init }
    into.push(j)
  }
  return JSON.stringify({ params: roots })
}

// ── a wire's range and invert, as the core's link transform says them ──────
export interface DfAxis {
  in?: [number, number]
  out?: [number, number]
  curve?: Array<[number, number]>
  free?: boolean
}

/** The transform of a wire onto a destination of range min..max ([] : plain). */
export function optToAxes(opt: DfWireOpt | null | undefined, d: { type: DfType; min: number; max: number }): DfAxis[] {
  if (!opt || (d.type !== 'number' && d.type !== 'bool')) return []
  const a: DfAxis = {}
  const lo = opt.lo ?? 0, hi = opt.hi ?? 1
  if (d.type === 'number' && (lo !== 0 || hi !== 1)) {
    const span = d.max - d.min
    a.out = [d.min + lo * span, d.min + hi * span]
  }
  if (opt.invert) a.curve = [[0, 1], [1, 0]]
  return Object.keys(a).length ? [a] : []
}

/** What a transform says in a wire's words; `mesh` when they cannot say it. */
export function axesToOpt(axes: readonly DfAxis[] | undefined, d: { type: DfType; min: number; max: number } | undefined): DfWireOpt {
  const a = axes?.[0]
  if (!a || (!a.in && !a.out && !a.curve?.length)) return {}
  const out: DfWireOpt = {}
  const near = (x: number, y: number): boolean => Math.abs(x - y) < 1e-4
  if (a.out && d && d.type === 'number' && d.max !== d.min) {
    const lo = (a.out[0] - d.min) / (d.max - d.min), hi = (a.out[1] - d.min) / (d.max - d.min)
    if (!near(lo, 0)) out.lo = Math.round(lo * 1e4) / 1e4
    if (!near(hi, 1)) out.hi = Math.round(hi * 1e4) / 1e4
  }
  const c = a.curve ?? []
  const inverted = c.length === 2 && near(c[0][0], 0) && near(c[0][1], 1) && near(c[1][0], 1) && near(c[1][1], 0)
  const straight = !c.length || (c.length === 2 && near(c[0][0], 0) && near(c[0][1], 0) && near(c[1][0], 1) && near(c[1][1], 1))
  if (inverted) out.invert = true
  if (a.in || !(inverted || straight)) out.mesh = true
  return out
}

/** What this app keeps of a wire beside the mesh (its smoothing, what loss does). */
export function appOpt(opt: DfWireOpt | null | undefined): DfWireOpt | null {
  const c = cleanWireOpt(opt)
  if (!c) return null
  const { slewMs, onLoss, returnSec } = c
  const out: DfWireOpt = { ...(slewMs ? { slewMs } : {}), ...(onLoss ? { onLoss, returnSec } : {}) }
  return Object.keys(out).length ? out : null
}
/** What the mesh keeps of it (the link's transform). */
export function linkOpt(opt: DfWireOpt | null | undefined): DfWireOpt | null {
  const c = cleanWireOpt(opt)
  if (!c) return null
  const { lo, hi, invert } = c
  const out: DfWireOpt = { ...(lo !== undefined ? { lo } : {}), ...(hi !== undefined ? { hi } : {}), ...(invert ? { invert } : {}) }
  return Object.keys(out).length ? out : null
}

// ── this node's settings (main keeps them in <userData>/dataflou-mesh.json) ─────
export interface DfConfig {
  enabled: boolean
  label: string
  universe: string
  // What this node shows the mesh, chosen in the dataflou section : each entry is a
  // whole group, `g:<group>` (it follows the group : a new scene appears by itself),
  // or one parameter, `p:<path>`. Groups : transport, meta, scenes, and
  // `inst:<instrument>` for each Instrument's Parameters (`inst:` : those without one).
  publish: string[]
  // A scene recalled on the mesh (which changes connections only) also fires
  // datacomposa's scene of that number (1 : the first of the session). Off by default.
  sceneRecall?: boolean
}

export const DF_DEFAULT_PUBLISH = ['g:transport', 'g:meta']

/** A publish list as it may be stored : strings of the two forms, deduplicated. */
export function cleanPublish(x: unknown): string[] {
  if (!Array.isArray(x)) return [...DF_DEFAULT_PUBLISH]
  const out = new Set<string>()
  for (const e of x) if (typeof e === 'string' && e.length < 200 && /^(g|p):\S/.test(e)) out.add(e)
  return [...out].slice(0, 4000)
}

// ── datacomposa's tree, from the open session ────────────────────────────────
// The same paths as v0.6.7's mesh node (transport/…, meta/A1…D8, scenes/<name>,
// instruments/<instrument>/<parameter>), now in dataflou 9.3's kinds : GO, Stop and
// each scene are triggers, a Parameter of more than four numbers is one array.
// Names come from the session (stable, readable), made safe for a path.

const NAME_MAX = 32
const BANKS = 'ABCD'
const KNOBS_PER_BANK = 8
const KNOB_COUNT = 32

/** A path segment : no '/', no spaces, at most 32 characters. */
export function dcSeg(name: string, fallback: string): string {
  const s = name
    .trim()
    .replace(/[\s/]+/g, '_')
    .replace(/[^A-Za-z0-9_.\-+#]/g, '')
    .slice(0, NAME_MAX)
  return s || fallback
}
function uniqueSeg(base: string, used: Set<string>): string {
  let s = base
  for (let i = 2; used.has(s.toLowerCase()); i++) s = `${base.slice(0, NAME_MAX - 3)}_${i}`
  used.add(s.toLowerCase())
  return s
}
/** A Meta knob's name on the mesh : A1 … D8. */
export const dcKnobName = (i: number): string => `${BANKS[Math.floor(i / KNOBS_PER_BANK)] ?? 'X'}${(i % KNOBS_PER_BANK) + 1}`

const P = (path: string, label: string, p: Partial<DfParam> = {}): DfParam => ({
  path, kind: 'param', type: 'number', mode: 'discrete', flow: 'source', access: 'readwrite', rate: 0,
  min: 0, max: 1, init: 0, unit: '', label: label.slice(0, 64), desc: '', nature: 'lin', topology: 'span', ...p
})
const G = (path: string, label: string): DfParam => P(path, label, { kind: 'group', access: 'read' })

export interface DcItem {
  path: string
  label: string
  /** The mesh can read it (a source, or a destination that also reports). */
  source: boolean
}
export interface DcGroup {
  key: string
  label: string
  items: DcItem[]
}
/** How one Parameter row's emitted args become a mesh value. */
export interface DcTrackBind {
  editable: number[] | null // arg indices that are not fixed (null : all)
  min: number
  max: number
  path?: string // one param (number, vector, array, bool, string)…
  type?: DfType
  split?: Array<{ path: string; type: DfType }> // …or one child per arg
}
export interface DcLayout {
  groups: DcGroup[]
  /** Every path (groups and parameters) → how it is declared. */
  nodes: Map<string, DfParam>
  /** A parameter's path → its publish group. */
  groupOf: Map<string, string>
  tracks: Map<string, DcTrackBind> // track id →
  scenes: Map<string, string> // path → scene id
  sceneOrder: string[] // scene ids, in the session's order (a mesh scene number picks one)
  knobs: Map<string, number> // path → Meta knob index
}

/** Minimal shapes of the session this reads (so this file needs no app types). */
interface ArgSpecLike {
  name?: string
  type?: string
  min?: number
  max?: number
  fixed?: unknown
}
interface SessionLike {
  tickRateHz?: number
  scenes: Array<{ id: string; name: string }>
  tracks: Array<{ id: string; name: string; kind?: string; parentTrackId?: string | null; argSpec?: ArgSpecLike[] }>
  metaController?: { knobs: Array<{ name?: string }> }
}

const argKind = (t: string | undefined): 'num' | 'bool' | 'str' => (t === 'bool' ? 'bool' : t === 'string' ? 'str' : 'num')

/** The whole tree datacomposa could publish, in publish groups. Pure. */
export function dcLayout(session: SessionLike): DcLayout {
  const nodes = new Map<string, DfParam>()
  const groupOf = new Map<string, string>()
  const groups: DcGroup[] = []
  const tracks = new Map<string, DcTrackBind>()
  const scenes = new Map<string, string>()
  const knobs = new Map<string, number>()
  const rate = Math.max(1, Math.min(300, session.tickRateHz || 60))
  const group = (key: string, label: string): DcGroup => {
    const g: DcGroup = { key, label, items: [] }
    groups.push(g)
    return g
  }
  const leaf = (g: DcGroup, p: DfParam): void => {
    nodes.set(p.path, p)
    groupOf.set(p.path, g.key)
    g.items.push({ path: p.path, label: p.label, source: p.flow !== 'destination' })
  }

  // transport
  nodes.set('transport', G('transport', 'Transport'))
  const tr = group('transport', 'Transport')
  leaf(tr, P('transport/go', 'GO (fire the armed cue)', { type: 'trigger', flow: 'destination', access: 'write' }))
  leaf(tr, P('transport/stop', 'Stop all', { type: 'trigger', flow: 'destination', access: 'write' }))
  leaf(tr, P('transport/playing', 'Playing', { type: 'bool', access: 'read' }))
  leaf(tr, P('transport/scene', 'Playing scene', { type: 'string', access: 'read' }))
  leaf(tr, P('transport/bpm', 'BPM', { access: 'read', min: 10, max: 500, init: 120, unit: 'bpm' }))

  // Meta knobs
  nodes.set('meta', G('meta', 'Meta knobs'))
  const mg = group('meta', 'Meta knobs')
  const mk = session.metaController?.knobs ?? []
  for (let i = 0; i < KNOB_COUNT; i++) {
    const name = dcKnobName(i)
    const p = `meta/${name}`
    leaf(mg, P(p, mk[i]?.name || name, { flow: 'bidir', mode: 'streaming', rate: 60 }))
    knobs.set(p, i)
  }

  // scenes
  nodes.set('scenes', G('scenes', 'Scenes'))
  const sg = group('scenes', 'Scenes')
  const sceneUsed = new Set<string>()
  session.scenes.forEach((sc, i) => {
    const p = `scenes/${uniqueSeg(dcSeg(sc.name, `scene${i + 1}`), sceneUsed)}`
    leaf(sg, P(p, sc.name || p.slice(7), { type: 'trigger', flow: 'destination', access: 'write' }))
    scenes.set(p, sc.id)
  })

  // instruments : one publish group each (its Parameters); loose Parameters together
  const fn = session.tracks.filter((t) => t.kind === 'function')
  if (fn.length) nodes.set('instruments', G('instruments', 'Instruments'))
  const byId = new Map(session.tracks.map((t) => [t.id, t]))
  const top = new Set<string>() // segments under instruments/ (instruments and loose Parameters)
  const instGroups = new Map<string, { g: DcGroup; base: string; used: Set<string> }>()
  let loose: { g: DcGroup; base: string; used: Set<string> } | null = null
  for (const t of fn) {
    const parent = t.parentTrackId ? byId.get(t.parentTrackId) : undefined
    let at: { g: DcGroup; base: string; used: Set<string> }
    if (parent) {
      let x = instGroups.get(parent.id)
      if (!x) {
        const s = uniqueSeg(dcSeg(parent.name, 'instrument'), top)
        nodes.set(`instruments/${s}`, G(`instruments/${s}`, parent.name || s))
        x = { g: group(`inst:${s}`, `Instrument : ${parent.name || s}`), base: `instruments/${s}`, used: new Set() }
        instGroups.set(parent.id, x)
      }
      at = x
    } else {
      if (!loose) loose = { g: group('inst:', 'Parameters without an Instrument'), base: 'instruments', used: top }
      at = loose
    }
    const b = bindTrack(t, at, rate, nodes, groupOf)
    if (b) tracks.set(t.id, b)
  }
  return { groups, nodes, groupOf, tracks, scenes, sceneOrder: session.scenes.map((s) => s.id), knobs }
}

function bindTrack(
  t: SessionLike['tracks'][number],
  at: { g: DcGroup; base: string; used: Set<string> },
  rate: number,
  nodes: Map<string, DfParam>,
  groupOf: Map<string, string>
): DcTrackBind | null {
  const spec = t.argSpec ?? []
  const editable = spec.length ? spec.map((a, i) => (a.fixed === undefined ? i : -1)).filter((i) => i >= 0) : null
  const eSpec = editable ? editable.map((i) => spec[i]) : []
  const kinds = eSpec.map((a) => argKind(a.type))
  const nums = eSpec.filter((a) => argKind(a.type) === 'num')
  const mins = nums.map((a) => a.min).filter((v): v is number => typeof v === 'number')
  const maxs = nums.map((a) => a.max).filter((v): v is number => typeof v === 'number')
  const min = mins.length ? Math.min(...mins) : 0
  let max = maxs.length ? Math.max(...maxs) : 1
  if (max === min) max = min + 1
  const name = uniqueSeg(dcSeg(t.name, 'param'), at.used)
  const path = `${at.base}/${name}`
  const label = t.name || name
  const src = { access: 'read' as const, mode: 'streaming' as const, rate }
  const add = (p: DfParam): void => {
    nodes.set(p.path, p)
    groupOf.set(p.path, at.g.key)
    at.g.items.push({ path: p.path, label: p.label, source: true })
  }
  const single = (type: DfType, extra: Partial<DfParam> = {}): DcTrackBind => {
    add(P(path, label, { ...src, type, ...(type === 'number' || type === 'v2' || type === 'v3' || type === 'v4' || type === 'array' ? { min, max, init: min } : {}), ...extra }))
    return { editable, min, max, path, type }
  }
  if (!editable || editable.length === 0) return single('number')
  if (kinds.every((k) => k === 'num')) {
    if (kinds.length <= 4) return single((['number', 'v2', 'v3', 'v4'] as const)[kinds.length - 1])
    return single('array', { size: kinds.length })
  }
  if (kinds.length === 1) return single(kinds[0] === 'bool' ? 'bool' : 'string')
  // mixed : a group, one child per arg
  nodes.set(path, G(path, label))
  const used = new Set<string>()
  const split: Array<{ path: string; type: DfType }> = []
  eSpec.forEach((a, k) => {
    const cp = `${path}/${uniqueSeg(dcSeg(a.name || '', `a${k + 1}`), used)}`
    const type: DfType = kinds[k] === 'bool' ? 'bool' : kinds[k] === 'str' ? 'string' : 'number'
    add(P(cp, `${label} ${a.name || `#${k + 1}`}`, { ...src, type, ...(type === 'number' ? { min: a.min ?? 0, max: a.max ?? (a.min ?? 0) + 1, init: a.min ?? 0 } : {}) }))
    split.push({ path: cp, type })
  })
  return { editable, min, max, split }
}

/** The tree to declare : what is published (and `extra` paths), each with its
 *  groups above it, in the layout's order. */
export function dcTree(layout: DcLayout, publish: readonly string[], extra: readonly string[] = []): DfParam[] {
  const pub = new Set(publish)
  const more = new Set(extra)
  const out: DfParam[] = []
  const have = new Set<string>()
  const put = (path: string): void => {
    if (have.has(path)) return
    const cut = path.lastIndexOf('/')
    if (cut > 0) put(path.slice(0, cut))
    const p = layout.nodes.get(path)
    if (!p) return
    have.add(path)
    out.push(p)
  }
  for (const g of layout.groups) for (const i of g.items) if (dfPublished(pub, g.key, i.path) || more.has(i.path)) put(i.path)
  return out
}
