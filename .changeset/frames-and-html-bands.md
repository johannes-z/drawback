---
'@drawback/core': minor
'@drawback/canvas': minor
'@drawback/ui': minor
---

Frames and HTML z-banding (ADR 0014).

- New `core.frame` element and frame tool (F, in the toolbar's "more tools" menu). Elements store their frame in the optional `frameId` field.
- Frames clip their children (canvas, HTML views and exports). Moving a frame moves its children, and deleting, duplicating, copying or exporting a frame includes them. Local edits put elements into the frame that contains them (`frames.configure({ autoAssign })`).
- `editor.frames`: `list`, `children`, `frameOf`, `assign`, `startEditingName`/`stopEditingName` (double-click a frame's name), and the `frame.editing` event. `frameId` changes need `core.move`.
- HTML views now stack between canvas elements in render order. A canvas element that overlaps an HTML view below it is drawn on an extra scene canvas. `mountCanvas({ htmlBands })` caps the canvases (default 8; `1` restores the previous behavior), and `CanvasStats.sceneBands` reports them.
