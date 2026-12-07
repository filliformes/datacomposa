// The dataflou section (Pool > Mesh) : datacomposa as a node of the dataflou mesh
// (core 9.3), modelled on Palinopsia's DataflouSection. The ON pill joins or leaves
// it; the name and universe are its settings (only nodes of the same universe see each
// other); publish chooses what it shows the mesh. Below, the monitor : every node on
// the network (online or remembered) with its parameters, to watch and to wire; what
// flows in and out, live; the connections, how each stands and plays, and where each
// lives (this computer, or the session). The node runs in main (src/main/dataflou9);
// the value bridge is ../dataflou.ts.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import {
  applyDataflou, dataflouBind, dataflouWireScope, openDataflouVisualizer, publishableParked, publishParked, setDfNewWireScope, toggleDfWatch,
  useDataflouStatus, useDfNewWireScope, useDfNotice, useDfWatches, wireToFreeMeta, dfNotify, learnToFreeMeta, useMeshLearning
} from '../dataflou'
import { BoundedNumberInput } from './BoundedNumberInput'
import { DataflouPublish } from './DataflouPublish'
import { dcLayout, dfStateWords, dfWireKey, type DfDestView, type DfIo, type DfIoRow, type DfNodeView, type DfParam, type DfSub, type DfValue, type DfWireOpt } from '@shared/dataflou'

