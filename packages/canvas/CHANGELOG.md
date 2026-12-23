# @drawback/canvas

## 0.8.0

### Minor Changes

- 89fb0a7: The grid can be drawn over the content or between layers instead of under it: the document grid's new `placement` is `'background'` (the default), `'overlay'`, which draws it above every element but still under the editor's selection and controls, so a grid stays visible over a map image, or `{ aboveLayer: id }`, which draws it right above that layer and its sublayers and under the layers above, e.g. over a map layer but under the tokens. `editor.grid.layersBelow()` returns the layers drawn under the grid. Exports with `grid: true` follow it. The canvas properties in the main menu offer it as "Below content" / "Above content", with icons of a solid shape over the grid and the grid over a shape; they hide the switch while a host has placed the grid above a layer. Hosts with their own layers pass `gridPlacements` (a list of `{ placement, label }`) to `DefaultEditor`, `MainMenu` or `CanvasPropertiesPanel` to offer their placements in a list instead, e.g. Below content / Above “Map” / Above content.

### Patch Changes

- Updated dependencies [89fb0a7]
  - @drawback/core@0.8.0

## 0.7.0

### Minor Changes

- 00a3845: Free-draw strokes match Excalidraw's two pen modes. A new `variability` prop on `core.freedraw` is `'constant'` (one width, 1.4× the stroke width) or `'variable'` (pressure-sensitive, as before, and the default when the prop is missing). Like Excalidraw, the freedraw tool draws constant-width strokes until a pen is first used, which sets the tool's default `variability` to `'variable'`; set `variability` in the tool's default props to choose one. Excalidraw files keep their fixed-width strokes fixed-width and at Excalidraw's weight, instead of being drawn about 1.5× too thick. `freedrawSize(strokeWidth, variability?)` takes the mode, and `freedrawVariability(element)` reads it.
- 00a3845: Images can be exported in dark mode, like Excalidraw: `exportImage({ theme: 'dark' })` renders through the view's dark-mode filter (background included) while images keep their colors, for PNG and SVG. The export dialog has a Dark mode switch that follows the editor theme until toggled.
- 00a3845: Closed free-draw strokes take a background, like Excalidraw: when a stroke ends within 8 units of where it started, its inside is filled with the background color in the chosen fill style (hachure, cross-hatch or solid), and clicking inside selects it. `core.freedraw` now supports `fillColor`, `fillStyle` and `seed`, so the properties panel shows Background and Fill for strokes; open strokes ignore them, as in Excalidraw. `freedrawFillShape(element)` returns the filled area, or `undefined` for an open stroke.

### Patch Changes

- 6a45e4a: Failures that were silently ignored are now reported through `events.onError`: the export dialog's preview and download (an export without image data now fails instead of saving nothing or an empty SVG), layer thumbnails, and the color picker's eyedropper (cancelling with Escape is still ignored). Snap guides with malformed points are skipped instead of being drawn to the origin.
- Updated dependencies [00a3845]
- Updated dependencies [00a3845]
- Updated dependencies [339a4d0]
- Updated dependencies [00a3845]
- Updated dependencies [00a3845]
- Updated dependencies [00a3845]
- Updated dependencies [ee289f0]
- Updated dependencies [339a4d0]
- Updated dependencies [339a4d0]
- Updated dependencies [339a4d0]
- Updated dependencies [00a3845]
- Updated dependencies [339a4d0]
- Updated dependencies [339a4d0]
  - @drawback/core@0.7.0

## 0.6.0

### Minor Changes

- 089768e: The serialized formats are named `drawback/<kind>`: documents are `drawback/document`, change sets `drawback/changes`, clipboard payloads `drawback/clipboard`, files `drawback/file` and bundles `drawback/bundle` (the exported constants such as `DOCUMENT_FORMAT` and `FILE_FORMAT` hold the new names). The HTML clipboard marker is `data-drawback-clipboard`.

  Breaking: data written with the old `interactive-canvas-*` names is rejected. Hosts that store documents, change sets or files must rewrite the `format` field to the new name before loading them.

### Patch Changes

- 4e13ae5: Free-draw strokes keep their shape when you release the pointer. Mouse and touch strokes are also smoother and no longer show pixel steps. Strokes keep every recorded point instead of being simplified on release. Mouse and touch input records one point per pointer event, like Excalidraw, instead of every coalesced sample. Pens still record every sample for pressure detail. The stroke outline is drawn with curves instead of straight segments.

  Free-draw strokes are now drawn at Excalidraw's weight: the pen is 2.125× the stroke width instead of 2.5×, with Excalidraw's sine pressure easing. Excalidraw stores freedraw widths at half the preset widths and draws them at 4.25×, so imported Excalidraw freedraw widths are now doubled. `freedrawSize` returns the new size.

- deff6ca: - `sync.changesSince()` returns changes that a `document.load` listener made, instead of rejecting the loaded revision.
  - Changing many elements at once is faster, most of all with many `elements.subscribe` listeners.
  - `links.canOpen` is only asked for link badges that are on screen.
