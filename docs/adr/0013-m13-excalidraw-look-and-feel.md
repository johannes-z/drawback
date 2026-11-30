# ADR 0013: M13 Excalidraw look and feel

- Status: accepted
- Date: 2026-11-30
- Milestone: M13 ([architecture](../architecture.md))

## Context

v1.0 rendered clean geometry and shipped a functional default UI. the architecture document D4 deferred hand-drawn rendering, elbow connectors and minimap polish to v1.x. M13 brings the editor closer to Excalidraw: sloppiness, stroke controls, a subtler grid, elbow arrows, Excalidraw-style lines and polygons, a fix for minimap flicker during drags, and the bottom-left zoom and minimap controls.

## Decisions

1. **Hand-drawn rendering uses roughjs 4.6 (MIT) in `canvas`.** If `roughness > 0`, `paintShape` draws strokes, built-in fills (solid, hachure, cross-hatch) and built-in arrowheads with rough paths. With `0` (architect) it draws the clean geometry as before.
   - Custom fill patterns keep their clean fill under a rough stroke.
   - Images, freedraw and text are not affected.
   - Hit testing and bounds use clean geometry.
   - Roughness is reduced for small shapes, as in Excalidraw.
2. **Rough paths are cached per shape.** The cache is a `WeakMap` keyed by the scene's per-revision shape, plus a style key. Each cache entry also records the `Path2D` constructor it was built with. SVG export replaces `Path2D` with a recorder, so the paths are rebuilt for export rather than reusing native ones.
3. **Artist (`roughness: 1`) stays the default.** Existing documents render sketchy without migration.
4. **Seeds.** Creation already stores a random `seed`. Elements whose `seed` is `0` take a stable seed hashed from their id at render time, so old documents are deterministic too.
5. **Sticky styles.** A style changed in the properties panel also becomes a style default of every drawing tool that supports the key, whether a selection was edited or not. Line edges and arrow type are sticky tool props.
6. **Elbow arrows are arrows with `elbowed: true`.** Pinned segments are stored as `fixedSegments: { start, end }[]`, in the same space as `points`. Both fields are optional, so the format version is unchanged.
   - The route is computed by `routeElbow` in core, which is DOM-free and deterministic. It uses Dijkstra over a sparse orthogonal grid made of the endpoints, padded target edges and midlines. Each bend adds a penalty.
   - Bound ends leave their target from the side nearest to the bound point.
   - Pinned segments are visited in order.
7. **Routed connectors.** `ConnectorHooks.routed(element)` marks connectors whose whole path derives from their ends and targets. `deriveConnectorUpdate` re-derives them after every change to them or to their targets, and returns nothing when the new route equals the stored one. That keeps `bindings.verify` and `stale` idempotent. `withEndpoints` now also receives the world bounds of the bound targets.
8. **Elbow editing.**
   - Elbow arrows show handles for the two end points and for each inner segment.
   - Dragging a segment moves it perpendicular to its axis and pins it.
   - Changing the arrow type resets pinned segments. Leaving the elbow type keeps only the end points.
   - Elbow arrows are created by dragging only, and they bind in `anchor` or `boundary` mode.
9. **Lines.**
   - The line tool creates curved lines by default (the tool prop default is `curved: true`).
   - `linear.setClosed` closes a line into a polygon. It needs three or more points.
   - `linear.setArrowType` switches arrows between sharp, curved and elbow.
10. **Grid.** The default is lighter (`#868e9638` minor, `#868e9666` major) and has a major line every 5 cells.
    - Minor lines are dashed, and the dash period divides the cell size, so the dashes don't shift while panning.
    - Major lines, and all lines when only major lines are drawn, are solid.
11. **Minimap.** The minimap keeps its extent while content and the viewport fit, grows when they don't, and shrinks only when more than 2× too large and no interaction is active. It draws interaction previews like the main view. `setOptions` ignores unchanged options, and the offscreen layer is only resized when its size changes.
12. **Bottom-left controls.** `ZoomControls` is one island with a zoom % button and a minimap toggle.
    - The zoom % button opens a menu: zoom in/out, zoom to fit, zoom to selection and reset zoom.
    - The minimap toggle shows the minimap as a card above the bar.
    - `ZoomControlsProps.minimap` holds the minimap node.
    - The default editor no longer shows the minimap at the bottom right.
    - `Shift+0` also resets the zoom.

## Consequences

- Visual baselines changed because artist is the default look.
- SVG export of rough hachure has no clip paths, because the hachure lines are generated inside the shape.
- `DefaultEditorComponents.ZoomControls` is typed `ComponentType<ZoomControlsProps>`.
- Rotated elbow arrows keep their route in world space. Elbow arrows have no resize or rotate handles.
