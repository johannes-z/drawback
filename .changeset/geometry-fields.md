---
'@drawback/ui': minor
---

The properties panel has a "Position & size" section for the selection: X, Y, width, height and (for one element) the angle, editable in place. Type a value and press Enter, use the arrow keys or the mouse wheel (while the field is focused), or drag a field's label left and right. With Shift, arrow keys step and dragging snaps by 10 (15° for the angle). One element keeps its opposite edge when resized; several scale together from their top-left corner. Fields are read-only where `core.move`, `core.resize` or `core.rotate` is missing or the element is locked.