- 6dd6553: The minimap shows the drawing as large as possible: it fits the content and the visible area instead of keeping the visible area centered. The visible area is a light tint without an outline; set `colors.viewport` or `--db-color-minimap-viewport` to outline it.
- 6dd6553: One blue everywhere: the selection, line points, zoom and history bars and the minimap toggle use the toolbar's blue instead of lilac. All floating buttons except the toolbar are the same flat bar (`.db-bar`), without gaps between active and hovered neighbors. Buttons that hosts add through `slots` get that look with `<Island className="db-bar">`; their position no longer adds it. `--db-color-bar-outline` is gone, as nothing draws that outline anymore. The help button is a `.db-bar` too; its `db-help` class is gone.
- Updated dependencies [8e9b8aa]
- Updated dependencies [9144722]
- Updated dependencies [089768e]
- Updated dependencies [4e13ae5]
- Updated dependencies [deff6ca]
- Updated dependencies [dfa6560]
- Updated dependencies [2c3d15f]
- Updated dependencies [1b876b5]
  - @drawback/core@0.6.0

## 0.5.0

### Minor Changes

- fa368f4: Selected straight lines and arrows show no selection box and have a middle handle that bends them into a curve. Selected lines and arrows with more points show them, so bends can be adjusted without entering point editing. `Mod+Enter` enters point editing, which adds more bends, and is listed in the keyboard shortcuts. Handles highlight under the pointer (`input.hoveredHandle()`, event `handle.hover`).

  Arrows bound to shapes no longer jump when an inner point is released. Point editing handles show as soon as it starts.

- 9e9ef5a: Arrows can connect to any point inside a shape: an end dropped inside a shape stays at that point, and an end dropped just outside its border attaches to the outline as before. Hold Alt to bind to the exact point under the pointer, also with elbow arrows. `bindings.configure({ defaultMode: 'element' })` restores the previous behavior, and `bindings.candidate()` accepts `exact`.

  Arrows with both ends on the same shape no longer flip.

  Arrows also snap to the corners of rectangles.

  While an arrow end is over a shape, a light gray band around the outline shows where it attaches to the border. Attachment points look like the points of selected arrows and highlight when the end snaps to them.

### Patch Changes

- 6e88361: Bulk edits, large documents, multiplayer previews and PNG exports take less time or no longer freeze the page. The exact repaint after panning a crowded scene is spread over several frames.

  PNG exports contain images at full resolution, and no web worker is used.

- 461a44e: Images are decoded and shrunk in the background, so adding or opening large images no longer freezes the canvas. Visible images over the memory budget are not loaded again, and an uploaded file is not downloaded again.
- eedcc6e: Panning, zooming, moving and editing are much faster in crowded scenes. With 200 or more elements on screen, the view keeps the last frame and repaints only what changed; with 1,000 or more, it scales the last frame while zooming. 250 ms after the last change the whole scene is drawn exactly. Moved elements keep their shapes and sketch paths.

  Custom renderers that read other elements may show their old state until that repaint; call `view.invalidate()` to redraw at once.

- 6990155: Fixes:

  - Duplicating a layer binds copied arrows to the copied shapes and keeps aspect locks.
  - An internal copy larger than 5 MB can be pasted again.
  - Commit hooks run once for checked change sets applied while an event is dispatched.
  - Writes that also change a group or layer reject unknown, non-namespaced style keys.
  - A lower `presence.configureRemote({ timeout })` applies to peers that are already connected.
  - HTML views are no longer re-attached on every repaint, so their iframes don't reload and their inputs keep focus.
  - The link popover stays open when the layout switches between compact and regular.
  - Layer thumbnails no longer flash a broken image while they update.

  Faster:

  - `document.snapshot()` and `serialize()` are about 4× faster on large documents. `snapshotFor()` no longer builds and discards a full snapshot.
  - Creating an element no longer re-sorts the whole render order.
  - Stale-peer checks use a timer when the scheduler supports `delay`, not a callback every frame.
  - `useCommand` no longer re-checks on every pan or zoom frame.
  - Setting unchanged canvas options, or a runtime change on one element, no longer repaints the whole scene.

  `ElementQuery.includeRestricted` is deprecated. It never had an effect, because `elements.query` always includes elements hidden by `core.view`.

- Updated dependencies [d362bef]
- Updated dependencies [fa368f4]
- Updated dependencies [6e88361]
- Updated dependencies [6c48b10]
- Updated dependencies [9e9ef5a]
- Updated dependencies [345457a]
- Updated dependencies [461a44e]
- Updated dependencies [721c117]
- Updated dependencies [eedcc6e]
- Updated dependencies [6990155]
- Updated dependencies [10e5a81]
- Updated dependencies [721c117]
- Updated dependencies [dd994e4]
  - @drawback/core@0.5.0

## 0.4.0

### Patch Changes

- @drawback/core@0.4.0

## 0.3.0

### Patch Changes

- @drawback/core@0.3.0

## 0.2.0

### Minor Changes

- 031647b: Dark mode now works like Excalidraw's: the scene canvases (and the in-place text editor) are shown through `invert(93%) hue-rotate(180deg)` instead of being drawn on a dark background, so black strokes read as light and document colors are left unchanged. New `theme` canvas option and `RenderContext.imageFilter`, which custom renderers apply to images and anything else that must keep its colors. `DefaultEditor` passes its theme to the canvas and no longer swaps the default background to `#121212`; color swatches use the same filter.

### Patch Changes

- 64cc24c: Hex grids support `majorEvery`: the grid is outlined in super-hexes of radius N − 1 (2 outlines a hex and its six neighbors), and the canvas settings show the "Major lines every" field for hex grids.
- Updated dependencies [88f8751]
- Updated dependencies [6ec51d8]
  - @drawback/core@0.2.0

## 0.1.0

Initial release.

### Minor Changes

- 145b911: Asset resolvers receive `purpose` (`display` or `export`), so hosts can serve a lighter rendition on the canvas and the original in image exports and bundles. `assets.source()` accepts the same option.
