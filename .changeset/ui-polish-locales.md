---
'@drawback/ui': major
'@drawback/canvas': minor
'@drawback/core': minor
---

UI polish and on-demand locales.

- Built-in catalogs other than English load on demand: `LANGUAGES` entries have a `load()`, `loadMessages(locale)` preloads (await it before mounting to skip the English first frame), and the editor keeps the previous language until the new catalog arrives. **Breaking:** `de` is no longer exported from `@drawback/ui`; import it from `@drawback/ui/locales/de`.
- Hovering an active option, tool or row darkens it (new tokens `--nx-color-primary-hover`, `--nx-color-primary-soft-hover`).
- The layers panel disables hide and lock where `core.lock` is denied, and it re-renders on permission changes.
- Remote cursor names are small neutral text above and right of the pointer.
- The grid's major-line step accepts 1 (no major lines, like Excalidraw's grid step 1), and minor lines are always dashed.
