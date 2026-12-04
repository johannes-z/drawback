---
'@drawback/ui': patch
---

"Reset the canvas" also deletes locked and hidden elements and all layers, leaving one new empty layer. Layers and elements that `core.delete` protects stay.
