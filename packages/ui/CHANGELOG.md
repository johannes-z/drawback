# @drawback/ui

## 0.4.0

### Minor Changes

- 14d5bc9: `registry.propertyEditors.register(type, component, { placement: 'start' })` shows a property editor above the style sections instead of below them; `registry.propertyEditors.placement(type)` reads it back. A component registered for several element types now shows once, with every selected element of those types, instead of once per type.

### Patch Changes

- @drawback/core@0.4.0
- @drawback/canvas@0.4.0
- @drawback/react@0.4.0

## 0.3.0

### Minor Changes

- e3c754c: The compact (phone) layout works on real phones and follows Excalidraw's mobile UI. `DefaultEditor` now measures itself and switches to it below 640px wide, or below 500px tall on touch devices (phones in landscape); the root carries `data-layout="compact"` (or `"regular"`), and the compact styles key on that attribute instead of a container query.

  In the compact layout:

  - Controls use Excalidraw's phone scale (36px buttons).
  - The toolbar docks to the bottom edge and shows only hand, select, draw, eraser, a shapes button (rectangle, diamond, ellipse) and a lines button (arrow, line). A group button shows its last used tool; a tap activates it and opens a popover with the others. Everything else moves into the "more tools" menu, which opens upward; the tool lock is left out on phones. Host toolbar items stay in the row.
  - The bottom controls keep only undo/redo, as subtle bare icons lined up with the toolbar's right edge: zoom (with the minimap), grid and the shortcuts help are hidden.
  - Hotkey hints are hidden, on tool buttons and in menus.
  - The properties and layers panels share one bottom sheet between the top bar and the bottom controls: properties open from a new style toggle (`properties-toggle`) instead of on every selection, opening one panel closes the other, and both start closed on phones even when `initialOpen` lists them.
  - Safe-area insets are respected.

  New: `compact` on `UiContextValue` and `UiProviderProps`, the `'properties'` panel id, the `'top-end'` popover placement and the `properties.toggle` message.

  Arrowhead choices in the properties panel are icons instead of text labels (start heads point left, end heads right); their names remain as accessible labels and tooltips.

- 06ba637: The built-in icons no longer come from the `lucide-react` package, which is no longer a dependency: general icons keep Lucide's outlines (vendored as data, ISC, see `THIRD_PARTY_NOTICES.md`), and drawback's own icons (arrowheads, stroke width and style, sloppiness, edges, arrow types, polygon, polyline, fonts) are redrawn on Lucide's 24-unit grid in Lucide's style. All icons render through one component with the same stroke, caps and corners, so the set reads as one family. Icon overrides through the registry are unchanged, and Lucide components can still be registered.
- 56c01dc: The properties panel has a "Position & size" section for the selection: X, Y, width, height and (for one element) the angle, editable in place. Type a value and press Enter, use the arrow keys or the mouse wheel (while the field is focused), or drag a field's label left and right. With Shift, arrow keys step and dragging snaps by 10 (15° for the angle). One element keeps its opposite edge when resized; several scale together from their top-left corner. Fields are read-only where `core.move`, `core.resize` or `core.rotate` is missing or the element is locked.

### Patch Changes

- 2fd211d: The properties panel's actions are grouped into two rows with separators, like the toolbar: duplicate and delete, then group and ungroup; flips, then lock, link and crop. The stroke style icons tell dashed and dotted apart more clearly at small sizes.
- e3c754c: The opacity slider in the properties panel has a custom look: a thin track filled up to the value, a round thumb with a focus ring, and a fixed-width percentage label.
  - @drawback/core@0.3.0
  - @drawback/canvas@0.3.0
  - @drawback/react@0.3.0

## 0.2.0

### Minor Changes

- 031647b: Dark mode now works like Excalidraw's: the scene canvases (and the in-place text editor) are shown through `invert(93%) hue-rotate(180deg)` instead of being drawn on a dark background, so black strokes read as light and document colors are left unchanged. New `theme` canvas option and `RenderContext.imageFilter`, which custom renderers apply to images and anything else that must keep its colors. `DefaultEditor` passes its theme to the canvas and no longer swaps the default background to `#121212`; color swatches use the same filter.
- 9710cff: The CSS prefix changed from `nx` to `db`: classes are now `.db-*` (for example `.db-editor`, `.db-island`, `.db-layers`) and design tokens are `--db-*` (for example `--db-color-primary`). Rename both in host stylesheets and theme overrides.
- 88f8751: New `core.rename` capability (layers): changing a layer's `name` now needs it in addition to `core.manage-layers`, so a host can allow creating layers inside a layer while keeping its name fixed. The layers panel only opens the rename field (double-click, F2) when the row may be renamed.
- b21f5ff: Layer rows in the layers panel show the layer's name as a tooltip (instead of a permission reason) and get a "+" button that creates a layer inside that layer. It needs `core.manage-layers` on the layer and is hidden together with the header's add button (`layers:add`).
- 6ec51d8: Pressing Escape twice quickly leaves zen mode, like VS Code. `DefaultEditor` no longer shows the "Exit zen mode" button; the "Zen mode" context menu entry and `Alt+Z` still toggle it.

### Patch Changes

- 64cc24c: Hex grids support `majorEvery`: the grid is outlined in super-hexes of radius N − 1 (2 outlines a hex and its six neighbors), and the canvas settings show the "Major lines every" field for hex grids.
- 8fe3eb0: The properties panel stays hidden while a drawing tool without style options is active (such as the frame tool), instead of showing an empty panel.
- Updated dependencies [031647b]
- Updated dependencies [64cc24c]
- Updated dependencies [88f8751]
- Updated dependencies [6ec51d8]
  - @drawback/canvas@0.2.0
  - @drawback/core@0.2.0
  - @drawback/react@0.2.0

## 0.1.0

Initial release.

### Patch Changes

- 4637130: Layers panel: 1px gap between rows, indent guides (shown on hover, the active one always), a clearer drop indicator (a line with a start marker at the target's indent, a filled outline for dropping inside, steady while moving across rows and the gaps between them, no longer clipped above the first row) and a small drag badge with the item name or count instead of the full row snapshot. Expanded layers stay pinned at the top while their contents scroll past, and take drops. The whole panel height accepts drops: a layer dropped below the rows moves to the bottom of the root, which makes unnesting easy. Dropping elements next to an element of another layer no longer fails with "The reference element must be in the same layer", and dropping several elements keeps their order.
- 0e15afb: Separators no longer collapse when a context menu is taller than the viewport and scrolls.
- dbc62ef: Dragging an arrow end onto a shape no longer leaves the shape's binding anchors on screen after the drag. "Copy link to object" shows a short "Link copied" confirmation (`toast.linkCopied`); `CanvasCommands` now renders it.
- dbc62ef: New sloppiness icons (a clean stroke, a stroke with a second pass, a wobbly double stroke) and edge icons (a dotted square with a sharp or rounded solid corner). The shape "Edges" control now shows icons instead of text, like the line edges control.
