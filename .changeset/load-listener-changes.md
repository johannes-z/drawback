---
'@drawback/core': patch
'@drawback/canvas': patch
---

- `sync.changesSince()` returns changes that a `document.load` listener made, instead of rejecting the loaded revision.
- Changing many elements at once is faster, most of all with many `elements.subscribe` listeners.
- `links.canOpen` is only asked for link badges that are on screen.
