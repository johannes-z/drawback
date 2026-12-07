---
'@drawback/core': patch
---

A connector whose binding update throws while pasting or importing is now reported through `events.onError` (context `clipboard bindings:<type>`) instead of being ignored; the pasted element keeps its original props as before.
