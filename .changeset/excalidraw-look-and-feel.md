---
'@drawback/core': minor
'@drawback/canvas': minor
'@drawback/ui': minor
---

Excalidraw look and feel (M13, ADR 0013).

- Hand-drawn rendering through roughjs. `style.roughness` 0/1/2 is architect, artist or cartoonist, and artist stays the default. Rough strokes, fills and arrowheads are deterministic per element seed.
- Elbow arrows: `props.elbowed` and `props.fixedSegments`, plus `linear.setArrowType(ids, 'sharp' | 'curved' | 'elbow')`. `routeElbow` exposes the DOM-free router. Segments can be dragged to pin them.
- Lines are curved by default. `linear.setClosed(ids, closed)` turns lines with three or more points into polygons.
- Connector hooks: `withEndpoints` receives `startTarget`/`endTarget` bounds, and the optional `routed(element)` hook re-derives whole-path connectors.
- Subtler default grid: a solid major line every 5 cells, with dashed minor lines that stay put while panning.
- The minimap keeps a stable extent and shows drag previews, and `setOptions` ignores unchanged options.
- Default UI: `ZoomControls` is a zoom % menu with a minimap toggle (`ZoomControlsProps.minimap`). The minimap moves from the bottom right into it. Icon choices for stroke width (thin, medium, bold), stroke style, sloppiness, line edges, polygon and arrow type. Style changes become the defaults of every drawing tool that supports them. `Shift+0` resets the zoom.
