---
'@drawback/core': minor
'@drawback/ui': minor
---

Rounded corners adapt to the shape's size like Excalidraw's: `cornerRadius` is the largest radius, and a corner never takes more than a quarter of the shorter side (for diamonds, of the half width or height). The properties panel's "Round" edges now set `cornerRadius: 32` (`ROUND_CORNER_RADIUS`) instead of 12, so large shapes get Excalidraw's rounder corners and small ones stay in proportion. `cornerRadiusFor(element, side)` returns the radius drawn. Excalidraw files and clipboard data with rounded corners keep adapting when resized.

New rectangles and diamonds have round edges by default, as in Excalidraw: their type default is `cornerRadius: 32`. Shapes keep the corners they were created with, so existing documents do not change. For sharp new shapes, set `styles.setDefaults({ cornerRadius: 0 }, { type: 'core.rectangle' })` (and `core.diamond`).

Existing documents look slightly different where a radius was more than a quarter of the shape's shorter side: those corners are now smaller.
