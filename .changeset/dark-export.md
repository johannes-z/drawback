---
'@drawback/canvas': minor
'@drawback/ui': minor
---

Images can be exported in dark mode, like Excalidraw: `exportImage({ theme: 'dark' })` renders through the view's dark-mode filter (background included) while images keep their colors, for PNG and SVG. The export dialog has a Dark mode switch that follows the editor theme until toggled.
