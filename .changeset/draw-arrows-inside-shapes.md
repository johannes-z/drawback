---
'@drawback/core': minor
'@drawback/canvas': minor
---

Arrows can connect to any point inside a shape: an end dropped inside a shape stays at that point, and an end dropped just outside its border attaches to the outline as before. Hold Alt to bind to the exact point under the pointer, also with elbow arrows. `bindings.configure({ defaultMode: 'element' })` restores the previous behavior, and `bindings.candidate()` accepts `exact`.

Arrows with both ends on the same shape no longer flip.

Arrows also snap to the corners of rectangles.

While an arrow end is over a shape, a light gray band around the outline shows where it attaches to the border. Attachment points look like the points of selected arrows and highlight when the end snaps to them.
