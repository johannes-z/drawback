---
'@drawback/core': minor
'@drawback/ui': minor
---

The grid is a document-wide setting only; the per-user visibility override is gone. Hosts decide whether the grid setting syncs.

- Removed `grid.setLocalVisibility()` and `grid.localVisibility()`; `grid.visible()` now follows the document grid.
- `GridChangeEvent` no longer has `local`.
- `FileView` no longer has `gridVisible`; exports omit it and imports ignore it.
- Canvas settings no longer show "Show grid for me".
- Color pickers and other popovers now open above dialogs.
