---
'@drawback/core': patch
---

`clipboard.pasteFromSystem()` falls back to the internal clipboard only when reading the system clipboard fails. When pasting what was read fails (for example an invalid payload, a permission error or a failing image insert), the promise now rejects with that error instead of pasting the internal clipboard in its place.
