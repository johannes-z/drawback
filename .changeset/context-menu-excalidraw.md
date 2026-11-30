---
'@drawback/core': minor
'@drawback/ui': minor
---

Context menu aligned with Excalidraw's, and object snapping is off by default.

- **Breaking default:** `snapping.settings().objects` now defaults to `false`. Shapes still snap to the grid (while it is shown) and to anchors, but not to other shapes' edges and centers until object snapping is turned on. Call `editor.snapping.configure({ objects: true })` to restore the old behavior.
- New core commands: `core.snapping.objects.toggle` (Alt+S), `core.snapping.midpoints.toggle`, `core.bindings.toggle` and `core.view.toggle` (Alt+R).
- The context menu follows Excalidraw's order and look. It is a compact list with check marks for toggles and shortcuts as plain text, and no item is focused when it opens. New entries: copy to clipboard as PNG (Shift+Alt+C) and SVG, snap to objects, arrow binding, snap to midpoints, view mode, minimap and canvas properties (Alt+/).
- New UI exports: `CanvasCommands` (registers `ui.copyAsPng`, `ui.copyAsSvg`, `ui.minimap.toggle` and `ui.canvasProperties.toggle`) and the command id constants. `ContextMenuItem.checked` and `MenuEntry.checked` render toggle items. The minimap can be toggled; it starts shown in `<DefaultEditor>`.
- Dialogs close on Escape even when focus has left them, which happens in Safari after clicking a button.
