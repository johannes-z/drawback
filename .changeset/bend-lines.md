---
'@drawback/core': minor
'@drawback/canvas': minor
---

Selected straight lines and arrows show no selection box and have a middle handle that bends them into a curve. Selected lines and arrows with more points show them, so bends can be adjusted without entering point editing. `Mod+Enter` enters point editing, which adds more bends, and is listed in the keyboard shortcuts. Handles highlight under the pointer (`input.hoveredHandle()`, event `handle.hover`).

Arrows bound to shapes no longer jump when an inner point is released. Point editing handles show as soon as it starts.
