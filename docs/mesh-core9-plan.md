# The compositor on dataflou core 9 — rebinding plan

Written 2026-11-28. Replaces the mesh part of `merger-analysis.md` (the
sidecar plan) and the TypeScript port shipped in v0.6.7.

## Why

- v0.6.7's mesh node is a TypeScript port of **core 8 / protocol 2**. Since
  **core 9.0** (2026-11-18) nodes on another major version "see each other
  without talking" (124_dataflou `CHANGELOG.md`). Current dataflou is **core
  9.3, protocol 4** (2026-11-24): the Dataflou macOS app, the iPad app, the
  Max package, the Arduino / Python / Swift / C / C++ / openFrameworks
  libraries, `dataflou-node` and Palinopsia 1.3.6 all refuse the compositor.
- Alex's own docs say the TypeScript port fell behind (`docs/api-hote.md`,
  "ce qui a fait décrocher le port TypeScript"). The protocol moved three
  times in a month; a hand-written port can't follow that.
- The library now has a stable host API for exactly this: **the C ABI**
  (`capi/include/dataflou_c.h`, C API 0.6). For Node / Electron,
  `api-hote.md` names N-API over the C ABI, or a running node's WebSocket.
  A new core then arrives as a re-vendored copy, not as a rewrite.

## Choice: reuse Palinopsia's addon

Palinopsia already made this move (v1.3.6, 2026-11-25; decisions and
measurements in `palinopsia/docs/dataflou-9.3.md`). Its addon is the
compositor's starting point, not something to redo:

- `palinopsia/native/dataflou/`: `df_addon.cc` (1 271 lines, N-API, so one
  build works across Electron versions), `binding.gyp` (node-gyp, compiles
  the core from source on Windows / macOS / Linux), `sdk/` (core 9.3 + its
  libraries, vendored and pinned, licences included), `VENDOR.md`,
  `scripts/vendor-dataflou.mjs` to refresh it.
- JS side: `palinopsia/src/main/dataflou/addon.ts` (`open / go / drain /
  call / close`, ops `set`, `watch`, `tree`, `world`, `monitor`, `connect`,
  `disconnect`, `listen`, `setRemote`, `scene`, `transform`, `stats`,
  `identify`, `locate`, `halt`, `forget`, ...).
- **Threading settled by measurement**: each node polls on the addon's own
  thread every 4 ms; commands are queued and answered by a promise; events
  come back in batches. Main-process timer and utility process were measured
  and rejected (jitter / Windows 15.6 ms timer).
- **Windows is not blocked**: the vendored core is branch `windows-9.3` and
  builds with MSVC through node-gyp. No prebuilt `libdataflou` needed, and
  no glibc 2.38 floor (CI compiles on its own Ubuntu runner).
