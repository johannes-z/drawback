# @drawback/ui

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
