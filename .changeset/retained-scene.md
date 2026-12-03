---
'@drawback/core': patch
'@drawback/canvas': patch
---

Panning, zooming, moving and editing are much faster in crowded scenes. With 200 or more elements on screen, the view keeps the last frame and repaints only what changed; with 1,000 or more, it scales the last frame while zooming. 250 ms after the last change the whole scene is drawn exactly. Moved elements keep their shapes and sketch paths.

Custom renderers that read other elements may show their old state until that repaint; call `view.invalidate()` to redraw at once.
