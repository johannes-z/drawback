# @drawback/react

## 0.8.0

### Patch Changes

- Updated dependencies [89fb0a7]
  - @drawback/core@0.8.0
  - @drawback/canvas@0.8.0

## 0.7.0

### Minor Changes

- 00a3845: `commands.execute()` returns a promise when the command's `run` returns one, so `await editor.commands.execute('core.paste')` now waits until the paste is applied; synchronous commands still return `true` or `false`. `core.copy`, `core.cut` and `core.paste` return their clipboard promises and report failures through `events.onError`. `useCommand().run` has the same return type. Keyboard shortcuts and the context menu report rejected async commands instead of leaving them unhandled.

### Patch Changes

- Updated dependencies [00a3845]
- Updated dependencies [00a3845]
- Updated dependencies [339a4d0]
- Updated dependencies [00a3845]
- Updated dependencies [00a3845]
- Updated dependencies [00a3845]
- Updated dependencies [00a3845]
- Updated dependencies [ee289f0]
- Updated dependencies [339a4d0]
- Updated dependencies [339a4d0]
- Updated dependencies [6a45e4a]
- Updated dependencies [339a4d0]
- Updated dependencies [00a3845]
- Updated dependencies [339a4d0]
- Updated dependencies [339a4d0]
  - @drawback/core@0.7.0
  - @drawback/canvas@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [8e9b8aa]
- Updated dependencies [9144722]
- Updated dependencies [089768e]
- Updated dependencies [4e13ae5]
- Updated dependencies [deff6ca]
- Updated dependencies [6dd6553]
- Updated dependencies [dfa6560]
- Updated dependencies [6dd6553]
- Updated dependencies [2c3d15f]
- Updated dependencies [1b876b5]
  - @drawback/core@0.6.0
  - @drawback/canvas@0.6.0

## 0.5.0

### Patch Changes

- 6990155: Fixes:

  - Duplicating a layer binds copied arrows to the copied shapes and keeps aspect locks.
  - An internal copy larger than 5 MB can be pasted again.
  - Commit hooks run once for checked change sets applied while an event is dispatched.
  - Writes that also change a group or layer reject unknown, non-namespaced style keys.
  - A lower `presence.configureRemote({ timeout })` applies to peers that are already connected.
  - HTML views are no longer re-attached on every repaint, so their iframes don't reload and their inputs keep focus.
  - The link popover stays open when the layout switches between compact and regular.
  - Layer thumbnails no longer flash a broken image while they update.

  Faster:

  - `document.snapshot()` and `serialize()` are about 4× faster on large documents. `snapshotFor()` no longer builds and discards a full snapshot.
  - Creating an element no longer re-sorts the whole render order.
  - Stale-peer checks use a timer when the scheduler supports `delay`, not a callback every frame.
  - `useCommand` no longer re-checks on every pan or zoom frame.
  - Setting unchanged canvas options, or a runtime change on one element, no longer repaints the whole scene.

  `ElementQuery.includeRestricted` is deprecated. It never had an effect, because `elements.query` always includes elements hidden by `core.view`.

- Updated dependencies [d362bef]
- Updated dependencies [fa368f4]
- Updated dependencies [6e88361]
- Updated dependencies [6c48b10]
- Updated dependencies [9e9ef5a]
- Updated dependencies [345457a]
- Updated dependencies [461a44e]
- Updated dependencies [721c117]
- Updated dependencies [eedcc6e]
- Updated dependencies [6990155]
- Updated dependencies [10e5a81]
- Updated dependencies [721c117]
- Updated dependencies [dd994e4]
  - @drawback/core@0.5.0
  - @drawback/canvas@0.5.0

## 0.4.0

### Patch Changes

- @drawback/core@0.4.0
- @drawback/canvas@0.4.0

## 0.3.0

### Patch Changes

- @drawback/core@0.3.0
- @drawback/canvas@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [031647b]
- Updated dependencies [64cc24c]
- Updated dependencies [88f8751]
- Updated dependencies [6ec51d8]
  - @drawback/canvas@0.2.0
  - @drawback/core@0.2.0

## 0.1.0

Initial release.
