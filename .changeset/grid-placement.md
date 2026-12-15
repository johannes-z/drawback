---
'@drawback/core': minor
'@drawback/canvas': minor
'@drawback/ui': minor
---

The grid can be drawn over the content instead of under it: the document grid's new `placement` is `'background'` (the default) or `'overlay'`, which draws it above every element but still under the editor's selection and controls, so a grid stays visible over a map image. Exports with `grid: true` follow it. The canvas properties in the main menu offer it as "Below content" / "Above content", with icons of a solid shape over the grid and the grid over a shape.
