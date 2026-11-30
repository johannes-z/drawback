# Snapping

Snapping settings are per editor and never stored in the document.

```ts
editor.snapping.configure({
  enabled: true,
  grid: 'auto', // on while the grid is shown (grid.visible()); or true / false
  gridTarget: 'auto', // square/dot: intersections; hex: cell centers; or 'intersection' / 'center'
  objects: false, // element corners, centers, midpoints, edges and alignment (opt-in)
  connectionPoints: true, // anchors (side midpoints, center) and custom snapTargets
  angleStep: 15, // degrees, Shift while rotating
  tolerance: 8, // screen pixels
  disableModifier: 'mod', // Ctrl (Cmd on macOS) during a drag; 'alt' | 'shift' | 'none'
  guides: true,
});
```

The values above are the defaults. Like Excalidraw, shapes snap to the grid (while it is shown) and to anchors out of the box, but not to other shapes' edges and centers until object snapping is turned on.

`core.snapping.toggle` (`Mod+Shift+'`) turns snapping on and off. `core.snapping.objects.toggle` (`Alt+S`, "Snap to objects") and `core.snapping.midpoints.toggle` ("Snap to midpoints") flip `objects` and `connectionPoints`; `core.bindings.toggle` ("Arrow binding") flips `bindings.configure({ enabled })`.

## Where it applies

| Interaction                          | Behavior                                                                                                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move and Alt-duplicate               | Grid on: the box's top-left corner (or center for hex) goes to the grid. Grid off: edges and centers align with other elements per axis. Shift axis lock keeps the other axis untouched |
| Resize handles                       | The dragged handle snaps; rotated elements snap to grid points only                                                                                                                     |
| Rotation                             | Shift steps by `angleStep`                                                                                                                                                              |
| Shape and text creation              | Start and end points snap                                                                                                                                                               |
| Line and arrow points, point editing | Points snap unless an arrow end binds to a shape (binding wins)                                                                                                                         |
| Arrow-key nudge                      | One grid cell per press (Shift: five) while grid snapping is on                                                                                                                         |

## Priorities

1. Element points within tolerance (connection points, corners, centers, midpoints, custom targets).
2. The nearest outline point within tolerance.
3. The grid point (no tolerance: always reached when grid snapping is on, unless an element point is closer).
4. Axis alignment with element points (`x` and `y` independently).

Ties break by kind priority (`SNAP_PRIORITIES`: connection, corner, center, midpoint, grid intersection, grid center, edge, alignment), then render order (topmost first), then element id. Moving, hidden, locked and non-selectable elements, and connectors bound to moving elements, are never targets.

## Queries for custom tools

```ts
const result = editor.snapping.snapPoint(event.world, {
  modifiers: event.modifiers,
  purpose: 'create',
});
editor.snapping.showGuides(result.guides); // cleared automatically when the interaction ends
const move = editor.snapping.snapBox(box, { exclude: movingIds, modifiers });
```

`SnapResult` has `snapped`, `point`, `delta`, `matches` (kind, axis, element, screen distance) and `guides`.

## Custom targets and strategies

```ts
defineElement({
  type: 'example.token',
  // …
  snapTargets: (token) => [
    { point: { x: token.w / 2, y: token.h }, kind: 'connection', label: 'base' },
  ],
});
editor.snapping.registerTargetProvider((context, near) => [
  { point: { x: 0, y: 0 }, kind: 'example.origin' },
]);
editor.snapping.registerStrategy({
  id: 'example.ruler',
  priority: 5,
  points: (point, context) => [],
});
```

Both registrations return an unregister function. Guides render through the `core.snap-guide` overlay (`snapGuideOverlayRenderer`), which hosts can replace like any overlay renderer.
