# Connectors and bindings

Arrows (`core.arrow`) can bind each end to another element. Lines (`core.line`) never bind but can be curved, closed and filled. Bindings are stored only on the connector (`props.start.binding`, `props.end.binding`); targets are never written. See [ADR 0006](../adr/0006-m6-connectors-and-styling.md).

## Creating bound arrows

The arrow tool (A / 5) binds when a click or drag ends within `bindings.options().distance` screen pixels of a bindable element; hold Mod to draw without binding. An end dropped inside a shape stays at that point of the shape; an end dropped just outside its border attaches to the outline. Elbow arrows always attach to the outline. Hold Alt to bind any arrow to the exact point under the pointer. From the API:

```ts
const arrow = editor.elements.create({
  type: 'core.arrow',
  x: 0,
  y: 0,
  w: 100,
  h: 0,
  props: {
    points: [
      [0, 0],
      [100, 0],
    ],
    start: { binding: { elementId: a, mode: 'element', gap: 4 } },
    end: { binding: { elementId: b, mode: 'anchor', anchor: 'w', gap: 4 } },
  },
});
editor.bindings.repair([arrow]); // snap the new ends onto their targets
```

`bindings.bind(connector, 'end', binding)` / `unbind(connector, end?)` change bindings in one transaction. `bindings.candidate(world)` returns what the tool would bind to at a point, `anchors(id)` the resolved anchors of a target, `resolve(connector)` the current world endpoints.

## Modes

| Mode       | Stored data             | Endpoint                                                                                                    |
| ---------- | ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `element`  | `gap`                   | Ray from the neighbouring point toward the target center, clipped to the outline, offset by `gap`           |
| `boundary` | `focus: { x, y }` (0–1) | Fixed point in the target's local box, on the outline or (with `gap: 0`) inside; follows resize/rotate/flip |
| `anchor`   | `anchor` id             | Named anchor from `geometry.anchors`, offset along its `direction`                                          |

Missing anchors fall back to `element` mode and are reported.

## Follow rules

- A local transaction that transforms a target appends bound connector updates to the **same** change set; one undo restores both. Gesture previews include derived connector previews, so remote peers see arrows follow during drags.
- Deleting a target unbinds (`binding: null`) and keeps the last endpoint. Hidden targets keep the binding but freeze geometry.
- Translating a connector alone detaches ends whose target is not moving with it; moving both keeps the bindings.
- Duplicating a connector together with its targets remaps the bindings to the copies; duplicating only the connector unbinds the copy.
- Remote change sets are never re-derived. `bindings.stale()` lists connectors whose stored geometry disagrees with their targets and `bindings.repair(ids?)` fixes them.
- `bindings.connectorsOf(target)` uses a runtime reverse index rebuilt after loads, remote changes and undo.

`bindings.configure({ enabled, distance, disableModifier, defaultGap, defaultMode })` tunes behavior; `enabled: false` stops binding and follow. `defaultMode: 'element'` (or `'boundary'`) attaches ends dropped inside a shape to its outline instead of that point (`'inside'`, the default).

## Point editing

Drag the middle dot of a selected straight line or arrow to bend it into a curve. Selected lines and arrows with more points show them, and each can be dragged.

Press Ctrl/Cmd+Enter with a line or arrow selected, double-click a line, Ctrl/Cmd+double-click an arrow (or call `linear.edit(id)`) to edit points: drag points, drag midpoints to insert, Delete removes selected points, Shift snaps to `linear.options().angleStep`. `linear.insertPoint`, `removePoints`, `movePoints`, `setCurved`, `setClosed` and `setArrowType` are available without the UI.

New lines are curved by default (`tools.setDefaults('core.line', { props: { curved: false } })` changes that). `linear.setClosed(ids, true)` turns lines with three or more points into fillable polygons; clicking the first point while drawing does the same.

## Elbow arrows

```ts
editor.linear.setArrowType(arrowId, 'elbow'); // 'sharp' | 'curved' | 'elbow'
editor.tools.setDefaults('core.arrow', { props: { elbowed: true } }); // new arrows
```

An elbow arrow (`props.elbowed: true`) is routed with right angles. Bound ends leave their target from the side nearest to the bound point, and the route keeps a margin around both targets. The route is re-derived whenever the arrow or a target changes, in the same change set. Elbow arrows are drawn by dragging, and they bind in `anchor` or `boundary` mode.

When an elbow arrow is selected, it shows handles for both ends and for each inner segment. Dragging a segment pins it at its new position (`props.fixedSegments`), and later routes pass through it. Changing the arrow type removes the pins.

`routeElbow(start, end, { fixed, margin })` exposes the router without an editor. Each end is a `{ point, heading, box? }`; `headingFromBox` and `headingToward` give the headings.

## Custom connectors and targets

Targets expose connection points with `geometry.anchors(element)` (local coordinates plus optional outward `direction`); `compassAnchors` gives `n`/`e`/`s`/`w`/`center`. Rectangles add their corners `nw`/`ne`/`se`/`sw`. Set `capabilities.bindable: false` to opt out. A custom type becomes a connector by providing the `connector` hooks (`endpoints`, `path`, `withEndpoints`, `withBindings`) — the arrow uses the same hooks. `withEndpoints` also receives `startTarget`/`endTarget` (world bounds of bound targets); return `true` from the optional `routed(element)` hook when the whole path derives from the ends, so it is re-derived after every change. Binding props need `core.bind` on the connector and each new target.
