---
'@drawback/core': minor
'@drawback/canvas': minor
'@drawback/ui': minor
---

The grid can be drawn over the content or between layers instead of under it: the document grid's new `placement` is `'background'` (the default), `'overlay'`, which draws it above every element but still under the editor's selection and controls, so a grid stays visible over a map image, or `{ aboveLayer: id }`, which draws it right above that layer and its sublayers and under the layers above, e.g. over a map layer but under the tokens. `editor.grid.layersBelow()` returns the layers drawn under the grid. Exports with `grid: true` follow it. The canvas properties in the main menu offer it as "Below content" / "Above content", with icons of a solid shape over the grid and the grid over a shape; they hide the switch while a host has placed the grid above a layer. Hosts with their own layers pass `gridPlacements` (a list of `{ placement, label }`) to `DefaultEditor`, `MainMenu` or `CanvasPropertiesPanel` to offer their placements in a list instead, e.g. Below content / Above “Map” / Above content.
