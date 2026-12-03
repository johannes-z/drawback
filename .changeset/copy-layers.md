---
'@drawback/core': minor
---

The clipboard copies whole layers: `copyLayer(id)`, `cutLayer(id)`, `copyLayerToSystem(id)` and `cutLayerToSystem(id)` put a layer, its nested layers and their elements on the clipboard (payload field `copiedLayers`). Pasting creates them as new layers at the same coordinates, directly above `layerId` when given, and returns their ids as `layerIds`.
