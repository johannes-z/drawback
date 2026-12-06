---
'@drawback/core': patch
'@drawback/canvas': patch
---

Free-draw strokes keep their shape when you release the pointer. Mouse and touch strokes are also smoother and no longer show pixel steps. Strokes keep every recorded point instead of being simplified on release. Mouse and touch input records one point per pointer event, like Excalidraw, instead of every coalesced sample. Pens still record every sample for pressure detail. The stroke outline is drawn with curves instead of straight segments.

Free-draw strokes are now drawn at Excalidraw's weight: the pen is 2.125× the stroke width instead of 2.5×, with Excalidraw's sine pressure easing. Excalidraw stores freedraw widths at half the preset widths and draws them at 4.25×, so imported Excalidraw freedraw widths are now doubled. `freedrawSize` returns the new size.
