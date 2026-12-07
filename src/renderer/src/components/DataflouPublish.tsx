// What datacomposa shows the dataflou mesh : ONE node, carrying only what is ticked
// here (modelled on Palinopsia's DataflouPublish). Each group (Transport, Meta
// knobs, Scenes, each Instrument) is ticked whole (it then follows the group : a new
// scene or Parameter appears by itself) or opened to tick single parameters.

import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { applyDataflou, useDataflouStatus } from '../dataflou'
import { DF_DEFAULT_PUBLISH, dcLayout, type DcGroup } from '@shared/dataflou'

export function DataflouPublish(): JSX.Element {
  const session = useStore((s) => s.session)
  const st = useDataflouStatus()
  const publish = st.config.publish
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const groups = useMemo(() => dcLayout(session).groups, [session])
  const pub = useMemo(() => new Set(publish), [publish])
  // on the mesh for the open session only (its wires need them; never saved here)
  const sessionPub = useMemo(() => new Set(st.running ? st.sessionPublished ?? [] : []), [st.running, st.sessionPublished])

  const write = (next: Set<string>): void => void applyDataflou({ publish: [...next] })
  const isOn = (g: DcGroup, path: string): boolean => pub.has(`g:${g.key}`) || pub.has(`p:${path}`)
  const countOn = (g: DcGroup): number => (pub.has(`g:${g.key}`) ? g.items.length : g.items.filter((i) => pub.has(`p:${i.path}`)).length)

  const toggleGroup = (g: DcGroup): void => {
    const next = new Set(pub)
    // as it shows : all of it ticked (whole or one by one) unpublishes it all
    const all = pub.has(`g:${g.key}`) || (g.items.length > 0 && countOn(g) === g.items.length)
    for (const i of g.items) next.delete(`p:${i.path}`)
    if (all) next.delete(`g:${g.key}`)
    else next.add(`g:${g.key}`)
    write(next)
  }
  const toggleItem = (g: DcGroup, path: string): void => {
    const next = new Set(pub)
    if (next.has(`g:${g.key}`)) {
      // the whole group was on : every other one stays, one by one
      next.delete(`g:${g.key}`)
      for (const i of g.items) if (i.path !== path) next.add(`p:${i.path}`)
    } else if (next.has(`p:${path}`)) next.delete(`p:${path}`)
    else next.add(`p:${path}`)
    // every one of them ticked : the whole group (it then follows the group)
    if (!next.has(`g:${g.key}`) && g.items.length > 0 && g.items.every((i) => next.has(`p:${i.path}`))) {
      for (const i of g.items) next.delete(`p:${i.path}`)
      next.add(`g:${g.key}`)
    }
    write(next)
  }

  const total = groups.reduce((n, g) => n + countOn(g), 0)
  const btn = 'rounded border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted hover:text-text'

  return (
    <div className="flex min-w-0 flex-col gap-1 rounded border border-border bg-panel2/40 p-1.5">
      <button
        onClick={() => setOpen(!open)}
        className="no-sheen flex shrink-0 items-center gap-1 self-start font-mono text-[9px] font-semibold uppercase tracking-wide text-text"
        title="Choose what this node shows the mesh : the others can wire only to what is published here"
      >
        <span className={`text-muted transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
        publish
        <span className="font-normal normal-case text-muted">({total})</span>
      </button>
      {st.running && sessionPub.size > 0 && (
        <span
          className="font-mono text-[9px] text-accent2"
          title={`Published while this session is open, because its wires need them : ${[...sessionPub].join(', ')}. Never added to this computer's list : they leave with the session.`}
        >
          + {sessionPub.size} for this session only
        </span>
      )}
      {open && (
        <div className="flex min-w-0 flex-col">
          <div className="mb-1 flex flex-wrap items-center gap-1">
            <button onClick={() => write(new Set(DF_DEFAULT_PUBLISH))} className={btn} title="Publish the Transport and the 32 Meta knobs (the default)">
              Transport + Meta
            </button>
            <button onClick={() => write(new Set(groups.map((g) => `g:${g.key}`)))} className={btn} title="Every group : Transport, Meta knobs, Scenes and every Instrument's Parameters">
              everything
            </button>
            <button onClick={() => write(new Set())} className={btn} title="Publish nothing : the node stays on the mesh, seen but with nothing to wire">
              none
            </button>
          </div>
          {groups.map((g) => {
            const n = countOn(g)
            const state = n === 0 ? 'none' : n === g.items.length ? 'all' : 'some'
            return (
              <div key={g.key} className="flex min-w-0 flex-col">
                <div className="flex min-w-0 items-center gap-1 font-mono text-[9px]">
                  <button
                    onClick={() => toggleGroup(g)}
                    className={`no-sheen flex h-3 w-3 shrink-0 items-center justify-center rounded-sm border text-[8px] leading-none ${
                      state === 'none' ? 'border-border text-transparent' : 'border-accent bg-accent/20 text-accent'
                    }`}
                    title={state === 'all' ? `Unpublish ${g.label}` : `Publish all of ${g.label} (and what it gains later)`}
                    aria-label={`${g.label} : ${state}`}
                  >
                    {state === 'all' ? '✓' : state === 'some' ? '–' : ''}
                  </button>
                  <button
                    onClick={() => setExpanded(expanded === g.key ? null : g.key)}
                    className={`no-sheen min-w-0 flex-1 truncate text-left ${state === 'none' ? 'text-muted' : 'text-text'} hover:text-accent`}
                    title="Choose its parameters one by one"
                  >
                    {g.label}
                  </button>
                  <span className="shrink-0 text-muted">
                    {n}/{g.items.length}
                  </span>
                </div>
                {expanded === g.key && (
                  <div className="ml-4 flex min-w-0 flex-col">
                    {g.items.map((i) => (
                      <label key={i.path} className="flex min-w-0 cursor-pointer items-center gap-1 font-mono text-[9px]">
                        <input type="checkbox" checked={isOn(g, i.path)} onChange={() => toggleItem(g, i.path)} className="h-2.5 w-2.5 shrink-0 accent-accent" />
                        <span className={`min-w-0 truncate ${isOn(g, i.path) ? 'text-text' : 'text-muted'}`} title={i.path}>
                          {i.label}
                        </span>
                        <span className="shrink-0 text-muted">{i.path.split('/').slice(-1)[0] !== i.label ? i.path.split('/').slice(-1)[0] : ''}</span>
                        {i.source && <span className="shrink-0 text-accent2" title="Also a source : the mesh can read it">↗</span>}
                        {!isOn(g, i.path) && sessionPub.has(i.path) && (
                          <span className="shrink-0 text-accent2" title="Published for the open session only : its wires need it. Tick it to keep it published on this computer.">
                            session
                          </span>
                        )}
                      </label>
                    ))}
                    {g.items.length === 0 && <span className="font-mono text-[9px] text-muted">nothing in it now</span>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
