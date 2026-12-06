---
'@drawback/core': patch
---

`snapping.configure()` validates every setting (`enabled`, `objects`, `connectionPoints`, `guides` must be booleans; `gridTarget` one of `auto`, `intersection`, `center`) and ignores unknown keys, so snapping preferences from an imported file can no longer store invalid or extra values.
