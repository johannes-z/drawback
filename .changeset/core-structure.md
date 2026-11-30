---
'@drawback/core': patch
---

Internal restructuring (ADR 0015) with no API changes: commit derivations run as an ordered pipeline in which each step sees the changes of the steps before it, controllers declare the editor API they use, large modules are split, and private members are `#private`.
