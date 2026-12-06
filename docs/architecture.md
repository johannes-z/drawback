# Architecture — API-first extensible infinite canvas library

> The original architecture plan (milestone M0), kept for its decisions and rationale. Current status lives in the [roadmap](./roadmap.md) and the [ADRs](./adr/).

> Working title: **neo-excalidraw** (placeholder; not a package name or brand). Package names below use `@<scope>/…` as a placeholder.
>
> Status: milestones M1–M14 are implemented (see the [roadmap](./roadmap.md)). Benchmark deviations are documented in [benchmarks](./benchmarks.md); the Fumble pilot is recorded in ADR 0012.
> "The spec" and section numbers like §16 refer to the original requirements prompt, which is no longer kept in the repository.

---

## 0. Decision log

### Decided (2026-11-29)

| #   | Decision                             | Choice                                                                                                                                         |
| --- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Rendering backend                    | **Canvas 2D** for scene and overlays, behind a narrow renderer seam so a WebGL/WebGPU backend for heavy raster layers can be added later       |
| D2  | DOM/React content in custom elements | **Yes, opt-in HTML layer.** Canvas rendering is the primary contract; HTML views are an addition with documented limits                        |
| D3  | License                              | **MIT**                                                                                                                                        |
| D4  | First release scope                  | **Engine + Fumble needs** (see Appendix B). Elbow connectors, minimap polish and hand-drawn style move to v1.x; Excalidraw import is not planned (M10) |
| D5  | Groups and layers                    | **Groups may span layers.** Group membership is a relation separate from the layer tree                                                        |
| D6  | Permission representation            | **Namespaced capability strings** in API and documents; compiled to a dynamic bitset internally                                                |
| D7  | Undo with remote changes             | **Local-only undo with field-level rebase.** Fields changed remotely since are skipped and reported; host can replace the policy               |
| D8  | Browser support                      | **Evergreen, ~2 years**: Chrome/Edge/Firefox from the last ~24 months, Safari 17+ (macOS, iPadOS, iOS)                                         |

### Proposed defaults (adopted unless rejected; each becomes an ADR)

