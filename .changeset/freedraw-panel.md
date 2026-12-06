---
'@drawback/core': minor
'@drawback/ui': minor
---

The properties panel matches Excalidraw for free-draw strokes: a new Pressure control switches the selected strokes and the freedraw tool between constant width and pressure-sensitive, and sloppiness is no longer offered, since strokes never used it (`core.freedraw` now supports only `strokeColor` and `strokeWidth`). Opacity can be set before drawing: `ToolDefaults` has an `opacity` that the shape, line, arrow, freedraw and text tools apply to new elements, and the panel shows it while such a tool is active. `text.startCreating()` takes an `opacity`. The panel is as tall as its content instead of the full height.
