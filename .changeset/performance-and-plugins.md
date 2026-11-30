---
'@drawback/core': minor
'@drawback/canvas': minor
'@drawback/react': minor
'@drawback/ui': minor
'@drawback/fonts': minor
---

Performance pass, plugins and decoupling (ADR 0016).

- `definePlugin` and `editor.plugins` (`install`, `uninstall`, `list`, `has`; `createEditor({ plugins })`; `plugin.change` event) package element types, tools, commands, key bindings, capabilities, fonts, link schemes, commit and paste hooks, plus `canvas` and `ui` facets that views and the default UI install automatically. `<UiPlugins />` for custom layouts.
- Much faster group, selection, duplicate, copy and layer operations; cached geometry, bounds and resolved styles; memoized whole-document queries; level-of-detail drawing (`mountCanvas({ detailThreshold })`).
- `useCommand` re-checks after `COMMAND_EVENTS` only (exported); new `command.change` event.
- `toError` is exported from core; `@drawback/fonts/assets` exports every font file URL as `fontFiles`.
- The JSON value limit is 10,000,000 (documents with up to 100,000 records load again).
- Values returned by `elements.query`, `elements.inRenderOrder` and `resolveStyle` are frozen.
