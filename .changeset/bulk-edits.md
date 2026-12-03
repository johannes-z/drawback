---
'@drawback/core': patch
'@drawback/canvas': patch
'@drawback/ui': patch
---

Bulk edits, large documents, multiplayer previews and PNG exports take less time or no longer freeze the page. The exact repaint after panning a crowded scene is spread over several frames.

PNG exports contain images at full resolution, and no web worker is used.
