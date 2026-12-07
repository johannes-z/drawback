---
'@drawback/core': minor
'@drawback/canvas': minor
---

Closed free-draw strokes take a background, like Excalidraw: when a stroke ends within 8 units of where it started, its inside is filled with the background color in the chosen fill style (hachure, cross-hatch or solid), and clicking inside selects it. `core.freedraw` now supports `fillColor`, `fillStyle` and `seed`, so the properties panel shows Background and Fill for strokes; open strokes ignore them, as in Excalidraw. `freedrawFillShape(element)` returns the filled area, or `undefined` for an open stroke.
