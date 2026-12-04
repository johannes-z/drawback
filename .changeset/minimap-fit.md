---
'@drawback/canvas': patch
'@drawback/ui': patch
---

The minimap shows the drawing as large as possible: it fits the content and the visible area instead of keeping the visible area centered. The visible area is a light tint without an outline; set `colors.viewport` or `--db-color-minimap-viewport` to outline it.
