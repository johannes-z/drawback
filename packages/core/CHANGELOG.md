# @drawback/core

## 0.5.0

### Minor Changes

- d362bef: Arrows attached to a point inside a shape stay attached when a drawing from another whiteboard app is opened. Arrows that end at a shape's edge no longer jump into the shape when it is moved.
- fa368f4: Selected straight lines and arrows show no selection box and have a middle handle that bends them into a curve. Selected lines and arrows with more points show them, so bends can be adjusted without entering point editing. `Mod+Enter` enters point editing, which adds more bends, and is listed in the keyboard shortcuts. Handles highlight under the pointer (`input.hoveredHandle()`, event `handle.hover`).

  Arrows bound to shapes no longer jump when an inner point is released. Point editing handles show as soon as it starts.

- 6c48b10: The clipboard copies whole layers: `copyLayer(id)`, `cutLayer(id)`, `copyLayerToSystem(id)` and `cutLayerToSystem(id)` put a layer, its nested layers and their elements on the clipboard (payload field `copiedLayers`). Pasting creates them as new layers at the same coordinates, directly above `layerId` when given, and returns their ids as `layerIds`.
- 9e9ef5a: Arrows can connect to any point inside a shape: an end dropped inside a shape stays at that point, and an end dropped just outside its border attaches to the outline as before. Hold Alt to bind to the exact point under the pointer, also with elbow arrows. `bindings.configure({ defaultMode: 'element' })` restores the previous behavior, and `bindings.candidate()` accepts `exact`.

  Arrows with both ends on the same shape no longer flip.

  Arrows also snap to the corners of rectangles.

  While an arrow end is over a shape, a light gray band around the outline shows where it attaches to the border. Attachment points look like the points of selected arrows and highlight when the end snaps to them.

- 345457a: Merge imports take `into`, a layer the file's layers nest inside (and its loose elements go into), and `reuseLayers`, which puts content into the document's layers of the same id instead of adding them again.

  `DefaultEditor` and `MainMenu` take `onOpenFile`, so a host decides what opening a file does; its errors show in the menu's toast. The main menu's Save now uses `DefaultEditor`'s `fileName`.

  The close button on error toasts keeps its icon visible on hover.

- 10e5a81: "Save to file" in the main menu saves `.drawback` files and always includes the images. The separate "Save with images" entry and its `menu.exportBundle` text are gone. Images that could not be opened again are no longer embedded; they keep their URL.

  The main menu also opens drawings from another popular whiteboard app, including their images. Opening a file asks before it replaces the current drawing.

- 721c117: Commands take a `category`: the keyboard shortcuts dialog lists them in a section with that title, so hosts can add as many sections as they need. Host commands without one are listed under "Other".

  The dialog also groups built-in shortcuts into Tools, View and Editor, shows every key separately, focuses the search field when it opens and keeps its size while searching.

- dd994e4: View mode hides the toolbar and switches to the hand tool; leaving it brings back the tool used before. Modes can set their own `tool`.

  Zen mode shows the toolbar and the zoom level without background, shadow and shortcut hints, and a button to leave it.

### Patch Changes

- 6e88361: Bulk edits, large documents, multiplayer previews and PNG exports take less time or no longer freeze the page. The exact repaint after panning a crowded scene is spread over several frames.

  PNG exports contain images at full resolution, and no web worker is used.

- 461a44e: Images are decoded and shrunk in the background, so adding or opening large images no longer freezes the canvas. Visible images over the memory budget are not loaded again, and an uploaded file is not downloaded again.
- 721c117: Shortcuts are shown with the keys of the user's keyboard layout, for example `Ctrl+Ä` instead of `Ctrl+'` on a German keyboard. Shortcuts with `/`, `\`, `;`, `,`, `.` or a backtick also work by physical key, so `Alt+/` can be pressed where `/` needs Shift.

  `Mod++` zooms in on every layout, and `Mod+ArrowUp` and `Mod+ArrowDown` bring the selection forward and send it backward. Shortcuts keep working after clicking buttons, menus and dialogs: the canvas gets the focus back.

  Editors created in a browser detect the platform when `createEditor` gets no `platform`, so Cmd shortcuts work on Macs without setting it.

- eedcc6e: Panning, zooming, moving and editing are much faster in crowded scenes. With 200 or more elements on screen, the view keeps the last frame and repaints only what changed; with 1,000 or more, it scales the last frame while zooming. 250 ms after the last change the whole scene is drawn exactly. Moved elements keep their shapes and sketch paths.

  Custom renderers that read other elements may show their old state until that repaint; call `view.invalidate()` to redraw at once.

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

## 0.4.0

## 0.3.0

## 0.2.0

### Minor Changes

- 88f8751: New `core.rename` capability (layers): changing a layer's `name` now needs it in addition to `core.manage-layers`, so a host can allow creating layers inside a layer while keeping its name fixed. The layers panel only opens the rename field (double-click, F2) when the row may be renamed.
- 6ec51d8: Pressing Escape twice quickly leaves zen mode, like VS Code. `DefaultEditor` no longer shows the "Exit zen mode" button; the "Zen mode" context menu entry and `Alt+Z` still toggle it.

## 0.1.0

Initial release.

### Minor Changes

- 145b911: Asset resolvers receive `purpose` (`display` or `export`), so hosts can serve a lighter rendition on the canvas and the original in image exports and bundles. `assets.source()` accepts the same option.

### Patch Changes

- dbc62ef: Dragging an arrow end onto a shape no longer leaves the shape's binding anchors on screen after the drag. "Copy link to object" shows a short "Link copied" confirmation (`toast.linkCopied`); `CanvasCommands` now renders it.
