---
'@drawback/core': minor
'@drawback/canvas': minor
'@drawback/ui': minor
---

Fixes from the Fumble pilot feedback.

- Remote cursors move with remote drags: the local cursor is sent in the pointer's own frame, and remote cursors glide over `presence.configureRemote({ cursorInterpolation })` (default 80 ms, matching remote previews; `0` jumps). New `cursorAt(data, now)` helper.
- `snapping.configure({ grid: 'auto' })` now snaps to the grid only while it is shown (`grid.visible()`), not whenever the document has a grid.
- `viewport.centerOn` rejects its promise instead of throwing when the element does not exist.
- Default UI: a link dialog (`LinkDialog`, `LINK_COMMAND`, Mod+K, "Edit link…" in the context menu and the properties actions) sets and removes element links.
- "Scroll back to content" centers the content at 100% zoom instead of fitting it into the view.
