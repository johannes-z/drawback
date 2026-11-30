# ADR 0014: M14 frames, HTML z-banding and width-matched fonts

- Status: accepted
- Date: 2026-11-30
- Milestone: M14 ([architecture](../architecture.md) §12 v1.x backlog)

## Context

Three gaps remained after M13:

- HTML views always painted above every canvas-drawn element (the architecture document §3.2), so a token's HTML view could not sit under an arrow.
- Excalidraw-style frames were in the v1.x backlog.
- The default hand-drawn font (Caveat) was about 30 % narrower than Inter, so switching a text's font changed its width.

The text properties also needed proper icon radio groups and a picker for every registered font.

## Decisions

1. **HTML z-banding.**
   - The view now keeps several scene canvases ("bands"). It walks the visible elements in render order. A canvas element moves to a new band only when its visual bounds overlap an HTML view mounted above the current band.
   - Band canvases and HTML wrappers get sequential z-indexes in the canvas root, which is now an isolated stacking context. The overlay canvas stays on top.
   - Scenes without HTML renderers skip planning and keep one canvas.
   - `mountCanvas({ htmlBands })` caps the number of canvases (default 8, at most 64). Past the cap, the remaining canvas elements draw below those views. `1` restores the v1 behavior.
   - `CanvasStats.sceneBands` reports the canvases in use.
2. **Frames are `core.frame` elements; children store `frameId`.**
   - `frameId` is an optional element field, like `groupId`. Adding it keeps format version 1.
   - A `frameId` that points to a missing element or a non-frame is tolerated and ignored, so remote change sets never fail on ordering.
   - Frames do not nest.
   - Frames cannot be rotated or flipped, and connectors cannot bind to them.
3. **Frame behavior is derived at commit, for local origins only** (like bindings):
   - deleting a frame deletes its children;
   - translating a frame (not resizing it) moves children that the transaction did not move itself;
   - with `frames.configure({ autoAssign })` (default on), an element joins the smallest frame that fully contains it and leaves its frame once it no longer overlaps it. An explicit `frameId` in the transaction wins.
   - The derived operations run before binding derivation, so connectors bound to moved children follow.
   - Remote changes carry their derived operations and are never adjusted.
4. **Previews.** The interaction deriver chains frame children, then bindings, so a dragged frame previews its children and their connectors. Snapping excludes a moving frame's children.
5. **Rendering.**
   - `drawElement` clips children to their frame. The live view uses the previewed frame.
   - SVG export wraps each child, whether drawn, `exportSvg` markup or a raster, in the frame's clip path.
   - HTML views of children get a CSS `clip-path` polygon.
   - Frames draw a thin border and a screen-sized name. Names are hidden in exports and while being edited.
   - Export of a frame includes its children. Clipped content does not widen export bounds.
6. **Interaction.**
   - Frames hit only on their border and name label. The scene tracks frame ids so the screen-sized label, which lies outside the indexed bounds, can be hit.
   - Children are not hit outside their frame.
   - Double-clicking the label starts `frames.startEditingName`, and the canvas view shows an input. The F key selects the frame tool, which sits in the toolbar's "more tools" menu.
7. **Duplicate, copy and paste** include a frame's children and remap `frameId`. A pasted child whose frame is not in the payload joins whatever frame it lands in.
8. **Permissions.** `frameId` is covered by `core.move`.
9. **Fonts.** `@drawback/fonts` now maps:
   - `core.sans` to Inter;
   - `core.hand` to Architects Daughter;
   - `core.mono` to Inconsolata.

   All three average about 0.5 em per character, so their widths match within 2 %.

   `extraFonts()` and `registerExtraFonts()` add Caveat, Lora and Shantell Sans for the font picker. `FontDescriptor` gained optional `label` and `category`, and `fonts.used()` lists the document's fonts.

10. **Text properties.**
    - Text color comes first.
    - Font family is a radio group of three quick picks (hand-drawn, normal, code) plus a button that opens `FontPicker`. The picker has a search box, the fonts used in the scene, then every other registered font, each name drawn in its own font.
    - Font size uses S/M/L/XL glyph buttons through the new `ChoiceOption.glyph`.

## Consequences

- Hosts that pass explicit `files` to `registerDefaultFonts` must map the new file names. Caveat moved to the extras.
- Existing `core.hand` text renders wider. Fixed-width boxes re-wrap; auto-width boxes keep their stored size until refit (`text.refit`).
- Elements drawn into a frame, or moved into one, gain a `frameId` in the same transaction. Servers that validate field changes must allow `frameId` under `core.move`.
- Each extra band costs one viewport-sized canvas. The cap bounds memory.
