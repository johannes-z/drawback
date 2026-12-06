---
'@drawback/core': minor
'@drawback/canvas': minor
---

Free-draw strokes match Excalidraw's two pen modes. A new `variability` prop on `core.freedraw` is `'constant'` (one width, 1.4× the stroke width) or `'variable'` (pressure-sensitive, as before; the default when the prop is missing, so existing strokes do not change). Like Excalidraw, the freedraw tool draws constant-width strokes until a pen is first used, which sets the tool's default `variability` to `'variable'`; set `variability` in the tool's default props to choose one. Excalidraw files keep their fixed-width strokes fixed-width and at Excalidraw's weight, instead of being drawn about 1.5× too thick. `freedrawSize(strokeWidth, variability?)` takes the mode, and `freedrawVariability(element)` reads it.
