# @drawback/core

## 0.4.0

## 0.3.0

## 0.2.0

### Minor Changes

- 88f8751: New `core.rename` capability (layers): changing a layer's `name` now needs it in addition to `core.manage-layers`, so a host can allow creating layers inside a layer while keeping its name fixed. The layers panel only opens the rename field (double-click, F2) when the row may be renamed.
- 6ec51d8: Pressing Escape twice quickly leaves zen mode, like VS Code. `DefaultEditor` no longer shows the "Exit zen mode" button; the "Zen mode" context menu entry and `Alt+Z` still toggle it.

## 0.1.0

Initial release.

### Minor Changes

- 145b911: Asset resolvers receive `purpose` (`display` or `export`), so hosts can serve a lighter rendition on the canvas and the original in image exports and bundles. `assets.source()` accepts the same option.

### Patch Changes

- dbc62ef: Dragging an arrow end onto a shape no longer leaves the shape's binding anchors on screen after the drag. "Copy link to object" shows a short "Link copied" confirmation (`toast.linkCopied`); `CanvasCommands` now renders it.
