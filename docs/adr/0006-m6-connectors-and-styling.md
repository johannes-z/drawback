# ADR 0006: M6 drawing, connectors and styling

- Status: accepted
- Date: 2026-11-29
- Milestone: M6 ([architecture](../architecture.md))

## Context

M1–M5 shipped closed box shapes with a tolerant five-key style. Boards need lines, arrows that stay attached to shapes, freehand strokes, an eraser and a full style model that remote peers, permissions and history understand. Previous editors (Excalidraw) store bindings on both sides, which causes write conflicts on targets and makes permission checks surprising.

## Decisions

1. **Bindings live only on the connector** (`props.start.binding` / `props.end.binding`). Targets are never written by binding; the reverse index (target → connectors) is runtime-only and rebuilt from records after loads, remote changes and undo.
2. **Follow is derived at commit for local origins.** When a local transaction moves, resizes, rotates, flips or deletes a bind target, bound connectors are recomputed once each and their ops are appended to the **same** change set, so one undo restores both. Remote change sets are applied as-is (no re-derivation). `trust: 'checked'` accepts connector ops that equal the recomputation even without connector permissions.
3. **Only arrows bind.** `core.line` never binds but can be closed and filled; custom types can become connectors through the `connector` definition hook and targets can expose named anchors through `geometry.anchors`. Linear/freedraw/unknown types are never bind targets (`capabilities.bindable`).
4. **Binding modes:** `element` (aim at the target center, clip to the outline), `boundary` (a normalized focus point that follows resize/rotate/flip) and `anchor` (a named connection point). All keep a `gap`.
5. **Curves are Catmull-Rom** through the stored points (`props.curved`), converted to cubic Béziers for geometry and rendering. No explicit Bézier handles.
6. **Style is materialized at creation.** The resolved defaults chain (built-in → global → type → tool → call) is written into new records for every key the type supports; changing defaults never restyles existing elements. Style validation is strict for known keys; extension keys must be namespaced.
7. **Freedraw outlines use `perfect-freehand`** in `@drawback/canvas` only. Core stores points and pressure (flat `[x, y, p, …]`) and hit-tests the centerline with width bounds, staying DOM- and dependency-light.
8. **Clean rendering only.** `roughness` and `seed` are part of the format (seed assigned at creation) so hand-drawn rendering can arrive later without migration.
9. **Eraser removes whole elements** in one transaction, resolving targets like clicks (group-aware, skipping locked, hidden, non-viewable and non-deletable elements). Partial erase stays a v1.x candidate.
10. **Permissions:** geometry props (`points`, `curved`, `closed`) map to `core.resize`; binding props map to `core.bind` on the connector **and** on each new target; style and opacity map to `core.edit.style`. Derived follow ops are consequences of permitted target edits and are not checked against connector permissions.

## Consequences

Arrows follow targets locally, in previews (`interaction.preview` includes derived connector previews) and remotely without target write conflicts. Hosts that need different semantics (e.g. VTT players moving tokens with GM-owned arrows) can disable follow via `bindings.configure({ enabled: false })` or deny `core.bind`. Very large style applications and freedraw commits still pay the general transaction-normalization cost recorded in [benchmarks](../benchmarks.md).
