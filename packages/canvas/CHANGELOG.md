# @drawback/canvas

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
