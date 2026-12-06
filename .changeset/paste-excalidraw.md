---
'@drawback/core': minor
---

Content copied in Excalidraw can be pasted. `clipboard.pasteText` (and so Ctrl+V on the canvas) recognizes Excalidraw's `excalidraw/clipboard` data and pastes it like copied canvas content: centered at the pointer, into the active layer, and selected. Text bound to shapes and arrows becomes their label, and embedded images are uploaded through the configured uploader. `convertExcalidraw` accepts clipboard data as well as files.