| #   | Topic              | Proposal                                                                                                                                             |
| --- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Packages           | 4 packages: `core` (DOM-free), `canvas` (browser view), `react`, `ui`                                                                                |
| P2  | Document storage   | Normalized record store (elements, layers, groups, assets), immutable records, fractional-index ordering                                             |
| P3  | Change sets        | Field-level ops (`put` / `patch` / `delete`) with optional `prev` values, transaction id, origin, format version                                     |
| P4  | Schema validation  | Accept any **Standard Schema** validator (zod, valibot, arktype) from consumers; built-ins use valibot                                               |
| P5  | State subscription | Small internal reactive store; public API exposes `get`/`subscribe(selector)`/events, never the reactive primitive                                   |
| P6  | Text               | Canvas-rendered plain text with per-element style; editing through a transformed `<textarea>` in the HTML layer. Rich text deferred                  |
| P7  | Shape labels       | Text inside shapes and on connectors is a **property of that element**, not a separately bound text element                                          |
| P8  | Eraser             | Whole-element erase in v1; partial freehand erase in v1.x                                                                                            |
| P9  | Tooling            | Bun workspaces, tsdown builds, oxlint, `bun fmt`, bun test (unit), Playwright (browser, e2e, visual, bench), api-extractor (API reports), Changesets |
| P10 | Code comments      | Follow the spec (§3): comments only for non-obvious constraints. _(Note: Fumble's AGENTS.md is stricter — see Q10.)_                                 |

---

## 1. Understanding and boundaries

**What we build:** a framework-agnostic TypeScript engine for interactive 2D infinite canvases whose **public API is the product**. An Excalidraw-like whiteboard editor ships as an optional consumer of that API. The first host is Fumble (a VTT), but nothing in the library knows about tokens, GMs, fog, or characters.

**In scope**

- Document model with built-in and custom element types registered through the same mechanism.
- Commands, transactions, change sets, local history, external sync hooks, presence, transient overlays.
- Canvas 2D rendering, viewport, hit testing, tools, selection/transform, snapping, grid math.
- Layers (nested), cross-layer groups, capability-based permissions with a host resolver.
- URL-based asset management with host-provided resolvers and upload handlers.
- React bindings and an optional default UI.
- A playground, a custom-UI example, a two-editor multiplayer example, and a benchmark app.

**Out of scope (by design)**

- Networking, transports, servers, CRDT/OT, auth, roles, persistence, conflict resolution.
- VTT rules (movement, distance, vision, fog, initiative). These are extension _tests_, not features.
- Plugin marketplace or dynamic package loading. Plugins are plain TS modules.
- Sandboxing plugins. Plugins are trusted host code and are documented as such.
- Client-side permissions as a security boundary. The host must filter data server-side.

**Lessons from the current Fumble integration** (`excali-vtt`): it vendors Excalidraw with three source patches (pre-commit veto, move-only elements, link-edit capture), hides UI with `!important` CSS on internal class names, intercepts paste/drop/double-click in the capture phase, diffs `BinaryFiles` on every `onChange`, `JSON.stringify`-diffs ephemeral increments for live drag sync, clones every element before handing it to Excalidraw, tweens remote moves by calling `updateScene` with every element each frame, fakes remote lasers as cursorless collaborators, converts pointer positions to screen pixels, keeps hidden editor instances mounted to preserve history, stores images as base64 in the scene, and has a likely asset leak (GM-layer images broadcast to all players). Appendix A maps each of these to the API that replaces it. That mapping is an acceptance test for the API.

---

## 2. Missing, ambiguous or contradictory requirements

Each item lists the proposed resolution. Items needing input are repeated in §13.

1. **"Every action through the API" vs. "every action through commands".** The spec asks for both domain APIs (`editor.elements.update`) and a command registry. _Resolution:_ domain APIs are the primitive; commands are named, discoverable wrappers (`core.group`, `core.bringForward`) used by UI, shortcuts, context menus and a command palette. Every built-in command calls only public domain APIs.
2. **Undo vs. permissions.** Undo of a local change may be denied later (permissions changed). _Resolution:_ undo is a normal local transaction and is permission-checked; denied entries are skipped with a `history.conflict` event.
3. **View mode vs. authoritative updates.** _Resolution:_ modes are restriction presets applied to _local_ origins only. Authoritative application is an explicit, separate entry point (`editor.sync.applyChanges(cs, { trust: "authoritative" })`).
4. **"Snap automatically enabled with grid" vs. independent settings.** _Resolution:_ `grid.enabled` and `snapping.grid` are independent; enabling the grid through the default command sets both unless the host configured otherwise.
5. **Laser pointer allowed in view mode but "use transient tools" is a permission.** _Resolution:_ `core.transient.laser` is a capability evaluated on the editor scope, not on elements; view mode does not remove it by default.
6. **Hidden elements and data access.** Hiding prevents rendering, hit testing, selection, clipboard, minimap and restricted export locally — but the data is still in memory. Documented loudly; the API helps hosts filter (`document.query`, `assets.referencedBy`).
7. **Blob URLs vs. instant image feedback.** _Resolution:_ pending assets are local runtime state; the document's asset record carries `status: "pending"` without a URL until the host uploader returns a durable `src` (see §8.5).
8. **Ctrl-drag disables snapping vs. Ctrl for duplicate/zoom on some platforms.** Excalidraw uses Alt for duplicate and Ctrl/Cmd+wheel for zoom. _Resolution:_ snapping-disable modifier defaults to `Mod` (Ctrl, Cmd on macOS) during drag only; configurable.
9. **Groups spanning layers (D5) and z-order.** Groups have no z-order of their own; members keep their per-layer order. Group "bring to front" brings each member to the front of its own layer.
10. **Hand-drawn rendering must be deterministic.** Each element stores a `seed`; roughness rendering derives all randomness from it. (Feature itself is v1.x per D4; the `seed` field is in the v1 format so documents don't need migration.)
11. **"Do not serialize transient state" vs. "optional viewport information".** _Resolution:_ `serialize()` returns document data only; `exportFile()` can add a separate, optional `view` block (viewport, grid display prefs) that loaders may ignore.
12. **Custom export behavior for HTML elements.** HTML views cannot be rasterized reliably. _Resolution:_ an element with an HTML view must also provide a canvas `draw` (used for export, minimap, thumbnails) or it exports as its fallback representation; this is reported in the export result.
13. **Spec lists `editor.interactions` in the example but not in the API sketch.** _Resolution:_ include `editor.interactions` (previews, active gesture state).
14. **Comment policy contradiction** between spec (§3: comments for non-obvious constraints) and Fumble's AGENTS.md (no comments). See Q10.

---

## 3. Architectural alternatives and trade-offs

### 3.1 Rendering backend (decided: D1)

| Option                | Pros                                                                                                                                        | Cons                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Canvas 2D** ✅      | Best text quality, `Path2D`, simple immediate-mode API custom renderers can use directly, trivial PNG export, low memory, universal support | CPU-bound fill rate at very high element counts; large rasters cost memory/bandwidth                                  |
| WebGL (PixiJS v8)     | Highest sprite throughput, cheap transforms                                                                                                 | Text/vector fidelity, custom renderers must learn a scene graph, SVG export needs a parallel path, large dependency   |
| WebGPU                | Future-proof compute                                                                                                                        | Firefox Linux/Android still incomplete in 2026; immature 2D vector stacks for JS (Vello has no maintained JS binding) |
| SVG/DOM               | Free export and DOM events                                                                                                                  | Collapses beyond a few thousand nodes                                                                                 |
| CanvasKit (Skia wasm) | Excellent quality and features                                                                                                              | ~2.5–3 MB compressed wasm; heavy for a core dependency                                                                |

**Seam:** element renderers are registered per backend key (`canvas2d` in v1). A future WebGL backend could render raster-heavy layers (battlemaps, tokens) natively and fall back to rendering `canvas2d` drawers into textures for everything else. Layers can carry a backend hint later; nothing in the document model references the renderer.

### 3.2 Custom element rendering and DOM content (decided: D2)

Canvas stack per mounted view, bottom to top:

1. **Scene canvas** — all document elements, culled, redrawn when document/viewport/runtime state is dirty.
2. **HTML layer** — absolutely positioned container with a CSS transform matching the viewport; custom elements with an `html` view mount here; the text editor lives here.
3. **Overlay canvas** — selection, handles, previews, snapping guides, remote cursors, laser trails, host overlays. Redrawn independently at rAF.

Implications of HTML views (documented limits):

- **Z-order:** HTML views always paint below the overlay canvas. Since M14 they interleave with canvas elements in render order: a canvas element that overlaps an HTML view below it is drawn on an extra scene canvas ("band") above that view, up to `htmlBands` canvases (ADR 0014). In v1.0 they painted above all scene-canvas elements.
- **Clipping/masks:** HTML views are clipped by the editor viewport only, not by image masks or layer clips.
- **Transforms:** position/rotation/scale via CSS `transform`; very small zoom levels may hide HTML views (`html.minZoom`).
- **Hit testing:** the element's canvas geometry is authoritative for selection; the HTML view receives pointer events only in "interactive" state (e.g., element is selected or the region is declared interactive), otherwise `pointer-events: none`.
- **Export/minimap/thumbnails:** require the canvas `draw` fallback.
- **Performance:** HTML views are culled (unmounted or `content-visibility: hidden`) outside the viewport; documented guidance: hundreds, not tens of thousands.

### 3.3 State management and subscriptions (P5)

| Option                                                                 | Notes                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event emitter only                                                     | Simple; consumers must diff themselves. Rejected as sole mechanism.                                                                                                                                                              |
| Signals library (public)                                               | Very granular, but leaks a reactive paradigm into the API contract.                                                                                                                                                              |
| **Internal reactive store + selector subscriptions + typed events** ✅ | Public surface: `get()`, `subscribe(selector, listener, equals?)`, per-record subscriptions, typed events. React uses `useSyncExternalStore`. The internal primitive (atoms/computed, ~200 lines) stays private and replaceable. |

### 3.4 Document and change-set representation (P2, P3)

- **Snapshot diffing** (Excalidraw-style arrays + versions): simple loading, but costly diffing and no transaction boundaries. Rejected.
- **CRDT-native model** (Yjs/Automerge): conflict-free, but imposes a framework (spec forbids). Rejected as core; possible as a host adapter.
- **Normalized records + explicit op-based change sets** ✅: O(changed) notifications, natural transaction boundaries, field-level conflict detection, easy to map onto any transport or CRDT by the host.

### 3.5 Groups (decided: D5) — cross-layer relation

- Elements reference their innermost group (`groupId`); groups reference a parent group. Layers own z-order; groups own _membership_ only.
- Consequences accepted: the layers panel shows group nodes inside each layer where the group has members, marked as "split" when members live in several layers; a separate "Groups" view lists the group hierarchy. Group-level transforms apply to all members regardless of layer.

### 3.6 Permissions (decided: D6)

Capabilities are strings (`core.move`, `core.edit.props`, `fumble.token.hp`). At registration they're interned into indices; effective permission sets are bitsets (`Uint32Array`), so checks are O(1) without the 31/53-bit limit or plugin bit collisions. Serialized documents contain only strings.

### 3.7 History (decided: D7)

Snapshot undo is invalid in multiplayer. Local history stores inverse patches per local transaction; undo reverts a field only if its current value still equals what that transaction set. Otherwise the field is skipped and a conflict is reported. Deleted records are restored only if the id is unused. The policy is replaceable (`history.setPolicy`).

### 3.8 Text editing (P6)

| Option                                           | Notes                                                                                                                                                 |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Canvas text + `<textarea>` editor overlay** ✅ | Native IME, keyboard layouts, clipboard, spellcheck; canvas measurement drives layout so editing and rendering match. Excalidraw proves the approach. |
| `contenteditable`                                | Needed for rich text; much harder to keep consistent. Deferred with rich text.                                                                        |
| Custom canvas text editor                        | Must reimplement IME/selection/accessibility. Rejected.                                                                                               |

---

## 4. Evaluation of existing libraries (verified 2026-11-29)

### 4.1 Foundations considered and rejected

| Library                | Version / license          | Verdict                                                                                                                                                                   |
| ---------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tldraw SDK             | 5.6.x, proprietary license | Production use requires a license key; hobby keys force a watermark. Incompatible with an MIT library. Good architectural reference (records, signals, shape utils) only. |
| @excalidraw/excalidraw | 0.18.1, MIT                | Reference for UX, text wrapping, binding heuristics, shortcuts. Algorithms may be adapted with attribution. Not a reference for API or data model.                        |
| PixiJS                 | 8.x, MIT                   | Rejected as v1 base (D1). Candidate for a future raster backend.                                                                                                          |
| Konva / Fabric.js      | 10.x / 7.x, MIT            | Object-oriented scene graphs with their own event and serialization models; would become accidental public contracts and duplicate our document model.                    |
| Paper.js               | 0.12.x, MIT                | Maintenance mode.                                                                                                                                                         |
| CanvasKit              | 0.42, BSD-3                | Too heavy for core.                                                                                                                                                       |

### 4.2 Subsystem dependencies (proposed)

| Need                                  | Library                           | License           | Use                                                                           |
| ------------------------------------- | --------------------------------- | ----------------- | ----------------------------------------------------------------------------- |
| Freehand strokes with pressure        | perfect-freehand 1.2              | MIT               | v1                                                                            |
| Dynamic spatial index                 | rbush 4                           | MIT               | v1 (flatbush is static; rejected for an editable scene)                       |
| Ordering keys                         | fractional-indexing 4 (rocicorp)  | CC0               | v1                                                                            |
| Schema validation (built-ins)         | valibot 1.x                       | MIT               | v1; consumers may use any Standard Schema validator                           |
| Hand-drawn style                      | roughjs 4.6                       | MIT               | v1.x                                                                          |
| Curve math                            | bezier-js 6 (or own small module) | MIT               | evaluate during connectors                                                    |
| Polygon boolean/offset                | clipper2-js                       | Boost             | v1.x (partial erase, masks)                                                   |
| SVG sanitization (export of user SVG) | DOMPurify 3                       | Apache-2.0 option | v1.x; SVG assets render via `<img>`/`ImageBitmap`, which does not run scripts |
| React                                 | react ≥ 18                        | MIT               | peer dependency of `react` and `ui` only                                      |

All are MIT-compatible. A license check runs in CI (`bun pm ls` + allowlist script).

### 4.3 Tooling

| Tool                                                                         | Why                                                                             |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Bun workspaces                                                               | Required; same as Fumble                                                        |
| tsdown                                                                       | Library builds with bundled `.d.ts` (tsup is unmaintained and points to tsdown) |
| TypeScript strict + `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` | Public API precision                                                            |
| oxlint + `bun fmt`                                                           | Same as Fumble; restricted-import rules enforce package boundaries              |
| bun test                                                                     | Pure `core` unit tests (fast, no DOM)                                           |
| Playwright                                                                   | Browser integration, e2e, visual regression, benchmarks                         |
| api-extractor                                                                | Checked-in API reports; any public API change shows in review                   |
| Changesets                                                                   | Versioning and changelogs                                                       |

### 4.4 Browser feature baseline (D8)

Required: Pointer Events, `Path2D`, `roundRect`, `createImageBitmap`, `ResizeObserver`, `Intl.Segmenter`, CSS `@layer`, `FontFace`. Feature-detected: `getCoalescedEvents`, `getPredictedEvents`, `OffscreenCanvas` (only if profiling shows value), clipboard read of images.

---

## 5. Recommended technical architecture

### 5.1 Module map

```
@<scope>/core      (no DOM; runs in browser, Bun/Node, workers — hosts can validate change sets server-side)
  model/          records, ids, ordering, schemas, element registry, unknown elements
  tx/             transactions, change sets, validation, derived updates (bindings), events
  history/        local history, rebase policy
  geometry/       vectors, matrices, shapes, bounds, intersections   (subpath export)
  grid/           square/hex/dot math                                (subpath export)
  spatial/        R-tree index, hit testing, queries
  permissions/    capability registry, resolver pipeline, cache
  viewport/       camera math, constraints, transitions
  selection/      selection state, transform math, handles model
  input/          normalized input events, router, keymap, commands
  tools/          tool framework + built-in tools (DOM-free)
  snapping/       strategies, targets, guides
  assets/         asset records, resolver/uploader contracts, load state machine (no decoding)
  sync/           applyChanges, previews, presence state, overlays state
  plugins/        plugin lifecycle
  io/             serialize, migrate, clipboard format

@<scope>/canvas    (browser)
  view/           mount, resize, DPR, render scheduler, culling
  render/         Canvas2D renderer, built-in element drawers, overlay drawers, minimap renderer
  dom-input/      PointerEvent/keyboard/wheel/gesture adapter → core input
  html-layer/     HTML element views, text editor
  assets-browser/ image decode, ImageBitmap cache, large-image tiling, object URL lifecycle
  clipboard/      system clipboard + drag-and-drop adapters
  export/         PNG, SVG

@<scope>/react     <EditorView>, hooks, React HTML element views, context
@<scope>/ui        default editor UI (toolbar, panels, menus, minimap UI, themes, i18n)
```

### 5.2 State ownership

| State                 | Owner                     | Persisted             | History     | Synced via          | Notes                                  |
| --------------------- | ------------------------- | --------------------- | ----------- | ------------------- | -------------------------------------- |
| Document records      | `editor.document`         | yes (`serialize`)     | yes (local) | change sets         | Only mutated by transactions           |
| User preferences      | host (`editor.config`)    | host decides          | no          | —                   | Tool defaults, theme, shortcuts        |
| Viewport              | `editor.viewport`         | optional `view` block | no          | presence (optional) |                                        |
| Selection             | `editor.selection`        | no                    | no          | presence            | Pruned when elements disappear         |
| Interaction state     | `editor.interactions`     | no                    | no          | previews channel    | Gesture, previews, active handle       |
| Element runtime state | `editor.elements.runtime` | no                    | no          | — (host provides)   | External app data driving rendering    |
| Derived render state  | `canvas` view             | no                    | no          | —                   | Geometry caches, Path2D, bitmaps       |
| Asset load state      | `editor.assets`           | no                    | no          | —                   | idle/loading/ready/error/missing       |
| Presence              | `editor.presence`         | no                    | no          | presence channel    | Cursors, selections, lasers, viewports |
| Overlays              | `editor.overlays`         | no                    | no          | —                   | Host and built-in transient drawings   |

### 5.3 Render pipeline

1. Dirty flags set by: committed changes (per record), previews, runtime-state invalidation, asset readiness, viewport, config/theme.
2. rAF scheduler coalesces flags; no rendering on React renders.
3. Scene pass: visible world rect → R-tree query → sort by (layer path order, element order) → draw with per-element cached geometry (`Path2D` keyed by record identity + zoom bucket for zoom-dependent shapes).
4. Optional per-element bitmap cache for expensive drawers (opt-in in the renderer definition with a cache key).
5. Overlay pass on its own canvas at rAF while transient state changes (laser fade, cursors, previews).
6. Large images: decode to `ImageBitmap`, create downscaled levels, tile images above a configurable size (default 4096 px edge). Memory budget is configurable; offscreen levels are evicted LRU.

### 5.4 Input pipeline and priority

DOM adapter normalizes PointerEvents (coalesced samples, pressure, tilt, pointerType, buttons), wheel/trackpad (pinch via `ctrlKey` wheel and Safari gesture events), and keyboard into core `InputEvent`s with screen and world coordinates. Router priority:

1. Active text editing session
2. HTML element view that owns the pointer (interactive state)
3. Overlay handles (selection handles, custom element handles, connector endpoints)
4. Custom element `interactions` on the hit element (can consume or pass)
5. Active tool
6. Viewport gestures (space-drag, middle mouse, pinch, wheel)

Each stage can consume the event. Pointer capture loss and `pointercancel` cancel the active gesture, roll back previews, and emit `interaction.cancel`.

Keyboard handling only applies when focus is inside the editor container (or when the host forwards events via `editor.input.handleKeyDown`). Events whose target is an `input`, `textarea`, `select` or `contenteditable` outside the editor's own text editor are ignored. Letter shortcuts match on `key` with a `code` fallback for non-Latin layouts; `Mod` maps to Cmd on macOS, Ctrl elsewhere.

---

## 6. Package structure and repository layout

```
neo-excalidraw/
  packages/
    core/            @<scope>/core      exports: ".", "./geometry", "./grid", "./testing"
    canvas/          @<scope>/canvas
    react/           @<scope>/react
    ui/              @<scope>/ui        (+ "./styles.css")
  apps/
    playground/      dev playground (Vite + React), public exports only
    custom-ui/       own toolbar, properties panel, layer panel — public exports only
    multiplayer/     two editors + in-memory sync adapter (latency/drop/reorder simulation)
    bench/           reproducible benchmark scenes, run by Playwright
  tests/e2e/         Playwright suites (incl. visual regression)
  docs/
    adr/             architectural decision records (one per D#/P#)
    spec/            document-format.md, change-set.md, clipboard-format.md
    guides/          getting started, custom element, custom tool, plugins, permissions, assets, sync, presence
    api-coverage.md  feature → public API → events → tests → docs
    roadmap.md
  PLAN.md
```

Distribution: ESM only, `"sideEffects": false` (except CSS), `exports` maps with `types` conditions, a `source` condition for workspace development, generated `.d.ts`. SSR-safe: no DOM access at import time in any package; `canvas` touches DOM only in `mount`.

Boundary enforcement:

- `exports` maps expose only entry points; `@internal` declarations stripped from published `.d.ts`.
- oxlint `no-restricted-imports` forbids deep imports (`@<scope>/*/src/**`) in `apps/*` and `ui`.
- A test asserts that `ui` and every app import only package entry points.
- api-extractor reports are checked in; CI fails on unreviewed changes.

---

## 7. Proposed public API

All examples are proposals; names will be finalized in Milestone 1 ADRs.

### 7.1 Lifecycle

```ts
import { createEditor } from '@<scope>/core';
import { builtinElements, builtinTools } from '@<scope>/core';
import { mountCanvas, builtinRenderers } from '@<scope>/canvas';

const editor = createEditor({
  elements: [...builtinElements, tokenElement],
  tools: [...builtinTools, measureTool],
  plugins: [fumbleLayersPlugin],
  permissions: { resolver: fumblePermissionResolver },
  assets: { resolver, uploader },
  document: initialSnapshot, // optional
  config: { grid: { type: 'square', size: 50 }, snapping: { grid: true } },
});

const view = mountCanvas(editor, containerElement, {
  renderers: [...builtinRenderers, tokenRenderer],
});

view.dispose(); // detach DOM; editor state, history and selection survive (remount later)
editor.dispose(); // releases everything; pending async work is aborted via AbortSignal
```

The editor's lifetime is independent of the DOM, so hosts can keep many editors (one per scene) without keeping hidden views mounted.

### 7.2 Namespaces

| Namespace             | Responsibilities (representative methods)                                                                                                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `editor.document`     | `snapshot()`, `load(snapshot, opts)`, `clear()`, `serialize()`, `onChange(cb)`, `get(id)`, `query(filter)`, `revision`                                                                                                                                                      |
| `editor.elements`     | `create`, `createMany`, `update(id, patch)`, `duplicate`, `delete`, `get`, `query`, `bounds(id, kind)`, `hitTest(point, opts)`, `intersecting(rect, mode)`, `setHidden`, `setLocked`, `registerType`, `unregisterType`, `runtime.set/get/invalidate`, `subscribe(id, cb)`   |
| `editor.selection`    | `get`, `set`, `add`, `remove`, `toggle`, `selectAll`, `clear`, `enterGroup`, `exitGroup`, `bounds()`, `transform(op)`, `align`, `distribute`, `flip`, `subscribe`                                                                                                           |
| `editor.transform`    | `move(ids, delta)`, `resize(ids, box, opts)`, `rotate(ids, angle, origin)`, `flip(ids, axis)` — also used by tools                                                                                                                                                          |
| `editor.layers`       | `create`, `rename`, `duplicate`, `delete(id, { moveElementsTo })`, `reorder`, `setParent`, `setVisible`, `setLocked`, `setOpacity`, `active` / `setActive`, `tree()`, `moveElements(ids, layerId)`                                                                          |
| `editor.groups`       | `group(ids)`, `ungroup(groupId)`, `members(groupId, { deep })`, `ancestors(elementId)`, `setLocked`, `rename`                                                                                                                                                               |
| `editor.order`        | `bringForward`, `sendBackward`, `bringToFront`, `sendToBack`, `placeBetween(id, before, after)`                                                                                                                                                                             |
| `editor.viewport`     | `get()`, `set({ x, y, zoom }, { animate })`, `panBy`, `zoomTo(zoom, { around })`, `zoomToFit`, `zoomToSelection`, `centerOn(target)`, `screenToWorld`, `worldToScreen`, `visibleBounds()`, `setConstraints({ bounds, minZoom, maxZoom, allowPan, allowZoom })`, `subscribe` |
| `editor.tools`        | `register`, `unregister`, `activate(id, opts)`, `active`, `cancel()`, `setLocked(bool)` (tool lock), `setAvailable(id, bool)`, `setDefaults(id, style)`, `subscribe`                                                                                                        |
| `editor.commands`     | `register`, `execute(id, args)`, `canExecute(id, args)`, `list()`                                                                                                                                                                                                           |
| `editor.input`        | `keymap.bind/unbind/list/conflicts`, `setEnabled({ shortcuts, wheel, touch, ... })`, `modifiers` config, `handleKeyDown(event)`                                                                                                                                             |
| `editor.transact`     | `transact(fn, { origin, history, id, label, mergeKey })` (see §10)                                                                                                                                                                                                          |
| `editor.history`      | `undo`, `redo`, `canUndo`, `canRedo`, `clear`, `setLimit`, `setPolicy`, `subscribe`                                                                                                                                                                                         |
| `editor.permissions`  | `can(capability, target?)`, `effective(target)`, `registerCapability`, `setResolver`, `invalidate(targets?)`, `subscribe`                                                                                                                                                   |
| `editor.modes`        | `set("edit" \| "view" \| custom)`, `restrictions.add/remove`, `presentation` (zen, headless chrome hints), `subscribe`                                                                                                                                                      |
| `editor.assets`       | `register(asset)`, `addFile(file)`, `addUrl(url)`, `replace(assetId, source)`, `get`, `state(id)`, `load(id)`, `release(id)`, `referencedBy(filter)`, `unreferenced()`, `flush()` (await pending uploads), `onLoad/onError`                                                 |
| `editor.grid`         | `get`, `set`, and pure math (`worldToCell`, `cellToWorld`, `cellCenter`, `cellVertices`, `neighbors`, `snap`) — also importable standalone from `@<scope>/core/grid`                                                                                                        |
| `editor.snapping`     | `configure`, `registerStrategy`, `registerTargetProvider`, `snap(point \| box, context)`, `guides` (current)                                                                                                                                                                |
| `editor.clipboard`    | `copy(ids?)`, `cut(ids?)`, `paste(data, { at, layer })`, `serialize(ids)`, `deserialize(payload)`, hooks `onBeforePaste`                                                                                                                                                    |
| `editor.io`           | `exportJSON`, `importJSON` (validate first, apply atomically or fail), `migrate`; PNG/SVG export lives in `canvas` (`exportImage(editor, opts)`)                                                                                                                            |
| `editor.links`        | `setHandler(fn)`, `resolve(link)`, `open(link, { source })`, `isSafe(url)`, `registerScheme`                                                                                                                                                                                |
| `editor.interactions` | `active`, `onLocalPreview(cb)`, `applyRemotePreview(peerId, preview)`, `clearRemote(peerId)`, events start/update/commit/cancel                                                                                                                                             |
| `editor.presence`     | `setLocal(partial)`, `onLocalChange(cb)`, `update(peerId, presence)`, `remove(peerId)`, `list()`, `subscribe`                                                                                                                                                               |
| `editor.overlays`     | `add(def) → handle { update, remove }`, `list`, `clear(owner?)`                                                                                                                                                                                                             |
| `editor.sync`         | `applyChanges(cs, opts)`, `validate(cs)`, `changesSince(revision)`                                                                                                                                                                                                          |
| `editor.events`       | typed `on(name, cb)` for every event (§7.4), `onError`                                                                                                                                                                                                                      |
| `editor.plugins`      | `use(plugin, config)`, `remove(id)`, `get(id)`, `list()`                                                                                                                                                                                                                    |
| `editor.config`       | `get`, `set(partial)` (runtime-mutable keys only; typed), `subscribe`                                                                                                                                                                                                       |

### 7.3 Synchronous vs asynchronous

- All document, selection, viewport, permission and tool operations are **synchronous** and return results or throw typed errors (`PermissionDeniedError`, `ValidationError`, `UnknownTypeError`, `NotFoundError`, `DisposedError`).
- Batch operations return `{ applied, rejected: [{ id, reason }] }` when called with `{ partial: true }`; otherwise atomic.
- **Asynchronous**: asset loading/uploading, clipboard system access, image export, font loading, animated viewport transitions (return a Promise and accept an `AbortSignal`).

### 7.4 Events and subscription semantics

Event families: `document.change`, `element.create|update|delete` (filterable by id/type/prop), `selection.change`, `viewport.change`, `tool.change|defaults.change`, `layer.change`, `group.change`, `permissions.change`, `interaction.start|update|commit|cancel`, `transaction.commit`, `history.change|conflict`, `pointer.move`, `asset.load|error|state`, `mode.change`, `config.change`, `presence.change`, `error`.

Rules:

- **Channels are distinct**: committed changes (`document.change`, carries a `ChangeSet` and `origin`), local editor state (`selection/viewport/tool/mode/config`), transient (`interaction.*`, `pointer.move`, `presence.change`). Remote changes always emit events (with `origin.kind === "remote"`); nothing is silently suppressed.
- **Ordering**: within one commit — records updated → derived indexes updated → per-record subscribers → slice subscribers → `document.change` → `transaction.commit`. Local state changes caused by the commit (e.g., selection pruning) emit after.
- **Batching**: one notification per transaction, never per field.
- **Reentrancy**: mutations from inside a listener are queued and run as a new transaction after the current dispatch finishes; listeners never observe a half-dispatched state.
- **Unsubscribe**: every subscription returns a disposer; disposing during dispatch prevents further calls to that listener immediately.
- **Errors**: a throwing listener does not affect others or the commit; the error goes to `events.onError`.
- **Granularity**: `editor.elements.subscribe(id, cb, { props: ["x", "y"] })`, `editor.document.watch(selector, cb, equals)`.
- **High-frequency**: `pointer.move` and `interaction.update` are delivered at most once per animation frame by default (configurable to raw).

### 7.5 Configuration mutability

| Init-only (requires new editor)                                                  | Runtime-mutable                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editor id, renderer backend, initial plugin set ordering semantics, id generator | grid, snapping, tool defaults, style defaults, keymap, enabled features/tools, modes and restrictions, zoom/pan constraints, history limit/policy, permission resolver, asset resolver/uploader, theme hints, laser settings, wheel behavior |

Element types, tools, commands, overlays and plugins can be registered and unregistered at runtime.

---

## 8. Document and custom element model

### 8.1 Coordinate systems and transforms

- **World**: infinite, y-down, unbounded negative coordinates, units = CSS px at zoom 1.
- **Screen**: CSS px relative to the view container.
- **Local**: per element; origin at the element's top-left of its unrotated box.
- Element transform: `x, y` (world position of local origin), `w, h` (local box), `rotation` (radians, about box center), `flipX, flipY`. Point-based elements store points in local space.
- Bounds kinds, all available through `elements.bounds(id, kind)`:
  - `geometric` — shape outline,
  - `visual` — including stroke width, arrowheads, shadows (used for culling),
  - `interaction` — hit area incl. tolerance,
  - `selection` — what the selection box frames (may differ, e.g., text or tokens with labels).

### 8.2 Records

```ts
type Record = ElementRecord | LayerRecord | GroupRecord | AssetRecord;

interface ElementRecord<T extends string = string, P = unknown> {
  kind: 'element';
  id: ElementId;
  type: T;
  typeVersion: number; // per-type schema version for migrations
  layerId: LayerId;
  order: OrderKey; // fractional index within the layer
  groupId?: GroupId; // innermost group (groups may span layers)
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  hidden: boolean;
  locked: boolean;
  opacity: number;
  name?: string;
  style?: StyleProps; // shared style schema (stroke, fill, roughness, seed, corner radius…)
  label?: TextContent; // text inside shapes / on connectors (P7)
  link?: Link; // external, internal element ref, or host scheme
  refs?: ElementRef[]; // logical element-to-element references
  permissions?: PermissionOverrides; // { allow?: string[]; deny?: string[] }
  props: P; // type-specific data, validated by the type's schema
  data?: { [namespace: string]: JsonValue }; // host/plugin metadata, namespaced
}

interface LayerRecord {
  kind: 'layer';
  id;
  parentId?: LayerId;
  order;
  name;
  hidden;
  locked;
  opacity;
  permissions?;
  data?;
}
interface GroupRecord {
  kind: 'group';
  id;
  parentId?: GroupId;
  name?;
  locked;
  permissions?;
  data?;
}
interface AssetRecord {
  kind: 'asset';
  id;
  type: 'image' | 'svg' | string;
  src?: string;
  status: 'ready' | 'pending';
  mime?;
  width?;
  height?;
  bytes?;
  hash?;
  data?;
}

interface DocumentSnapshot {
  format: '<placeholder>-document';
  formatVersion: 1;
  id: string;
  meta?: { [k: string]: JsonValue };
  records: Record[]; // array for stable serialization; loaded into a map
  types?: { [type: string]: number }; // type versions used, for migration checks
}
```

Rules:

- Records are plain JSON (no class instances, functions, DOM or renderer objects). Records are immutable; updates create new objects (consumers can compare by identity).
- Ordering: layer tree order (fractional index within parent), then element `order` within layer. Hit testing is the exact reverse of render order.
- IDs: opaque strings, caller-provided or generated (URL-safe, ~21 chars via `crypto.getRandomValues`). Branded types per kind.
- Built-in element types (rectangle, diamond, ellipse, line, arrow, freedraw, text, image) are registered through the same `defineElement` as custom types.

### 8.3 Typing custom elements

Element props are typed through declaration merging, so `editor.elements.create({ type: "token", props })` is checked at compile time:

```ts
declare module '@<scope>/core' {
  interface ElementTypes {
    token: {
      assetId: AssetId;
      characterId: string;
      disposition: 'friendly' | 'neutral' | 'hostile';
      health: { current: number; max: number };
    };
  }
}
```

### 8.4 Element definitions

Split by package so `core` stays DOM-free; one host module can export both halves.

```ts
// core: behavior, geometry, data
export const tokenElement = defineElement({
  type: 'token',
  version: 2,
  schema: tokenPropsSchema, // any Standard Schema validator
  defaults: () => ({ disposition: 'neutral', health: { current: 10, max: 10 } }),
  migrations: { 2: (props) => ({ ...props, disposition: props.disposition ?? 'neutral' }) },
  capabilities: (el) => ({
    move: true,
    resize: 'uniform',
    rotate: false,
    flip: false,
    editText: false,
    bind: true,
    group: true,
  }),
  geometry: {
    shape: (el) => circle(el.w / 2, el.h / 2, el.w / 2), // pure geometry, used for hit test/snap/bounds
    hitTest: undefined, // optional override
    snapTargets: (el) => [center(el)],
    anchors: (el) => compassAnchors(el), // connector binding points
    bounds: undefined, // optional override per bounds kind
  },
  handles: (el, ctx) => [], // custom interaction handles
  interactions: {
    onDoubleClick: (el, ctx) =>
      ctx.commands.execute('fumble.openCharacter', { id: el.props.characterId }),
  },
  assets: (el) => [el.props.assetId], // asset references (for loading, clipboard, export, leak checks)
  capabilitiesProvided: ['fumble.token.hp'], // custom permission flags
  contextMenu: (el, ctx) => [{ id: 'fumble.token.damage', label: 'Damage…' }],
  describe: (el) => ({ label: `Token ${el.name ?? ''}`, icon: 'token' }), // panel name/icon, accessibility
});

// canvas: rendering
export const tokenRenderer = defineRenderer('token', {
  draw(ctx, el, rc) {
    // Canvas 2D context in local space, transform already applied
    const image = rc.assets.image(el.props.assetId); // ready | loading | error states
    const hp = rc.runtime<{ hidden: boolean }>(el.id); // external app state (non-persistent)
    /* ... */
  },
  minimap: (ctx, el, rc) => {
    /* simplified */
  },
  exportSvg: undefined, // optional; falls back to rasterized draw
  html: undefined, // optional HTML view (D2), e.g. via @<scope>/react
  cache: { key: (el, rc) => `${el.props.health.current}`, scope: 'zoom-bucket' },
});
```

- **Capabilities** describe what the element _can_ do (physics). **Permissions** describe what the current actor _may_ do. **Mode restrictions** describe what the editor allows right now. An operation needs all three.
- `capabilities` may depend on element state (e.g., a door that only rotates around a hinge exposes a custom handle instead of `rotate`).
- **External state**: `editor.elements.runtime.set(id, value)` stores non-persistent runtime state and invalidates rendering; no transaction, no history, no sync. `runtime.invalidate(ids | { type })` forces redraw when the host's own store changes.

### 8.5 Assets

- Images reference an `AssetRecord` by id; many elements can share one asset.
- `src` is a durable URL or a host URI (`fumble-asset:123`) resolved by the host `resolver` (`resolve(asset, { signal }) → { url, crossOrigin?, expiresAt? }` or a `Blob`). The engine caches by asset id and resolved URL, dedupes concurrent loads, re-resolves on expiry, aborts on dispose.
- **Adding local files** (paste, drop, picker, API): `assets.addFile(file)` creates the asset record with `status: "pending"` and no `src`; the image is shown immediately from a runtime-only object URL. The host `uploader(file, ctx)` returns the durable `src`; the engine commits a patch (`history: "skip"`, merged with the creating transaction for undo). Without an uploader, the asset stays pending and `serialize()` reports it (`{ pendingAssets: "error" | "omit" }`, default `"error"`), unless the host exports a self-contained bundle (M10, `io.exportBundle`).
- Object URLs are revoked when the asset becomes ready from a durable source or is released.
- Deleting the last referencing element never deletes stored files; the engine emits `asset.unreferenced` and exposes `assets.unreferenced()`.
- `assets.referencedBy({ layerIds, visibleTo })` helps hosts compute which assets a given client may receive (addresses the current GM-image leak).
- SVG assets render through `<img>`/`ImageBitmap` (scripts do not run). URL validation and allowed schemes are configurable; `javascript:`/`data:text/html` are always rejected.
- Image element props: `assetId`, `crop` (source-space rect), `naturalWidth/Height` snapshot; `mask` (shape reference) reserved in the v1 format and implemented in v1.x.

### 8.6 Unknown element types

- Loaded and preserved byte-for-byte as `UnknownElement` (original record kept; nothing dropped on re-serialize, copy/paste, or sync).
- Rendered by a configurable fallback renderer (default: dashed bounds box with the type name).
- Allowed by default: select, move, delete, reorder, move between layers (base fields only). Props edits are rejected (`UnknownTypeError`). Configurable.
- Registering the type later revives existing records in place (migrate → validate → emit `element.update` with origin `migration`). Validation failures keep the record unknown and report it.

---

## 9. Extension architecture

```ts
export const fumbleLayersPlugin = definePlugin({
  id: 'fumble.layers',
  version: '1.0.0',
  requires: ['core'], // optional dependencies by id, checked at use()
  setup(editor, config) {
    editor.permissions.registerCapability('fumble.gm.view');
    const off = editor.events.on('document.change', (cs) => {
      /* … */
    });
    editor.commands.register({
      id: 'fumble.layers.toggleGm',
      run: () => {
        /* … */
      },
    });
    return () => off(); // dispose
  },
});
```

- **Registration surfaces** (all public, used by built-ins too): element types, renderers, tools, commands, keymap entries, context menu items, toolbar items (UI package), property editors (UI package, per element type), snapping strategies and target providers, connector anchors (via geometry), overlays, migrations, capabilities, link schemes, paste/drop handlers, commit hooks.
- **Commit hooks**: `editor.transactions.onBeforeCommit((draft, ctx) => void | reject(reason))` for validation and veto _before_ the change applies (replaces Fumble's rollback patch). Hooks run for local origins; for authoritative/remote origins only validation hooks marked `{ trusted: true }` run.
- **Identifiers**: everything is namespaced (`core.*` reserved). Collisions throw at registration unless `{ replace: true }` is passed (explicit replacement of built-ins is supported).
- **Lifecycle**: `setup` returns a disposer; `editor.plugins.remove(id)` disposes and unregisters everything that plugin registered (tracked per plugin). Elements of a removed type become unknown elements (no data loss).
- **Errors**: a throwing plugin setup fails `use()` atomically (partial registrations rolled back). Errors inside plugin callbacks at runtime are isolated and routed to `events.onError`.
- **Per-instance**: registries live on the editor instance; two editors on one page can have different extensions.
- **Renderer portability**: only `defineRenderer` is backend-specific. Element behavior, geometry, tools, commands, snapping and permissions are backend-independent. A future WebGL backend can host `canvas2d` drawers through texture fallback.
- **UI extensions** (in `ui`): slots and component overrides (`components={{ Toolbar, PropertiesPanel, LayersPanel, ContextMenu }}`), toolbar item registry with ordering, property editor registry per element type.

---

## 10. Transactions, history and external synchronization

### 10.1 Transactions

```ts
editor.transact(
  (tx) => {
    const id = tx.elements.create({ type: 'rectangle', x: 0, y: 0, w: 100, h: 60 });
    tx.groups.group([id, otherId]);
  },
  {
    origin: { kind: 'local-api', source: 'my-integration' },
    history: 'record',
    id: 'tx-123',
    label: 'Add box',
  },
);
```

- Synchronous; nested `transact` joins the outer transaction.
- Pipeline at commit: collect ops → normalize (merge ops per record) → run derived updaters (bound connector geometry, group bookkeeping, selection pruning is post-commit local state) → schema validation → permission validation (local origins) → `onBeforeCommit` hooks → apply → update indexes → emit.
- Any throw or rejection → full rollback, no events (except `transaction.rejected` for diagnostics).
- Derived changes are part of the same change set, so receivers do not need to recompute them; receivers' derived updaters are idempotent if they do.
- `history`: `"record" | "skip" | "merge"` (+ `mergeKey` to coalesce continuous programmatic changes).

### 10.2 Change-set format (v1)

```ts
interface ChangeSet {
  format: '<placeholder>-changes';
  formatVersion: 1;
  id: string; // transaction id (caller-provided or generated) — used for dedup
  origin: {
    kind: 'local-user' | 'local-api' | 'plugin' | 'remote' | 'history' | 'load' | 'migration';
    source?: string;
    peerId?: string;
    meta?: JsonValue;
  };
  ops: Op[];
  previewId?: string; // links a commit to the preview stream it ends
}
type Op =
  | { op: 'put'; record: Record } // create (or full replace)
  | {
      op: 'patch';
      kind: Record['kind'];
      id: string;
      set: { [path: string]: JsonValue | undefined }; // "x", "props.health.current", undefined = remove key
      prev?: { [path: string]: JsonValue | undefined };
    } // present on locally produced change sets
  | { op: 'delete'; kind: Record['kind']; id: string; prev?: Record };
```

- Paths are dotted, depth-limited, validated (no `__proto__`, `constructor`, `prototype`).
- `prev` enables undo, conflict detection and host-side auditing; hosts may strip it before sending (`stripPrev(cs)` helper).
- **Deletion** is a hard delete; no tombstones in the document. Hosts that need tombstones keep them in their server.
- **Duplicate application**: the engine remembers the last N applied transaction ids (configurable) and treats repeats as no-ops (`{ status: "duplicate" }`).
- **Missing targets**: `patch`/`delete` of a missing record → per-op result `missing`; policy `onMissing: "skip" | "reject"` (default skip for remote, reject for local).
- **Revisions**: the editor exposes a local monotonically increasing `document.revision` and `changesSince(revision)` for hosts that batch. Global ordering/versioning across clients is the host's job; `origin.meta` carries whatever the host needs (server sequence numbers, vector clocks).

### 10.3 Applying external changes

```ts
editor.sync.applyChanges(cs, {
  origin: { kind: 'remote', peerId },
  trust: 'authoritative', // skip local permission checks, still schema-validate
  history: 'skip', // default for remote
  partial: false, // atomic by default
}); // → { status: "applied" | "duplicate" | "rejected", results: OpResult[] }

editor.document.load(snapshot, { origin: { kind: 'load' } }); // atomic replace; clears history by default
editor.sync.validate(cs); // pure validation, also usable server-side with @<scope>/core alone
```

Feedback loops: hosts filter by `cs.origin.kind` / `peerId`; the engine never re-emits a remote change as local.

### 10.4 Interaction previews (transient channel)

- Gestures write to an in-memory **preview overlay** (`id → partial record`) rendered on top of document state; the document is untouched until commit.
- `editor.interactions.onLocalPreview(cb)` delivers `{ previewId, kind: "transform" | "create" | "draw" | "connector" | custom, patches, done? }` at most once per frame (host throttles further).
- `applyRemotePreview(peerId, preview)` renders remote previews (optionally interpolated via a host-provided or built-in lerp) without touching the document or history.
- Reconciliation: a committed change set whose `previewId` matches clears that preview; otherwise previews expire after a configurable timeout or on `clearRemote(peerId)`.
- Concurrent edits during a local gesture: remote deletion of a dragged element removes it from the gesture (`interaction.conflict`); remote changes to a dragged element by default lose to the local commit (last writer); host can override via `interactions.onConflict`. Permission revocation mid-gesture cancels the gesture at the next frame and rolls back its preview.

### 10.5 Presence

`presence.setLocal({ cursor, selection, viewport, laser, name, color, data })` → `onLocalChange` for hosts to transmit. `presence.update(peerId, partial)` / `remove(peerId)` render remote cursors, selection outlines, laser trails and optional viewport rectangles, all in **world coordinates**, all filtered by local visibility (a remote selection of an element hidden to me is not drawn). Disconnects: `presence.remove(peerId)` also clears that peer's previews and lasers.

### 10.6 History

- One entry per local transaction with `history: "record"`; a completed gesture is one transaction.
- Undo/redo produce new change sets with `origin.kind = "history"`, so they sync like any edit and are permission-checked.
- Field-level rebase (D7); conflicts reported via `history.conflict` with skipped paths.
- Viewport, selection, previews, presence never enter history.
- Policy interface: `{ record(cs), undo(state) → ChangeSet | null, redo(...) }` — replaceable.

---

## 11. Performance

### 11.1 Likely bottlenecks

- Full-scene redraw on every pan frame with many elements → culling, geometry caches, optional per-element bitmap caches; measure before adding a panning bitmap cache.
- Large raster images (battlemaps) → `ImageBitmap`, mip levels, tiling, memory budget, eviction.
- Hit testing at scale → R-tree broad phase, geometry narrow phase, screen-space tolerance.
- Text measurement → cached metrics per (font, size, string), `Intl.Segmenter` wrapping, invalidation on font load.
- Freehand → coalesced events, incremental stroke rendering on the overlay canvas, commit simplified points.
- React re-renders → UI subscribes to narrow selectors; no React involvement in pointer move or rendering.
- Change application → O(changed records) index updates; batch R-tree updates.
- Remote activity → overlay canvas redraw only; presence and previews never touch the scene canvas unless an element is previewed (then only the affected region is re-culled).
- Many HTML views → culling, documented limits.
- Editor create/destroy → no global singletons, all listeners and caches tied to `AbortController`s.

### 11.2 Proposed targets (to confirm — Q8)

Reference setup: mid-range laptop (4-core 2021-class CPU or Apple M1, integrated GPU), DPR 2, 1920×1080 view, latest Chrome and Safari stable, plus one mid-range Android tablet for touch smoke tests.

| Scenario                                                       | Target                                                             |
| -------------------------------------------------------------- | ------------------------------------------------------------------ |
| 10,000 simple shapes, ~2,000 visible, pan/zoom                 | p95 frame ≤ 16.7 ms                                                |
| 50,000 shapes, pan/zoom                                        | p95 frame ≤ 33 ms                                                  |
| Drag 500 selected elements                                     | p95 frame ≤ 16.7 ms; one transaction on release                    |
| Hit test, 50,000 elements                                      | p95 ≤ 1 ms                                                         |
| 8192×8192 battlemap + 1,000 tokens (custom elements), pan/zoom | p95 frame ≤ 16.7 ms; decoded image memory within configured budget |
| Freehand stroke                                                | ≤ 1 frame input-to-paint; commit of a 1,000-point stroke ≤ 2 ms    |
| Apply remote change set touching 1,000 elements                | ≤ 10 ms                                                            |
| 20 remote cursors + 5 laser trails + 10 peers × 30 previews/s  | no frame over 16.7 ms attributable to presence                     |
| Serialize / load 10,000 elements                               | ≤ 50 ms / ≤ 150 ms                                                 |
| Create + dispose editor 100×                                   | retained heap returns within 5% of baseline                        |
| Bundle (min+gz, excl. fonts)                                   | core ≤ 60 KB, canvas ≤ 50 KB, ui ≤ 80 KB (guideline)               |

Methodology: `apps/bench` generates deterministic scenes from seeds; Playwright drives scripted pans/drags; frame times from `requestAnimationFrame` deltas and Performance API marks; 3 warm-up + 10 measured runs; report median and p95; results stored as JSON per commit in CI (trend, not hard gate, until targets are confirmed on real hardware).

---

## 12. Prioritized roadmap

Vertical slices; API, serialization, sync and custom elements are exercised from Milestone 1. Each milestone ends with: acceptance criteria met, tests green, lint/format/typecheck clean, browser check, docs + API coverage matrix + requirements matrix + ADRs updated, known limitations recorded.

| #   | Milestone                                            | Key deliverables                                                                                                                                                                                                                                                                                                                                                              | Acceptance highlights                                                                                                                                                           |
| --- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0  | Architecture (this plan)                             | PLAN.md, open questions resolved, ADRs D1–D8/P1–P10                                                                                                                                                                                                                                                                                                                           | Approved by maintainer                                                                                                                                                          |
| M1  | Scaffolding + core contracts                         | Workspace, tooling, CI, boundary rules, API reports; record store, ids, ordering, `defineElement`, transactions, change sets, events/subscriptions, serialize/load/migrate, unknown elements; built-in rectangle + test custom element                                                                                                                                        | Headless: two stores stay identical via change sets (create/update/delete/custom element); invalid change sets rejected atomically; round-trip with unknown types loses nothing |
| M2  | View + viewport + hit testing                        | `canvas` mount/dispose, DPR, render scheduler, culling, Canvas2D and HTML renderers, geometry lib, R-tree, viewport API, coordinate conversions and benchmark baseline                                                                                                                                                                                         | Geometry, rendering, browser tests and coordinate tests pass; the 1k-update benchmark deviation is documented in `docs/benchmarks.md`                                          |
| M3  | Tools, selection, transforms, history, input         | Tool framework, input router, keymap/commands, selection tool (marquee, additive/subtractive, overlapping), rectangle/diamond/ellipse tools, move/resize/rotate/flip with previews and modifiers, arrow-key nudge, tool lock, local history with rebase                                                                                                                       | A drag = one undo entry; Escape/pointercancel roll back; custom element handles and interactions work through the same router                                                   |
| M4  | Layers, groups, permissions, modes                   | Nested layers, active layer, cross-layer groups, ordering commands, move-between-layers, capability registry, resolver pipeline, enforcement at commit, edit/view modes, restrictions                                                                                                                                                                                         | Permission matrix tests across pointer, keyboard, API, clipboard, undo; view mode still accepts authoritative changes                                                           |
| M5  | Sync, previews, presence, overlays, laser            | `sync.applyChanges`, dedup, trust levels, interaction previews, presence API, overlays API, laser tool; `apps/multiplayer` (two editors, in-memory adapter with latency/drop simulation)                                                                                                                                                                                      | All §21 multiplayer acceptance criteria that apply to features built so far; no feedback loops                                                                                  |
| M6  | Lines, arrows, freedraw, eraser, connectors, styling | Line/arrow/multi-point/curved connectors, arrowheads, bindings to boundaries/anchors/custom anchors, rebinding, freedraw with pressure, whole-element eraser, stroke/fill styles (solid, dashed, dotted, hachure, cross-hatch — clean rendering), style defaults (global/type/tool/per-call), mixed-value multi-edit                                                          | Bound connectors follow move/resize/rotate in the same transaction; deletion/duplication/layer-move behavior per spec                                                           |
| M7  | Text                                                 | Text element, shape labels, connector labels, textarea editor, wrapping, auto/fixed boxes, font registry and self-hosted default fonts, IME tests                                                                                                                                                                                                                             | Unicode/IME/international layout e2e tests; rendering matches editor metrics                                                                                                    |
| M8  | Assets and images                                    | Resolver/uploader contracts, pending flow, load states, image element (paste/drop/picker/URL/API), crop/reset crop, replace source, flip, tiling and memory budget, `referencedBy`                                                                                                                                                                                            | No blob URL ever serialized; missing/failed assets show states; dispose aborts loads                                                                                            |
| M9  | Grid and snapping                                    | Square, hex (pointy/flat), dot grid rendering with adaptive density; grid math API (standalone subpath); snapping engine (grid, intersections, centers, edges, corners, midpoints, guides, anchors, angle), custom strategies, guides overlay                                                                                                                                 | Hex conversion property tests; snapping priority determinism tests                                                                                                              |
| M10 | Clipboard, import/export                             | Internal clipboard format (ids remapped, groups/bindings preserved, assets by reference), cross-instance paste, text/image paste, JSON import/export with validation, PNG/SVG export (selection, layers, transparent, scale, grid option)                                                                                                                                     | Paste never collides ids; import failure leaves document unchanged                                                                                                              |
| M11 | React bindings + default UI                          | `<EditorView>`, hooks; toolbar, properties panel (incl. custom property editors), canvas properties, layers & objects panel (virtualized), context menus, zoom controls, basic minimap, grid controls, laser control, scroll-back-to-content, shortcut reference, themes (light/dark/system, CSS variables, `@layer`, scoped), zen mode, i18n-ready strings; `apps/custom-ui`. UI and simplicity inspired by excalidraw. | Default UI imports only public exports; custom-ui example reaches feature parity per coverage matrix                                                                            |
| M12 | Fumble pilot → v1.0                                  | Create new room and test scene (token element, GM layer via permissions/visibility, move-only rights, server-side validation with `core`), fix API gaps found, docs/guides, benchmark pass, API freeze, 1.0.0                                                                                                                                                        | Every Appendix A workaround removed; targets met or deviations documented                                                                                                       |

**v1.x backlog** (ordered): hand-drawn style (roughjs, deterministic seeds), elbow connectors, minimap polish (custom representations, layer filters), partial freehand erase, HTML layer z-banding, frames, polygon tool, shape libraries, WebGL raster backend (only if benchmarks demand), rich text. Done: hand-drawn style, elbow connectors, polygons and minimap polish (M13); HTML z-banding and frames (M14, ADR 0014); the `definePlugin` lifecycle (ADR 0016).

---

## 13. Open questions requiring input

**Q1. Project name and npm scope** — needed before first publish (not before M1; placeholders work until then).

**Q2. Repository hosting and CI** — GitHub + GitHub Actions assumed (Playwright needs browser runners; visual regression baselines need a fixed OS image). Confirm.

**Q3. Fumble server reuse of `core`.** _Resolved in M12: yes._ Fumble's server keeps a headless editor per loaded scene, applies client change sets with `trust: 'checked', actor` and projects them per viewer (ADR 0012). Original question: should the plan treat "Fumble's server validates and applies change sets using `@<scope>/core`" as a v1 requirement? It would replace the server's own last-write-wins JSON handling and makes headless correctness a release gate.

**Q4. Excalidraw import scope (v1.x).** _Closed in M10: not planned._ The library has its own formats; hosts that need `.excalidraw` import write a parser against `io.importDocument` and `clipboard.paste` (ADR 0010). Original proposal: shapes, text (incl. bound text → labels), freedraw, arrows with bindings, groups, styles, links, embedded images (extracted to pending assets → host uploader), canvas background/grid. Not imported: frames, embeddables, libraries, Excalidraw-specific app state. Unsupported data would have been preserved in `data.excalidraw`.

**Q5. Default fonts.** _Resolved in M7:_ Inter (`core.sans`) and Caveat (`core.hand`), OFL-1.1, in the optional `@drawback/fonts` package; the engine falls back to system stacks without it (ADR 0007). _Revised in M14:_ `core.hand` is Architects Daughter and `core.mono` Inconsolata, matching Inter's width; Caveat, Lora and Shantell Sans are optional extras (ADR 0014).

**Q6. Accessibility depth for v1.** Proposed: accessible UI controls and keyboard navigation of the UI, element `describe()` used for a screen-reader live region announcing selection changes; full canvas element navigation via keyboard (tab through elements) in v1.x.

**Q7. Localization.** Ship English only with an i18n-ready string table in v1, or also German (Fumble's audience)?

**Q8. Performance targets** in §11.2 — confirm, adjust, or name actual reference hardware.

**Q9. Rich text** — _Resolved in M7:_ plain text with one style per element for v1; rich text stays in the v1.x backlog.

**Q10. Comment policy.** The spec allows comments for non-obvious constraints; Fumble's AGENTS.md forbids all non-licensing comments. Which rule applies to this repository?

**Q11. Fumble layer semantics.** Map/token/annotation/GM layers would be host-defined via layer `data` + permission resolver. Confirm that "GM-only" means _not rendered and not hit-testable for players_, with server-side filtering remaining Fumble's job.

---

## 14. Quality gates and tracking

- **Definition of done** per feature: spec §33, enforced by a PR checklist template.
- **API coverage matrix** (`docs/api-coverage.md`): feature → public API → events → permission behavior → history behavior → sync behavior → tests → docs → example.
- **ADRs** (`docs/adr/`): one per decision; new restrictions on host control require maintainer approval (spec §32).
- **CI**: typecheck, lint, format check, unit tests, Playwright (Chromium, Firefox, WebKit), visual regression, API report diff, license allowlist, bundle size report, benchmark trend.
- **Testing focus**: geometry/grid/hex property tests, transaction/rollback, change-set round-trips between two editors, permission matrices, undo rebase with concurrent remote edits, migration fixtures, unknown types, disposal during async work, malformed/untrusted input (prototype pollution, huge payloads, unsafe URLs).
- **Security notes in docs**: client permissions are not security; plugins are trusted code; imported documents/change sets/presence payloads are validated with size limits.
- **API stability**: semver; `@experimental` APIs exported from `/experimental` subpaths; deprecations kept for at least one minor release with runtime warnings in dev; document and change-set formats have their own versions with migrations; extensions declare a compatible engine range.

---

## Appendix A — Fumble workarounds → replacing API

| Current workaround in `excali-vtt`                          | Replacement                                                                                           | Where it went (M12) |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --- |
| Patch `onBeforeIncrement` + rollback with inverse delta     | `transactions.onBeforeCommit` veto before apply; permission enforcement at commit                     | `fumbleCommitRules` + resolver, checked on the server |
| Patch `isElementMoveOnly` / `isActionAllowed`               | Capability strings (`core.move` without `core.resize`/`core.edit.*`) via host resolver                | `fumblePermissionResolver` (owner tokens: select + move) |
| Patch forcing link-edit capture                             | `editor.links` API; link edits are ordinary transactions                                              | `editor.links`; Fumble registers `fumble` and `https` schemes |
| `!important` CSS hiding Excalidraw UI                       | UI composition, slots, feature flags, or custom UI                                                    | `<DefaultEditor hidden>`, registries, `--db-*` tokens mapped to Fluent |
| Capture-phase paste/drop/double-click interception          | `clipboard.onBeforePaste`, drop handlers, `tools.setAvailable`, mode restrictions                     | `clipboard.onBeforePaste`, `tools.setAvailable`, asset uploader |
| Forcing selection tool when a disallowed tool activates     | `tools.setAvailable(id, false)`                                                                       | `tools.setAvailable` in `applyBoardActor` |
| `locked: true` as read-only stand-in                        | Permissions separate from `locked`                                                                    | Resolver capabilities; `locked` stays a user toggle |
| Diffing `BinaryFiles` on every `onChange`                   | Assets are records in change sets                                                                     | Asset records in change sets |
| `JSON.stringify` diff of ephemeral increments for live drag | `interactions.onLocalPreview`                                                                         | `interaction.preview` → `board:preview` |
| Cloning elements before handing to Excalidraw               | Immutable records owned by the engine                                                                 | Immutable records |
| Per-frame `updateScene` tweening of remote moves            | `applyRemotePreview` with interpolation                                                               | `applyRemotePreview` interpolation |
| Double-rAF re-render after image decode                     | Asset load events trigger invalidation automatically                                                  | Asset load events |
| DOM cursor overlay; laser faked as collaborator             | `presence` API with cursors and lasers                                                                | `presence` (`board:presence`) |
| Pointer positions normalized to screen px                   | Presence in world coordinates                                                                         | Presence in world coordinates |
| Hidden mounted instances to keep history/viewport           | Editor lifetime independent of `mountCanvas`/`dispose`                                                | `SceneEditors` MRU cache, one mounted view |
| Copying Excalidraw fonts in Vite config                     | Font registry with host-provided URLs                                                                 | `registerDefaultFonts` with Vite `?url` imports |
| Base64 images in scene JSON                                 | URL assets + host uploader                                                                            | `<room>/board-assets` files, `POST/GET board-assets` |
| GM-layer images broadcast to everyone                       | `assets.referencedBy({ visibleTo })` to compute per-client asset sets (filtering remains server-side) | `GET board-assets` gated by `referencedBy({ visibleTo })`; projection |
| Layer order via server-side fractional index rewriting      | Real layer records; ordering within layer                                                             | Three fixed layer records (`createSceneDocument`) |

## Appendix B — Initial scope (v1.0)

**v1.0**: core engine and full public API; custom elements with HTML views; built-in rectangle, diamond, ellipse, line, arrow (straight/multi-point/curved), freedraw (pressure), text, image; selection/transform/alignment/distribution/flip; tool lock, hand, selection, eraser (whole element), laser; nested layers, cross-layer groups; permissions and modes; history; sync, previews, presence, overlays; grid (square, hex ×2, dot) and snapping; assets/images incl. crop; clipboard; JSON import/export, PNG/SVG export; React bindings; default UI with basic minimap; playground, custom-ui, multiplayer, bench apps; documentation set from spec §30.

**v1.x**: see the backlog in §12.

**Out of scope**: networking, auth, persistence, CRDT/OT, VTT rules, plugin marketplace, plugin sandboxing.
