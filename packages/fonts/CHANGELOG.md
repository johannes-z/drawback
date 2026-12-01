# @drawback/fonts

## 0.1.0

First release of the 0.x line. Versions 1.0.0 to 2.0.0 were published too early and have been unpublished from npm. Their changes are all part of 0.1.0 and are listed below.

### 2.0.0 (unpublished)

#### Patch Changes

- Updated dependencies [145b911]
  - @drawback/core@2.0.0

### 1.0.2 (unpublished)

#### Patch Changes

- Updated dependencies [dbc62ef]
  - @drawback/core@1.0.2

### 1.0.1 (unpublished)

#### Patch Changes

- 28c8556: Width-matched default fonts and a font picker.

  - `core.hand` is now Architects Daughter and `core.mono` is Inconsolata. Both match Inter's average width, so switching fonts keeps a text's size. Hosts that pass `files` to `registerDefaultFonts` must map the new files (`DEFAULT_FONT_FILES`).
  - `extraFonts()` / `registerExtraFonts()` add Caveat (now `fonts.caveat`), Lora and Shantell Sans.
  - `FontDescriptor` takes an optional `label` and `category`, and `fonts.used()` lists the document's fonts.
  - Text properties: text color comes first. Font family is a radio group of hand-drawn, normal and code plus a searchable `FontPicker` for every registered font, and font size uses S/M/L/XL buttons (`ChoiceOption.glyph`).

- 28c8556: Performance pass, plugins and decoupling (ADR 0016).

  - `definePlugin` and `editor.plugins` (`install`, `uninstall`, `list`, `has`; `createEditor({ plugins })`; `plugin.change` event) package element types, tools, commands, key bindings, capabilities, fonts, link schemes, commit and paste hooks, plus `canvas` and `ui` facets that views and the default UI install automatically. `<UiPlugins />` for custom layouts.
  - Much faster group, selection, duplicate, copy and layer operations; cached geometry, bounds and resolved styles; memoized whole-document queries; level-of-detail drawing (`mountCanvas({ detailThreshold })`).
  - `useCommand` re-checks after `COMMAND_EVENTS` only (exported); new `command.change` event.
  - `toError` is exported from core; `@drawback/fonts/assets` exports every font file URL as `fontFiles`.
  - The JSON value limit is 10,000,000 (documents with up to 100,000 records load again).
  - Values returned by `elements.query`, `elements.inRenderOrder` and `resolveStyle` are frozen.

- dc7b93f: chore: validate npm trusted publishing
- 28c8556: Publishing and React cleanups.

  - The packages now ship `src/` too, so `@drawback/ui/styles.css` and the `source` export condition resolve from the published packages. Internal dependencies are `^` ranges, and the manifests link to the repository.
  - `@drawback/react` and `@drawback/ui` need React 19.2 or later (`useEffectEvent`).
  - Effects follow "You might not need an effect": no state copied from props (color hex field, opacity slider, font picker), no ref writes during render, and popovers no longer re-subscribe their document listeners on every render.
  - Hover colors on active controls are mixed from `--nx-color-primary`, so themed hosts get matching shades.
  - Remote cursor names are semibold.

- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [dc7b93f]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
- Updated dependencies [28c8556]
  - @drawback/core@2.0.0

### 1.0.0 (unpublished)

#### Major Changes

- 1.0.0: the first stable release, validated by the Fumble VTT pilot (M12). The API reports in `etc/` are frozen; changes to them follow semver.

  - `sync.applyChanges(cs, { trust: 'checked', actor })` enforces permissions for a remote actor; applied results carry the committed `changeSet`.
  - `sync.project`, `document.snapshotFor` and `interactions.project` give each viewer only what they may see, with an optional record `transform`.
  - `transactions.onBeforeCommit` vetoes commits (`CommitRejectedError`, `transaction.rejected`); `{ trusted: true }` hooks also run for checked remote changes.
  - `editor.links`: link get/set as transactions, scheme handlers, an allowlist that never admits `javascript:`/`data:`/`vbscript:`/`file:`, the `link.open` event, Mod+click and a canvas link badge (`linkBadges` option).
  - `elements.setCreateData` stamps data (e.g. the creator) on every element an editor creates.
  - Permission resolvers receive `context.get` to read the state being evaluated.
  - Default UI: main menu items hide with `menu:<id>`, the layers add button with `layers:add`.

#### Patch Changes

- Updated dependencies
  - @drawback/core@1.0.0
