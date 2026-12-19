# Grid

The document has at most one grid, stored in the settings record (`kind: 'settings'`, `id: 'document'`). It syncs, undoes and needs `core.manage-grid`.

```ts
editor.grid.set({ type: 'hex-pointy', size: 30, origin: { x: 0, y: 0 } });
editor.grid.set({ visible: false });
editor.grid.clear();
editor.grid.get(); // { type: 'none', … } without a grid
editor.events.on('grid.change', ({ config, previous }) => {});
```

| Field                                      | Meaning                                                                                                                                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                                     | `none`, `square`, `dot`, `hex-pointy`, `hex-flat`                                                                                                          |
| `size`                                     | Square/dot: cell edge. Hex: outer radius (center to corner). World units, 1–100,000                                                                        |
| `origin`                                   | World position of cell (0, 0): its corner for square/dot, its center for hex                                                                               |
| `rotation`                                 | Radians, any type                                                                                                                                          |
| `visible`, `color`, `opacity`, `lineWidth` | Drawing; `lineWidth` is in screen pixels (0.5–8)                                                                                                           |
| `majorEvery`, `majorColor`                 | Square/dot: every N cells drawn as a major line; hex: outlines of super-hexes of radius N−1 (N = 2: a hex and its 6 neighbors) (1–100; 1 = no major lines) |
| `placement`                                | `'background'` (default), `'overlay'` or `{ aboveLayer: id }`, see below                                                                                   |

`placement: 'background'` draws the grid under the elements; `'overlay'` over them, still under the editor's controls and selection; `{ aboveLayer: id }` right above that layer and its sublayers and under the layers above (a layer that does not exist draws it under the elements). A host with fixed layers can put the grid between them:

```ts
editor.grid.set({ placement: { aboveLayer: backgroundLayerId } });
editor.grid.layersBelow(); // the layers drawn under the grid, for custom renderers
```

The built-in canvas properties offer only `'background'` and `'overlay'`, and hide that switch while the grid is placed above a layer, since the host manages that placement. A host offers its own placements by passing `gridPlacements` to `DefaultEditor` (or `MainMenu`, `CanvasPropertiesPanel`); the canvas properties then show them in a list instead of the switch:

```tsx
<DefaultEditor
  editor={editor}
  gridPlacements={[
    { placement: 'background', label: 'Below content' },
    { placement: { aboveLayer: mapLayerId }, label: 'Above the map' },
    { placement: 'overlay', label: 'Above content' },
  ]}
/>
```

Commands: `core.grid.toggle` (`Mod+'`; creates a square grid when there is none), `core.grid.setType` (`{ type }`).

## Math without an editor

```ts
import { cellAt, cellCenter, cellVertices, neighbors, axialToOffset } from '@drawback/core/grid';

const grid = { type: 'hex-flat', size: 30, origin: { x: 0, y: 0 }, rotation: 0 } as const;
const cell = cellAt(grid, { x: 120, y: 80 }); // axial { q, r }, cube-rounded
cellCenter(grid, cell);
cellVertices(grid, cell); // 6 world points
neighbors(grid, cell); // 6 axial cells
axialToOffset(cell, 'odd-q'); // { col, row }
```

Also available: `worldToGrid`/`gridToWorld` (fractional coordinates), `cellBounds`, `intersectionsNear`, `snapPoint(grid, point, 'center' | 'intersection' | 'nearest')`, `cellsInBox(grid, box, limit)`, `cellSpacing`, `axialToCube`, `cubeToAxial`, `cubeRound`, `offsetToAxial` (`odd-r`, `even-r`, `odd-q`, `even-q`), `cubeSteps` (step count in cube space) and `HEX_DIRECTIONS`. Square cells use column/row. The same functions are on `editor.grid` bound to the document grid. Distances in game units and movement rules belong to the host.

## Rendering

The canvas draws the grid in world space at its `placement`: under the elements, over them or between two layers (exports with `grid: true` follow the same placement). Lines keep their screen width at any zoom. The default square grid is faint, with a solid major line every 5 cells; minor lines are dashed so the major lines read as the grid, and the dashes stay put while panning. Below 8 screen pixels per cell only major lines are drawn (square/dot with `majorEvery`); below that, or past 20,000 cells, the grid is skipped for the frame. `mountCanvas(editor, el, { grid: false })` turns grid drawing off for one view, and `drawGrid` is exported for custom views.
