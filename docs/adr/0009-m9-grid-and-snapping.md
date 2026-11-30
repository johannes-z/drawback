# ADR 0009: M9 grid and snapping

- Status: accepted
- Date: 2026-11-29
- Milestone: M9 ([architecture](../architecture.md))

## Context

The engine had angle steps and arrow binding magnetism, but no grid and no object snapping. A VTT needs square and hex grids that every player sees identically, cell math for its own tools, and predictable snapping during creation, moving, resizing and connector editing.

## Decisions

1. **One grid per document,** stored in a new singleton record `kind: 'settings'`, `id: 'document'` (`grid`, plus namespaced `data`). It travels in change sets, is recorded in local history and needs the editor capability `core.manage-grid` (restricted in view mode). Per-layer grids are out of scope.
2. **Logical and visual fields are separate** inside the grid config: `type`, `size`, `origin`, `rotation` define cells; `visible`, `color`, `opacity`, `lineWidth` (screen pixels), `majorEvery`, `majorColor` define drawing.
3. **Grid math is a standalone module** (`@drawback/core/grid`): conversions, cell lookup with cube rounding, centers, vertices, bounds, neighbors, box queries and hex axial/cube/offset helpers. It contains no distances in game units, movement costs or diagonal rules.
4. **Snapping settings are per user** (`editor.snapping.configure`), never in the document. Object snapping is on by default; grid snapping follows the grid (`grid: 'auto'`) and can be set independently. Mod (Ctrl, or Cmd on macOS) disables snapping during a drag, like arrow binding; the modifier is configurable.
5. **Deterministic choice.** Point queries take the closest element point within the screen-pixel tolerance (corners, centers, midpoints, connection points, custom targets), then the closest outline point, then the grid point, then axis alignment; ties break by kind priority (connection, corner, center, midpoint, grid intersection, grid center, edge, alignment), render order (topmost first) and id. The grid has no tolerance: when grid snapping is on, points always reach a grid point unless an element point is closer.
6. **Moves snap to the grid when grid snapping is on.** The moving box's top-left corner goes to an intersection (square/dot) or its center to a cell center (hex, or `gridTarget: 'center'`). Without grid snapping, the box aligns its left/center/right and top/middle/bottom with other elements on each axis independently.
7. **Extensibility through the same paths as built-ins:** element definitions declare `snapTargets(element)`, hosts add `registerTargetProvider` and `registerStrategy`. Guides are published as the `core.snap-guide` overlay and cleared when the interaction ends; they are local only.

## Consequences

Grid changes sync and undo like any edit, and tokens dragged on a hex grid always land on cell centers. Object alignment does not apply to moves while grid snapping is on, which keeps grid placement predictable. Target gathering is cached per document revision and visible area and limited to the 2,000 topmost visible elements.
