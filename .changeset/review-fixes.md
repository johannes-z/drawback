---
'@drawback/core': patch
'@drawback/canvas': patch
'@drawback/react': patch
'@drawback/ui': patch
---

Fixes:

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
