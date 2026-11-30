# @drawback/ui

## 1.0.0

### Major Changes

- 1.0.0: the first stable release, validated by the Fumble VTT pilot (M12). The API reports in `etc/` are frozen; changes to them follow semver.

  - `sync.applyChanges(cs, { trust: 'checked', actor })` enforces permissions for a remote actor; applied results carry the committed `changeSet`.
  - `sync.project`, `document.snapshotFor` and `interactions.project` give each viewer only what they may see, with an optional record `transform`.
  - `transactions.onBeforeCommit` vetoes commits (`CommitRejectedError`, `transaction.rejected`); `{ trusted: true }` hooks also run for checked remote changes.
  - `editor.links`: link get/set as transactions, scheme handlers, an allowlist that never admits `javascript:`/`data:`/`vbscript:`/`file:`, the `link.open` event, Mod+click and a canvas link badge (`linkBadges` option).
  - `elements.setCreateData` stamps data (e.g. the creator) on every element an editor creates.
  - Permission resolvers receive `context.get` to read the state being evaluated.
  - Default UI: main menu items hide with `menu:<id>`, the layers add button with `layers:add`.

### Patch Changes

- Updated dependencies
  - @drawback/core@1.0.0
  - @drawback/canvas@1.0.0
  - @drawback/react@1.0.0