const ago = (ms: number): string => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`
}

/** datacomposa's own destinations and sources, from the open session. */
function useOurs(): { dests: DfParam[]; sources: DfParam[] } {
  const session = useStore((s) => s.session)
  return useMemo(() => {
    const l = dcLayout(session)
    const all = [...l.nodes.values()].filter((p) => p.kind === 'param')
    return { dests: all.filter((p) => p.flow !== 'source'), sources: all.filter((p) => p.flow !== 'destination' && p.type !== 'string') }
  }, [session])
}

export function DataflouSection(): JSX.Element {
  const st = useDataflouStatus()
  const cfg = st.config
  const sessionWires = useStore((s) => s.session.dataflouWires ?? [])
  const [name, setName] = useState(cfg.label)
  const [univ, setUniv] = useState(cfg.universe)
  const [open, setOpen] = useState<string | null>(null)
  const [shapeOf, setShapeOf] = useState<string | null>(null)
  const ours = useOurs()
  useEffect(() => setName(cfg.label), [cfg.label])
  useEffect(() => setUniv(cfg.universe), [cfg.universe])

  const others = st.nodes.filter((n) => !n.local)
  const online = others.filter((n) => n.online).length
  const nameOf = (sku: string): string => (sku === st.sku ? st.label || 'datacomposa' : st.nodes.find((n) => n.sku === sku)?.label ?? sku.slice(0, 8))
  const connections = st.nodes.flatMap((n) => Object.entries(n.subs).flatMap(([dest, list]) => list.map((s) => ({ node: n, dest, src: s }))))
  const state = !st.available ? 'missing' : !cfg.enabled ? 'off' : st.running ? 'on' : st.error ? 'error' : 'starting'
  const sessionKeys = new Set(st.session ?? [])
  const silenced = st.silenced ?? []
  const elsewhere = st.sessionElsewhere ?? []
  const enterBlurs = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') e.currentTarget.blur()
  }
  const small = 'no-sheen shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] disabled:opacity-40'

  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-3 py-1.5 text-[11px]">
      <div className="flex min-w-0 items-center gap-2">
        <span className="font-mono text-[10px] uppercase tracking-wide text-muted">dataflou</span>
        <button
          onClick={() => void applyDataflou({ enabled: !cfg.enabled })}
          disabled={state === 'missing' && !cfg.enabled}
          className={`no-sheen flex shrink-0 items-center gap-1.5 rounded px-2 py-0.5 font-mono text-[10px] transition-colors ${
            state === 'on'
              ? 'bg-accent/20 text-accent ring-1 ring-accent'
              : state === 'error' || (state === 'missing' && cfg.enabled)
                ? 'bg-danger/20 text-danger ring-1 ring-danger'
                : 'bg-panel2 text-muted hover:text-text'
          }`}
          title={state === 'missing' ? `This build does not carry the dataflou node : ${st.error ?? 'its module did not load'}` : cfg.enabled ? 'Leave the dataflou mesh' : 'Join the dataflou mesh : the nodes on this network see datacomposa and can wire to it'}
        >
          {state === 'on' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}
          {state === 'on' ? 'ON THE MESH' : state === 'missing' ? 'MISSING' : state === 'error' ? 'FAILED' : state === 'starting' ? 'JOINING' : 'OFF'}
        </button>
        {st.running && (
          <span className="shrink-0 font-mono text-[9px] text-muted" title={`${online} of ${others.length} other nodes online`}>
            {online} {online === 1 ? 'node' : 'nodes'}
          </span>
        )}
        {st.running && st.halted && (
          <button
            onClick={() => window.api.dataflouHalt(false)}
            className="no-sheen flex shrink-0 animate-pulse items-center gap-1 rounded bg-danger/20 px-1.5 py-0.5 font-mono text-[9px] text-danger ring-1 ring-danger"
            title="The mesh is halted (its emergency stop) : no node takes a value, what was fed goes back to rest. Click to lift it (any node may)."
          >
            <span className="h-1.5 w-1.5 rounded-full bg-danger" />
            HALT
          </button>
        )}
        {st.running && st.presentation && (
          <span className="shrink-0 font-mono text-[9px] text-accent2" title="The mesh is in presentation (the show) : discovery and the visualizer's values go quiet, the connections play on">
            presentation
          </span>
        )}
        <div className="flex-1" />
        {st.running && (
          <span className="shrink-0 font-mono text-[9px] text-muted" title="values per second : received ↙ · sent ↗">
            ↙ {st.rxPerSec}/s ↗ {st.txPerSec}/s
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="font-mono text-[9px] uppercase text-muted">name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value.replace(/\s+/g, '-').slice(0, 32))}
          onBlur={() => void applyDataflou({ label: name.trim() || 'datacomposa' })}
          onKeyDown={enterBlurs}
          className="input w-36 px-1 py-0.5 text-[11px]"
          title="How the other nodes see this datacomposa"
        />
        <span className="font-mono text-[9px] uppercase text-muted">universe</span>
        <input
          value={univ}
          onChange={(e) => setUniv(e.target.value.slice(0, 32))}
          onBlur={() => void applyDataflou({ universe: univ.trim() || 'default' })}
          onKeyDown={enterBlurs}
          className="input w-24 px-1 py-0.5 text-[11px]"
          title="Only nodes of the same universe see each other"
        />
        <button
          onClick={() =>
            void openDataflouVisualizer().then((r) => {
              if (!r.ok) dfNotify(r.error ?? 'The visualizer could not open', true)
            })
          }
          disabled={!st.running || !st.visualizerAvailable}
          className={`${small} ${st.visualizer > 0 ? 'border-accent2/60 text-accent2' : 'border-border text-muted hover:text-text'}`}
          title={
            !st.visualizerAvailable
              ? 'This build does not carry the mesh visualizer'
              : st.running
                ? 'The mesh visualizer in your browser : every node as a colored arc of its parameters, the wires between them, the values live. Drag a source onto a destination to wire them. Served by datacomposa on this computer only.'
                : 'Join the mesh first'
          }
        >
          visualizer ↗{st.visualizer > 0 ? ` (${st.visualizer})` : ''}
        </button>
        <button
          onClick={() => window.api.dataflouIdentify()}
          disabled={!st.running}
          className={`${small} border-border text-muted hover:text-text`}
          title="Show this datacomposa in every visualizer open on the mesh"
        >
          identify
        </button>
        <button
          onClick={() => window.api.dataflouHalt(!st.halted)}
          disabled={!st.running}
          className={`${small} ${st.halted ? 'border-danger text-danger' : 'border-border text-muted hover:text-danger'}`}
          title={st.halted ? 'Lift the mesh-wide stop' : "The mesh-wide stop : every node stops taking values and what was fed goes back to rest (dataflou's halt). Not datacomposa's Panic."}
        >
          {st.halted ? 'lift halt' : 'halt mesh'}
        </button>
        <label
          className="flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[9px] text-muted hover:text-text"
          title="A scene of the mesh recalls connections only. Ticked : datacomposa also fires its own scene of that number (1 : the session's first scene)"
        >
          <input type="checkbox" checked={!!cfg.sceneRecall} onChange={(e) => void applyDataflou({ sceneRecall: e.target.checked })} className="h-2.5 w-2.5 accent-accent" />
          mesh scenes recall ours
        </label>
      </div>
      <div className="font-mono text-[9px] leading-relaxed text-muted">
        {state === 'on' ? (
          <>
            on the mesh as <span className="text-accent">{st.label}</span> at <span className="text-text">{st.address}</span>:<span className="text-text">{st.tcpPort}</span> ·
            publishing <span className="text-text">{st.published}</span> {st.published === 1 ? 'parameter' : 'parameters'} : choose them under publish. Core {st.core}
            {st.discovery !== 'ok' && <span className="text-danger"> · cannot look around the network : {st.discovery}</span>}
          </>
        ) : state === 'missing' ? (
          <span className={cfg.enabled ? 'text-danger' : undefined}>
            this build does not carry the dataflou node : its module (native/dataflou) did not load. The rest of datacomposa runs as usual.
          </span>
        ) : state === 'error' ? (
          <span className="text-danger">{st.error}</span>
        ) : (
          'join the mesh (dataflou 9.3) : the nodes on this network (same universe) see what datacomposa publishes, and can play its Meta knobs, GO, Stop and scenes'
        )}
      </div>
      <Notice />

      {!st.running && sessionWires.length > 0 && (
        <div className="font-mono text-[9px] text-accent2" title="Wires saved with this session : they play once datacomposa is on the mesh, in the universe each was made in">
          this session carries {sessionWires.length} {sessionWires.length === 1 ? 'wire' : 'wires'} : {sessionWires.length === 1 ? 'it plays' : 'they play'} once on the mesh
        </div>
      )}

      <DataflouPublish />

      {st.running && (
        <>
          {/* ── the network ── */}
          <div className="flex min-w-0 flex-col gap-0.5 rounded border border-accent/30 bg-panel2/40 p-1.5">
            <span className="font-mono text-[9px] font-semibold uppercase tracking-wide text-accent">network</span>
            {others.length === 0 && <span className="font-mono text-[9px] text-muted">no other node yet on universe "{st.universe}"</span>}
            {others.map((n) => (
              <NodeRow key={n.sku} n={n} open={open === n.sku} onToggle={() => setOpen(open === n.sku ? null : n.sku)} ourSku={st.sku} ours={ours} />
            ))}
            {st.refused.map((r) => (
              <div
                key={`refused|${r.sku}`}
                className="flex min-w-0 items-center gap-1.5 font-mono text-[9px]"
                title={`${r.label} speaks an older dataflou (${r.core}) : it cannot join this mesh until it is updated to 9.x${r.address ? ` · ${r.address}` : ''}`}
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                <span className="min-w-0 truncate text-danger">{r.label || r.sku.slice(0, 8)}</span>
                <span className="min-w-0 truncate text-muted">{r.product}</span>
                <div className="flex-1" />
                <span className="shrink-0 text-danger">refused : core {r.core}, 9.x needed</span>
              </div>
            ))}
            {st.universes.length > 0 && (
              <span className="font-mono text-[9px] text-muted" title="Other universes nodes on this network are in : only nodes of the same universe see each other">
                also on this network : {st.universes.map((u) => `"${u}"`).join(', ')}
              </span>
            )}
          </div>

          {/* ── what flows in and out, live ── */}
          <DataView running={st.running} />

          {/* ── the connections across the mesh ── */}
          <div className="flex min-w-0 flex-col gap-0.5 rounded border border-accent2/30 bg-panel2/40 p-1.5">
            <div className="flex min-w-0 items-center gap-1">
              <span className="font-mono text-[9px] font-semibold uppercase tracking-wide text-accent2">
                connections <span className="font-normal normal-case text-muted">({connections.length})</span>
              </span>
              <div className="flex-1" />
              <LearnButton />
              <NewWiresScope />
            </div>
            {connections.length === 0 && <span className="font-mono text-[9px] text-muted">nothing wired yet : open a node above to wire it to datacomposa</span>}
            {st.parked.length > 0 && (
              <div className="flex min-w-0 items-center gap-1 font-mono text-[9px] text-accent2">
                <span className="min-w-0 truncate" title={st.parked.join(', ')}>
                  {st.parked.length} {st.parked.length === 1 ? 'wire waits' : 'wires wait'} : {st.parked.length === 1 ? 'its parameter is' : 'their parameters are'} not published ({st.parked.join(', ')})
                </span>
                {publishableParked().length > 0 && (
                  <button onClick={() => void publishParked()} className="no-sheen shrink-0 rounded border border-accent2/60 px-1 text-accent2 hover:text-text" title="Publish these parameters : their wires play again">
                    publish
                  </button>
                )}
              </div>
            )}
            {connections.map(({ node, dest, src }) => {
              const mine = node.local || src.sku === st.sku
              const key = `${node.sku}/${dest}<${src.sku}/${src.path}`
              const scope = node.local ? (sessionKeys.has(dfWireKey(dest, src.sku, src.path)) ? 'session' : 'computer') : null
              const shapeable = node.local && ours.dests.some((d) => d.path === dest)
              return (
                <div key={key} className="flex min-w-0 flex-col">
                  <div className="flex min-w-0 items-center gap-1 font-mono text-[9px]">
                    <span className={`min-w-0 truncate ${mine ? 'text-text' : 'text-muted'}`} title={`${nameOf(src.sku)}/${src.path} → ${node.label}/${dest}`}>
                      {nameOf(src.sku)}/{src.path} <span className="text-accent2">→</span> {node.local ? st.label : node.label}/{dest}
                    </span>
                    <div className="flex-1" />
                    {node.local && <StateChip d={st.dests[dest]} parked={st.parked.includes(dest)} />}
                    {shapeable && (
                      <button
                        onClick={() => setShapeOf(shapeOf === key ? null : key)}
                        className={`no-sheen shrink-0 rounded px-1 ${shapeOf === key ? 'bg-accent2/20 text-accent2 ring-1 ring-accent2' : src.opt ? 'text-accent2' : 'text-muted hover:text-text'}`}
                        title={`How this wire plays : the part of the range it covers, turned the other way, smoothed, and what happens when its source goes quiet${src.opt ? ' (shaped)' : ''}`}
                      >
                        ⚙
                      </button>
                    )}
                    {scope && (
                      <ScopeChip
                        scope={scope}
                        onClick={() =>
                          void dataflouWireScope(dest, src.sku, src.path, scope === 'session' ? 'computer' : 'session').then((ok) => {
                            if (!ok) dfNotify('This wire could not move : the session holds 128 wires at most', true)
                          })
                        }
                      />
                    )}
                    <button
                      onClick={() => void dataflouBind(node.sku, dest, src.sku, src.path, false)}
                      className="no-sheen shrink-0 px-1 text-muted hover:text-danger"
                      title={scope === 'session' ? 'Unwire (it leaves the session too)' : 'Unwire'}
                    >
                      ✕
                    </button>
                  </div>
                  {shapeOf === key && (
                    <WireShape
                      dest={ours.dests.find((d) => d.path === dest)}
                      src={src}
                      fromTrigger={st.nodes.find((x) => x.sku === src.sku)?.params.find((p) => p.path === src.path)?.type === 'trigger'}
                    />
                  )}
                </div>
              )
            })}
            {silenced.map((w) => (
              <div key={`silenced|${w.dest}<${w.sku}/${w.path}`} className="flex min-w-0 items-center gap-1 font-mono text-[9px] text-muted">
                <span
                  className="min-w-0 truncate line-through decoration-muted/60"
                  title={`${nameOf(w.sku)}/${w.path} → ${st.label}/${w.dest} : this computer's wire, silent while the session wires this destination or this source (it plays again in a session that does not)`}
                >
                  {nameOf(w.sku)}/{w.path} <span>→</span> {st.label}/{w.dest}
                </span>
                <span className="shrink-0">silenced</span>
                <div className="flex-1" />
                <ScopeChip scope="computer" onClick={() => void dataflouWireScope(w.dest, w.sku, w.path, 'session')} />
                <button onClick={() => void dataflouWireScope(w.dest, w.sku, w.path, null)} className="no-sheen shrink-0 px-1 text-muted hover:text-danger" title="Remove this wire from this computer">
                  ✕
                </button>
              </div>
            ))}
            {elsewhere.map((e) => (
              <span
                key={`elsewhere|${e.universe}`}
                className="font-mono text-[9px] text-accent2"
                title={`Saved with this session in universe "${e.universe}" : they play when this node joins that universe (set it above), and stay in the session meanwhile`}
              >
                {e.count} {e.count === 1 ? 'wire' : 'wires'} of this session wait for universe "{e.universe}"
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** The last thing the bridge had to say (a wire made, a node unreachable…), for a few seconds. */
function Notice(): JSX.Element | null {
  const n = useDfNotice()
  const [, tick] = useState(0)
  useEffect(() => {
    if (!n) return
    const t = window.setTimeout(() => tick((x) => x + 1), 6000)
    return () => window.clearTimeout(t)
  }, [n])
  if (!n || Date.now() - n.at > 6000) return null
  return <div className={`font-mono text-[9px] ${n.warn ? 'text-danger' : 'text-accent2'}`}>{n.text}</div>
}

// ── the data view : what flows in and out, live ─────────────────────────────
const HIST = 80
const isColour = (v: number[]): boolean => v.length === 4 && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)
function numOf(v: DfValue | null): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return v ? 1 : 0
  if (Array.isArray(v)) return isColour(v) ? (0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]) / 255 : typeof v[0] === 'number' ? v[0] : null
  return null
}
function fmt(v: DfValue | null): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  if (typeof v === 'number') return Math.abs(v) >= 100 ? v.toFixed(0) : String(Math.round(v * 1000) / 1000)
  if (Array.isArray(v)) return v.slice(0, isColour(v) ? 3 : 4).map((x) => Math.round(x * 100) / 100).join(' ')
  return `"${String(v).slice(0, 24)}"`
}
function Spark({ pts }: { pts: number[] }): JSX.Element {
  const W = 64, H = 14
  if (pts.length < 2) return <svg width={W} height={H} />
  let lo = Infinity, hi = -Infinity
  for (const p of pts) {
    if (p < lo) lo = p
    if (p > hi) hi = p
  }
  const span = hi - lo || 1
  const d = pts.map((p, i) => `${((i / (HIST - 1)) * W).toFixed(1)},${(H - 1 - ((p - lo) / span) * (H - 2)).toFixed(1)}`).join(' ')
  return (
    <svg width={W} height={H} className="shrink-0">
      <polyline points={d} fill="none" stroke="rgb(var(--c-accent))" strokeWidth={1} />
    </svg>
  )
}
function DataView({ running }: { running: boolean }): JSX.Element {
  const [open, setOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('datacomposa.dfData') !== '0'
    } catch {
      return true
    }
  })
  const [io, setIo] = useState<DfIo[]>([])
  const hist = useRef(new Map<string, number[]>())
  useEffect(() => {
    try {
      localStorage.setItem('datacomposa.dfData', open ? '1' : '0')
    } catch {
      /* private storage */
    }
    if (!open || !running) return
    let alive = true
    const tick = (): void => {
      void window.api
        .dataflouIo()
        .then((list) => {
          if (!alive) return
          const keep = new Set<string>()
          for (const n of list) {
            for (const [dir, rows] of [['in', n.in], ['out', n.out], ['watch', n.watched ?? []]] as const) {
              for (const r of rows) {
                const k = `${n.sku}|${dir}|${r.path}|${r.peers.join(',')}`
                keep.add(k)
                const x = numOf(r.value)
                if (x === null) continue
                const h = hist.current.get(k) ?? []
                h.push(x)
                if (h.length > HIST) h.shift()
                hist.current.set(k, h)
              }
            }
          }
          for (const k of [...hist.current.keys()]) if (!keep.has(k)) hist.current.delete(k)
          setIo(list)
        })
        .catch(() => {
          /* main busy : the next one */
        })
    }
    tick()
    const id = window.setInterval(tick, 100)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [open, running])
  const total = io.reduce((n, x) => n + x.in.length + x.out.length + (x.watched?.length ?? 0), 0)
  const row = (sku: string, dir: 'in' | 'out' | 'watch', r: DfIoRow): JSX.Element => {
    const k = `${sku}|${dir}|${r.path}|${r.peers.join(',')}`
    const stale = !r.live || (dir !== 'out' && r.value === null)
    const colour = Array.isArray(r.value) && isColour(r.value)
    return (
      <div
        key={k}
        className={`flex min-w-0 items-center gap-1.5 font-mono text-[9px] ${stale ? 'text-muted' : 'text-text'}`}
        title={`${dir === 'in' ? `${r.peers.join(', ')} → ${r.path}` : `${r.path} → ${r.peers.join(', ')}`}${r.ageMs !== null ? ` · last ${(r.ageMs / 1000).toFixed(1)} s ago` : ' · nothing yet'}${r.live ? '' : ' · not connected'}`}
      >
        <span className={`w-3 shrink-0 ${dir === 'in' ? 'text-accent2' : dir === 'watch' ? 'text-text' : 'text-accent'}`}>{dir === 'in' ? '↙' : dir === 'watch' ? '◉' : '↗'}</span>
        <span className="w-28 shrink-0 truncate">{r.label}</span>
        {colour ? (
          <span className="h-3 w-16 shrink-0 rounded-sm border border-border" style={{ background: `rgb(${(r.value as number[]).slice(0, 3).join(',')})` }} />
        ) : (
          <Spark pts={hist.current.get(k) ?? []} />
        )}
        <span className="w-14 shrink-0 truncate text-right">{fmt(r.value)}</span>
        <span className="min-w-0 flex-1 truncate text-muted">
          {dir === 'in' ? 'from ' : dir === 'watch' ? '' : 'to '}
          {r.peers.join(', ')}
        </span>
        <span className="w-9 shrink-0 text-right text-muted">{dir === 'out' ? '' : `${r.perSec}/s`}</span>
        {dir === 'watch' && r.sku && (
          <button onClick={() => toggleDfWatch(r.sku!, r.path)} className="no-sheen shrink-0 px-0.5 text-muted hover:text-danger" title="Stop watching this value">
            ✕
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded border border-border bg-panel2/40 p-1.5">
      <button onClick={() => setOpen((o) => !o)} className="no-sheen flex items-center gap-1.5 text-left" title="What flows in and out of datacomposa on the mesh, live">
        <span className={`font-mono text-[9px] text-muted transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
        <span className="font-mono text-[9px] font-semibold uppercase tracking-wide text-text">data</span>
        <span className="font-mono text-[9px] text-muted">in ↙ · watching ◉ · out ↗{open ? ` (${total})` : ''}</span>
      </button>
      {open && (
        <>
          {total === 0 && (
            <span className="font-mono text-[9px] text-muted">
              nothing flows yet : wire a source to datacomposa (or datacomposa to a destination), or open a node in the network above and watch one of its values (◉)
            </span>
          )}
          {io.some((n) => n.in.length) && <span className="mt-0.5 font-mono text-[8px] uppercase tracking-wide text-muted">into datacomposa</span>}
          {io.flatMap((n) => n.in.map((r) => row(n.sku, 'in', r)))}
          {io.some((n) => n.watched?.length) && <span className="mt-0.5 font-mono text-[8px] uppercase tracking-wide text-muted">watching</span>}
          {io.flatMap((n) => (n.watched ?? []).map((r) => row(n.sku, 'watch', r)))}
          {io.some((n) => n.out.length) && <span className="mt-0.5 font-mono text-[8px] uppercase tracking-wide text-muted">from datacomposa</span>}
          {io.flatMap((n) => n.out.map((r) => row(n.sku, 'out', r)))}
        </>
      )}
    </div>
  )
}

/** A wire into datacomposa, shaped : the part of the destination's range it covers,
 *  turned the other way, smoothed, and on loss hold or glide back. */
function WireShape({ dest, src, fromTrigger }: { dest: DfParam | undefined; src: DfSub; fromTrigger?: boolean }): JSX.Element {
  const o: DfWireOpt = src.opt ?? {}
  const num = dest?.type === 'number'
  const set = (p: Partial<DfWireOpt>): void => {
    if (!dest) return
    void window.api.dataflouWireOpt({ dest: dest.path, sku: src.sku, path: src.path, opt: { ...o, ...p } })
  }
  const box = 'input w-11 px-0.5 py-0 text-center text-[9px]'
  const chip = (on: boolean): string => `no-sheen rounded px-1 ${on ? 'bg-accent2/20 text-accent2 ring-1 ring-accent2' : 'bg-panel3/60 text-muted hover:text-text'}`
  return (
    <div className="ml-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-l border-accent2/40 py-0.5 pl-2 font-mono text-[9px] text-muted">
      {num && (
        <span className="flex items-center gap-1" title="The part of the destination's range this wire covers (0 to 1) : the source's whole sweep lands between these">
          range
          <BoundedNumberInput commitOn="blur" className={box} value={o.lo ?? 0} min={0} max={1} onChange={(v) => set({ lo: v })} />
          to
          <BoundedNumberInput commitOn="blur" className={box} value={o.hi ?? 1} min={0} max={1} onChange={(v) => set({ hi: v })} />
        </span>
      )}
      {fromTrigger ? (
        <span>a trigger to a trigger : it fires when the other does</span>
      ) : (
        <button
          onClick={() => set({ invert: !o.invert })}
          className={chip(!!o.invert)}
          title={dest?.type === 'trigger' ? 'It fires as the source goes up past its middle; inverted, as it goes down' : "Turned the other way : the source's low end plays the high end"}
        >
          invert
        </button>
      )}
      {o.mesh && <span className="text-accent2" title="Its curve or its source's range was set on the mesh (the visualizer) : kept, until the range or invert is set here">shaped on the mesh</span>}
      {num && (
        <span className="flex items-center gap-1" title="Smoothing : the knob glides to each new value over about this long (ms; 0 : at once). For a jittery sensor. Shared by every wire into this knob : the longest counts">
          smooth
          <BoundedNumberInput commitOn="blur" integer className={box} value={o.slewMs ?? 0} min={0} max={10000} onChange={(v) => set({ slewMs: v })} />
          ms
        </span>
      )}
      {num && (
        <span className="flex items-center gap-1" title="When the source is gone (a glove out of battery, a computer asleep, its program quit) : hold its last value, or glide back to where the knob was before the wire played it">
          on loss
          <button onClick={() => set({ onLoss: o.onLoss === 'return' ? 'hold' : 'return', returnSec: o.returnSec ?? 2 })} className={chip(o.onLoss === 'return')}>
            {o.onLoss === 'return' ? 'glide back' : 'hold'}
          </button>
          {o.onLoss === 'return' && (
            <>
              over
              <BoundedNumberInput commitOn="blur" className={box} value={o.returnSec ?? 2} min={0.1} max={60} onChange={(v) => set({ returnSec: v })} />s
            </>
          )}
        </span>
      )}
      {src.opt && dest && (
        <button onClick={() => void window.api.dataflouWireOpt({ dest: dest.path, sku: src.sku, path: src.path, opt: null })} className="no-sheen px-0.5 text-muted hover:text-danger" title="Back to a plain wire">
          reset
        </button>
      )}
    </div>
  )
}

/** How one of our destinations stands, in the mesh's words. */
function StateChip({ d, parked }: { d: DfDestView | undefined; parked: boolean }): JSX.Element {
  const s = parked ? 'dormant' : (d?.state ?? 'free')
  const look = s === 'bound' ? 'bg-accent/15 text-accent' : s === 'waiting' || s === 'grounding' ? 'bg-accent2/20 text-accent2' : 'bg-panel3 text-muted'
  return (
    <span className={`shrink-0 rounded px-1 ${look}`} title={parked ? 'This destination is not published now : its connection is kept, and plays again when it is' : dfStateWords(d)}>
      {s}
    </span>
  )
}

function NodeRow({ n, open, onToggle, ourSku, ours }: { n: DfNodeView; open: boolean; onToggle: () => void; ourSku: string; ours: { dests: DfParam[]; sources: DfParam[] } }): JSX.Element {
  const params = n.params.filter((p) => p.kind === 'param')
  const populations = n.params.filter((p) => p.kind === 'group' && p.slots)
  const sources = params.filter((p) => p.flow !== 'destination')
  const dests = params.filter((p) => p.flow !== 'source')
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex min-w-0 items-center gap-1.5 font-mono text-[9px]">
        <button onClick={onToggle} className="no-sheen flex min-w-0 items-center gap-1.5 text-left" title={open ? 'Close' : 'Open : its parameters, to watch and to wire'}>
          <span className={`text-muted transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${n.online ? 'bg-accent' : 'bg-muted/40'}`} />
          <span className={`truncate ${n.online ? 'text-text' : 'text-muted'}`}>{n.label}</span>
          <span className="truncate text-muted">{n.product}</span>
        </button>
        <div className="flex-1" />
        <span className="shrink-0 text-muted" title={`${sources.length} sources · ${dests.length} destinations`}>
          ↗{sources.length} ↙{dests.length}
        </span>
        <span className="shrink-0 text-muted" title={n.connected ? 'connected directly' : n.online ? 'known through another node' : 'offline : remembered until forgotten'}>
          {n.online ? n.address || (n.connected ? 'linked' : 'via mesh') : `offline ${ago(n.lastSeenMs)}`}
        </span>
        {!n.online && (
          <button onClick={() => void window.api.dataflouForget(n.sku)} className="no-sheen shrink-0 px-1 text-muted hover:text-danger" title="Forget this node (on every node of the mesh)">
            forget
          </button>
        )}
      </div>
      {open && (
        <div className="ml-3 mt-0.5 flex max-h-56 min-w-0 flex-col gap-0.5 overflow-y-auto border-l border-border pl-2">
          {params.length === 0 && <span className="font-mono text-[9px] text-muted">no parameters declared</span>}
          {params.map((p) => (
            <ParamRow key={p.path} p={p} n={n} ourSku={ourSku} ours={ours} />
          ))}
          {populations.map((p) => (
            <div key={p.path} className="flex min-w-0 items-center gap-1 font-mono text-[9px] text-muted" title={`${p.path} : a population of ${p.slots} instances (touches, notes, bodies). Wire one of its instances from the visualizer.`}>
              <span className="shrink-0">∷</span>
              <span className="min-w-0 truncate">{p.label || p.path}</span>
              <span className="shrink-0">population of {p.slots}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ParamRow({ p, n, ourSku, ours }: { p: DfParam; n: DfNodeView; ourSku: string; ours: { dests: DfParam[]; sources: DfParam[] } }): JSX.Element {
  const watching = useDfWatches().some((w) => w.sku === n.sku && w.path === p.path)
  // dataflou casts between bool, numbers, vectors, colors and arrays, never into a
  // string; anything fires a trigger, and a trigger fires only a trigger
  const castable = p.type !== 'string' && p.type !== 'blob'
  const isSource = p.flow !== 'destination' && castable
  const isDest = p.flow !== 'source' && castable && p.access !== 'read'
  const trig = p.type === 'trigger'
  const intoUs = trig ? ours.dests.filter((d) => d.type === 'trigger') : ours.dests
  const segs = p.path.split('/')
  const group = segs.length > 1 ? segs[segs.length - 2] : ''
  const range = p.type === 'number' ? `${+p.min.toFixed(3)}..${+p.max.toFixed(3)}${p.unit ? ` ${p.unit}` : ''}` : p.type === 'array' ? `array of ${p.size ?? '?'}` : p.type
  const select = 'min-w-0 max-w-[124px] shrink rounded bg-panel2 px-1 py-0 font-mono text-[9px] text-muted hover:text-text'
  return (
    <div className="flex min-w-0 items-center gap-1 font-mono text-[9px]" title={`${p.path} · ${p.flow} · ${range}${p.desc ? ` · ${p.desc}` : ''}`}>
      <span className={`shrink-0 ${p.flow === 'source' ? 'text-accent2' : p.flow === 'destination' ? 'text-accent' : 'text-text'}`}>
        {p.flow === 'source' ? '↗' : p.flow === 'destination' ? '↙' : '↕'}
      </span>
      <span className="min-w-0 truncate text-text">
        {group && <span className="text-muted">{group} · </span>}
        {p.label || segs[segs.length - 1]}
      </span>
      <span className="shrink-0 text-muted">{range}</span>
      <div className="flex-1" />
      <button
        onClick={() =>
          void window.api.dataflouLocate({ sku: n.sku, path: p.path }).then((ok) => {
            if (!ok) dfNotify('That node is not reached directly : it cannot be asked to show itself', true)
          })
        }
        className="no-sheen shrink-0 rounded px-1 text-muted hover:text-text"
        title="Locate : ask that node to show where this parameter is (a light, a nudge)"
      >
        ⌖
      </button>
      <button
        onClick={() => toggleDfWatch(n.sku, p.path)}
        className={`no-sheen shrink-0 rounded px-1 ${watching ? 'bg-accent/20 text-accent ring-1 ring-accent' : 'text-muted hover:text-text'}`}
        title={watching ? 'Watched in the data view : click to stop' : 'Watch this value in the data view, live (wired or not)'}
      >
        ◉
      </button>
      {isSource && (
        <select
          value=""
          onChange={(e) => {
            const v = e.target.value
            if (v === '__meta__') void wireToFreeMeta({ sku: n.sku, path: p.path, label: p.label })
            else if (v) void dataflouBind(ourSku, v, n.sku, p.path, true)
          }}
          className={select}
          title="Wire this to datacomposa : a free Meta knob (named after it), or one of datacomposa's destinations (a Meta knob, GO, Stop, a scene). Wiring to one that is not published publishes it (for the session only, when the new wire is saved with the session)."
        >
          <option value="">→ datacomposa…</option>
          {!trig && <option value="__meta__">◈ a free Meta knob</option>}
          <optgroup label="a destination">
            {intoUs.map((d) => (
              <option key={d.path} value={d.path}>
                {d.label}
                {d.path.startsWith('meta/') ? ` (${d.path.slice(5)})` : ''}
              </option>
            ))}
          </optgroup>
        </select>
      )}
      {isDest && (
        <select
          value=""
          onChange={(e) => e.target.value && void dataflouBind(n.sku, p.path, ourSku, e.target.value, true)}
          className={select}
          title="Feed this from one of datacomposa's sources (an unpublished one is published as it is wired)"
        >
          <option value="">← datacomposa…</option>
          {ours.sources.map((s) => (
            <option key={s.path} value={s.path}>
              {s.label}
              {s.path.startsWith('meta/') ? ` (${s.path.slice(5)})` : ''}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

/** Where a wire into datacomposa lives : this computer (every session) or this session. */
function ScopeChip({ scope, onClick }: { scope: 'computer' | 'session'; onClick: () => void }): JSX.Element {
  return (
    <button
      onClick={onClick}
      className={`no-sheen shrink-0 rounded px-1 ${scope === 'session' ? 'bg-accent2/15 text-accent2' : 'bg-panel3 text-muted hover:text-text'}`}
      title={
        scope === 'session'
          ? "Saved with this session (on its destination and its source it takes the place of this computer's wires) : click to keep it on this computer instead"
          : 'Kept on this computer, for every session : click to save it with this session instead'
      }
    >
      {scope === 'session' ? 'SESSION' : 'PC'}
    </button>
  )
}

/** Learn from the mesh : move a control on any node, it is wired to the first free
 *  Meta knob (Palinopsia's learn). Click again to stop. */
function LearnButton(): JSX.Element {
  const learning = useMeshLearning() === 'meta'
  return (
    <button
      onClick={() => void learnToFreeMeta()}
      className={`no-sheen shrink-0 rounded px-1 font-mono text-[9px] ${learning ? 'animate-pulse bg-accent/20 text-accent ring-1 ring-accent' : 'text-muted hover:text-text'}`}
      title={learning ? 'Learning : move a control on any node of the mesh (click to stop)' : 'Learn from the mesh : move a control on any node, it is wired to the first free Meta knob (named after it)'}
    >
      {learning ? 'move something…' : 'learn → Meta knob'}
    </button>
  )
}

/** Where a new wire into datacomposa goes : this computer, or this session. */
function NewWiresScope(): JSX.Element {
  const scope = useDfNewWireScope()
  const seg = (v: 'computer' | 'session', label: string): JSX.Element => (
    <button onClick={() => setDfNewWireScope(v)} className={`no-sheen px-1 leading-none ${scope === v ? 'bg-accent2/20 text-accent2' : 'text-muted hover:text-text'}`}>
      {label}
    </button>
  )
  return (
    <span
      className="flex shrink-0 items-center gap-1 font-mono text-[9px] text-muted"
      title="Where a wire you make into datacomposa goes : this computer (every session) or this session (saved with it). A wire made from the mesh (another node, the visualizer, a scene) is this computer's."
    >
      new wires
      <span className="flex overflow-hidden rounded ring-1 ring-border">
        {seg('computer', 'PC')}
        {seg('session', 'SESSION')}
      </span>
    </span>
  )
}
