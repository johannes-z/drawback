---
'@drawback/core': patch
---

Small ellipses and rounded corners keep their minimum tessellation detail again: ellipses use at least 16 segments and rounded corners at least 2 steps, so tiny shapes no longer turn into coarse polygons in hit testing and bounds.
