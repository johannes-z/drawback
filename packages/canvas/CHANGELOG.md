# @drawback/canvas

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