- The two core fixes Palinopsia found (a restarted source heard at once; a
  restored connection's destination settles when its source is met) are now
  commits `da6bb8a` and `aa60ad6` on `windows-9.3`. Vendor from `aa60ad6`
  or later. **They matter to every other node**: until a node has them, it
  may not hear the compositor for a while after the compositor restarts.

How to share it (decide in phase 1): copy `native/dataflou` into the
compositor as-is (fastest; two copies to keep in step, like the two TS port
copies were), or move it into a small package both apps use (one copy; a
little setup). Recommendation: copy first, extract a shared package once
both apps run on it. Licence note: Palinopsia's addon says
GPL-3.0-or-later and the compositor has no licence file yet; both are
Vincent's, so pick one for the compositor before shipping.

## What maps to what

| Compositor (v0.6.7 `MeshAgent`) | Core 9.3 through the addon |
|---|---|
| identity `{sku, label, universe, enabled}` in `<userData>/dataflou-mesh.json` | `open({name, sku, product, universe, dir})` — **keep the existing sku** so peers recognise the node |
| `replaceLocalParams(decls)` on session change | the tree as a dataflou JSON config, given again (`df_node_apply_json`: removes what's gone, keeps values). Palinopsia measured ~10 KB not returned per re-declare: fine for session loads, not for every edit |
| `instruments/<inst>/<param>` sources (1 num → number, 2–4 → v2/v3/v4, >4 → split children) | `read` sources; >4 numbers → **one array** instead of split children; no 127-node / 32-children cap any more |
| `setLocalValue` from the engine hook | `set` (later dated values for things stamped ahead) |
| `transport/go`, `transport/stop` (momentary bools) | **triggers**. A trigger fed by a fader fires on every change: keep a rising-edge gate like Palinopsia's `TriggerGate` |
| `scenes/<name>` bools (SETVAL true fires) | triggers per scene, **and** the mesh's scene signal: on a scene recall of number n, optionally fire the compositor's scene n (Palinopsia: an option, off by default) |
| `meta/A1…D8` bidir 0..1, inbound → renderer smoother | `readwrite` params + `watch` (same renderer path). Watch only what is connected: watching costs per poll |
| inbound `localValue` events | `value` / `fire` events from `drain` |
| Mesh tab snapshot (nodes, trees, values) | `world`, `monitor` (10 Hz) while the tab is open; refused nodes shown by name and core |
| `+` bind menu (any source) | `connect` / `disconnect` / `listen` (by source name) |
| SETVAL from the tab | `setRemote` |
| Flush offline node | `forget` / `forgetOffline` |
| IDENTIFY | `identify`, `locate` ("show me where") |
| — | new: per-destination state (bound / waiting / grounding / free), `stats` (latency / loss), `transform` (range + curve per connection — the compositor's curve UI fits), `halt` (mesh-wide stop ↔ Panic, by choice) |
| our `subscriptions.json` | gone: the core keeps its connections under `dir` |

The renderer contract (`MeshSnapshot`, `mesh:*` IPC, `MeshAction`) stays;
`MeshAgent` swaps its backend. New fields (destination state, link stats,
transforms, scene state) are added to the snapshot.

Workarounds of the TS node that go (re-check each, don't carry it): single
DECLARE frame limits, node caps, redial / re-browse, STREAMREQ monitors,
momentary bools for actions, the hand-made mDNS rules (the core's PAL does
discovery now).

## Build and packaging

- `native/dataflou/` in the compositor, built in each CI job before
  electron-builder (`npx node-gyp@11 rebuild --target=<electron version>
  --dist-url=https://electronjs.org/headers --arch=...`), unpacked from the
  asar like `@julusian/midi`, loaded with `process.dlopen`. Like Palinopsia:
  a failed build leaves the Mesh tab saying MISSING and never blocks a
  release.
- **macOS differs from Palinopsia**: the compositor ships a universal DMG,
  Palinopsia arm64 only. Build x64 and arm64 and `lipo` them, then sign
  (ad-hoc is enough for arm64 to load).
- Show the core and C API versions in the Mesh tab.
- `.node` files are git-ignored: build or copy per checkout.

## Tests

- `npm run test:mesh` keeps its fixture and its checks, against **Alex's
  `dataflou-node` 9.3** (or two compositor nodes) instead of `dfhost`
  (core 8, obsolete). Palinopsia's `tools/dataflou-test/run.mjs` (57
  checks, private universe, optional soak) is the model.
- New checks: triggers (GO / Stop / scene), the scene signal, arrays, a
  connection curve, destination states, `monitor` values in the snapshot,
  and a **cross-machine** run (the compositor's mesh has never been tested
  across machines), plus the compositor next to Palinopsia.
- Engine timing unaffected with the node on (measure it, as Palinopsia did).

## Phases

1. **Spike** — the addon copied in, built on Windows; a compositor node seen
   by `dataflou-node` 9.3 and by Palinopsia; quits cleanly. Decide copy vs
   shared package. **Done 2026-11-28**, see "Phase 1 results" below.
2. **Parity** — `MeshAgent` on the addon: everything v0.6.7 does; the TS
   port (`src/main/dataflou/`) and `multicast-dns` removed. **Done 2026-11-28.**
3. **Core 9 features** — triggers, scene signal ↔ compositor scenes,
   arrays, Mesh tab with destination states / link stats / locate / curves.
   **Mostly done 2026-11-28** (Palinopsia's section), see below.
4. **Ship** — CI on the three platforms (universal mac), tests, release
   notes ("every node must be on core 9.1+; v0.6.7 connections don't carry
   over"), and the rename if it happens (same release).

## Decisions and dependencies

- **Vincent**: the new name (and whether it lands with this release); the
  compositor's licence; whether a compositor scene fire also *sends* the
  mesh's scene signal (compositor as cue master) or only answers it; copy
  or shared package for the addon.
- **Alex**: merge `windows-9.3` (with `da6bb8a` and `aa60ad6`); what to do
  with `124_dataflou/typescript/` (frozen at core 8 — remove or mark
  deprecated).
- The mesh-identity file (`dataflou-mesh.json`) carries over; v0.6.7
  connections don't (core 8 ones can't be read by core 9).

## Phase 1 results (2026-11-28)

What is in the working tree (branch `datacomposa`, not committed):

- `native/dataflou/` : Palinopsia's addon, copied. `df_addon.cc`, `binding.gyp`
  and `sdk/` (core 9.3 at `windows-9.3` `6d5c707` + the two fixes, which are now
  `da6bb8a` / `aa60ad6` upstream) are byte-identical to Palinopsia's. Built here
  with `npx node-gyp@12 rebuild --target=33.4.11 --dist-url=https://electronjs.org/headers --arch=x64`;
  `build/` is git-ignored. Loads in Node and in Electron 33.4.11 : core 9.3, C API 0.6.
- `src/main/dataflou9/addon.ts` (Palinopsia's loader and `DfNative`) and
  `types.ts` (the types and `dfTreeJson`), copied. Nothing in the app uses them yet.
- `test/mesh/` (was `test/mesh9/`) : `npm run test:mesh`, 25 checks, green three runs in a row, in a
  private universe, against Alex's `dataflou-node` 9.3 (rebuilt from
  `windows-9.3` `aa60ad6`) and a second addon node standing in for Palinopsia.

What the checks show : the two meet both ways (`dataflou-node`'s own `ls` lists
datacomposa); each reads the other's tree; a Meta knob listens to
`dataflou-node`'s LFO by name; `dataflou-node`'s destination is wired to our BPM
from our side, with the core's range mapping (20..300 to 0..100 exact); a 9-float
array arrives whole; GO and a scene fire as triggers, once each, never doubled;
the node quits (seen absent) and comes back with the same sku, its listen and
`dataflou-node`'s connection both restored by the core.

**Decision : copy, not a shared package, for now.** Keep the copy identical to
Palinopsia's (`cmp` / `diff -r` before changing either); extract one package
when both apps run on it and it has changed once.

Learned for phase 2 :

- A trigger reports firings only when it is also watched (`watch` as well as
  `triggers`), as Palinopsia does.
- Reading another node's live values needs `monitor` on (what the Mesh tab will do
  while it is open). A quick read of a remote array gives its length; its
  elements come as array events to a destination of ours.
- A stream sends on change : a value set before a connection exists is not
  re-sent when it is made. Set (or publish) values after connecting; check how
  the engine's emits cover this.
- `dataflou-node`'s console is buffered when piped : read it after it quits.

Not covered yet : the Palinopsia app itself (only its module), the visualizer,
another machine, macOS and Linux builds of the addon, engine timing with the
node on, and anything of the real `MeshAgent` (phase 2).

## Phases 2 and 3 (2026-11-28) : the app on 9.3, with Palinopsia's section

Vincent : "Like in Palinopsia, make it able to choose which parameters it declares on
the mesh. Make its dataflou section take as many features from Palinopsia as
possible" and "update datacomposa to dataflou core 9.3 so I can use it with the
other apps". Decided with him : default publish Transport + Meta knobs; wires
saveable per session (PC / SESSION); a "mesh scenes recall ours" option, off.

- `src/shared/dataflou.ts` : Palinopsia's shared vocabulary (types, wires, status) +
  datacomposa's tree, `dcLayout(session)` (groups transport / meta / scenes /
  `inst:<instrument>`, the same paths as v0.6.7) and `dcTree(layout, publish)`.
- `src/main/dataflou9/` : `node.ts`, `wires.ts`, `visualizer.ts`, `address.ts`
  copied from Palinopsia; `index.ts` is datacomposa's glue (settings and sku in
  `<userData>/dataflou-mesh.json`, the tree from the session, values out from the
  engine, values in to the renderer once a frame, the status).
- Renderer : `dataflou.ts` (the bridge : Meta knobs with smoothing and glide back,
  GO / Stop / scenes as triggers, watches, session wires), `DataflouSection.tsx`
  and `DataflouPublish.tsx` in Pool > Mesh. `session.dataflouWires` saved with the
  session. `resources/dataflou-visualizer` (Alex's page, copied from Palinopsia).
- Removed : the TS port, `dataflouMesh.ts`, `MeshPanel.tsx`, the core-8 test,
  `multicast-dns` / `dns-packet`. Added : `ws`.
- A Meta knob played by the mesh drives the smoother at once and commits the
  knob's stored value at most 4 times a second (each session change sends the
  whole session to main; a 30 Hz source on a 7.7 MB session ran the renderer to
  2.7 GB). The app does not echo a value the mesh just played (300 ms).

Checked : typecheck; `npm run test:mesh` 25/25; an app-level run of the built app
(isolated test copy, CDP) next to `dataflou-node` 9.3 and an addon node, 21/21
(publish default 37, scenes added, a Meta knob bound to the LFO, a scene fired
from the mesh plays and the transport says so, Stop, a wire moved to the session,
the section, off); the visualizer page and its socket; a Windows `--dir` package
(addon unpacked, visualizer in resources).

Not done or not checked : learn from the mesh (Palinopsia's "learn"), link stats
per node, the Palinopsia app itself next to datacomposa, another machine, macOS and
Linux builds (CI only), engine timing with the node on.

## 2026-12-07

- **Synced with Palinopsia** (its dataflou fixes since the copy) : `native/dataflou`
  again byte-identical (core 9.3 + three fixes; the third, an element of another
  node's array playing a trigger, adds `df_world_element.cc`); the visualizer's
  socket error no longer reaches the main process; the name and the universe are
  cut to the bytes the core takes (a long name with accents kept the node off the
  mesh). `npm run test:mesh` 25/25 on the rebuilt addon.
- **Next to the real Palinopsia app** (both isolated test copies, one universe) :
  13/13. Each sees the other and reads its tree; datacomposa's Meta knob A1 plays
  Palinopsia's Macro 1 (bound, live); Palinopsia's Macro 2 plays datacomposa's A2;
  each sees the other leave.
- **Learn from the mesh** (Palinopsia's learn) : "learn → Meta knob" in the
  connections header; the control that moves the most on any node is wired to the
  first free Meta knob. A free knob : no wire into it, still named "Knob N", with no
  destination or only the default one every new knob has (the old test, "no
  destination", never matched : "◈ a free Meta knob" said "all in use"). 7/7 against
  `dataflou-node`'s LFO.
- dataflou main moved after 9.3 (the "tease", C API 0.8, a peer that calls back
  after 10 s, Bonjour fixes), no release yet; `windows-9.3` still not merged there.
  Re-vendor when a release (or the Windows merge) lands, in Palinopsia and here
  together.
