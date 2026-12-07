---
'@drawback/core': patch
---

`editor.elements.describe` now reports an error thrown by an element type's `describe` hook through `events.onError` (context `describe:<type>`) instead of silently ignoring it; the description still falls back to the built-in or type label. `describeElement` takes an optional third argument, `report`, that receives such errors.
