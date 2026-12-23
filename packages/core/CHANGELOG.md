# @drawback/core

## 0.8.0

### Minor Changes

- 89fb0a7: The grid can be drawn over the content or between layers instead of under it: the document grid's new `placement` is `'background'` (the default), `'overlay'`, which draws it above every element but still under the editor's selection and controls, so a grid stays visible over a map image, or `{ aboveLayer: id }`, which draws it right above that layer and its sublayers and under the layers above, e.g. over a map layer but under the tokens. `editor.grid.layersBelow()` returns the layers drawn under the grid. Exports with `grid: true` follow it. The canvas properties in the main menu offer it as "Below content" / "Above content", with icons of a solid shape over the grid and the grid over a shape; they hide the switch while a host has placed the grid above a layer. Hosts with their own layers pass `gridPlacements` (a list of `{ placement, label }`) to `DefaultEditor`, `MainMenu` or `CanvasPropertiesPanel` to offer their placements in a list instead, e.g. Below content / Above “Map” / Above content.

## 0.7.0

### Minor Changes

- 00a3845: `commands.execute()` returns a promise when the command's `run` returns one, so `await editor.commands.execute('core.paste')` now waits until the paste is applied; synchronous commands still return `true` or `false`. `core.copy`, `core.cut` and `core.paste` return their clipboard promises and report failures through `events.onError`. `useCommand().run` has the same return type. Keyboard shortcuts and the context menu report rejected async commands instead of leaving them unhandled.
- 00a3845: Free-draw strokes match Excalidraw's two pen modes. A new `variability` prop on `core.freedraw` is `'constant'` (one width, 1.4× the stroke width) or `'variable'` (pressure-sensitive, as before, and the default when the prop is missing). Like Excalidraw, the freedraw tool draws constant-width strokes until a pen is first used, which sets the tool's default `variability` to `'variable'`; set `variability` in the tool's default props to choose one. Excalidraw files keep their fixed-width strokes fixed-width and at Excalidraw's weight, instead of being drawn about 1.5× too thick. `freedrawSize(strokeWidth, variability?)` takes the mode, and `freedrawVariability(element)` reads it.
- 00a3845: Activating a tool that does not work on the selection (any tool but the selection tool, e.g. a shape, freedraw, text, hand or eraser) clears the selection, as in Excalidraw, so the properties panel shows that tool's defaults instead of the previous selection. The properties panel is 195px wide, like Excalidraw's.
- 00a3845: Closed free-draw strokes take a background, like Excalidraw: when a stroke ends within 8 units of where it started, its inside is filled with the background color in the chosen fill style (hachure, cross-hatch or solid), and clicking inside selects it. `core.freedraw` now supports `fillColor`, `fillStyle` and `seed`, so the properties panel shows Background and Fill for strokes; open strokes ignore them, as in Excalidraw. `freedrawFillShape(element)` returns the filled area, or `undefined` for an open stroke.
- 00a3845: The properties panel matches Excalidraw for free-draw strokes: a new Pressure control switches the selected strokes and the freedraw tool between constant width and pressure-sensitive, and sloppiness is no longer offered, since strokes never used it (`core.freedraw` now supports only `strokeColor` and `strokeWidth`). Opacity can be set before drawing: `ToolDefaults` has an `opacity` that the shape, line, arrow, freedraw and text tools apply to new elements, and the panel shows it while such a tool is active. `text.startCreating()` takes an `opacity`. The panel is as tall as its content instead of the full height.
- ee289f0: Migrations and legacy fallbacks are removed:

  - Element types no longer take `migrations`. A record whose `typeVersion` is older than its registered type is rejected on load (and reported, staying uninterpreted, when its type is registered later); newer versions are still carried along unchanged.
  - `io.registerDocumentMigration()` and the `DocumentMigration` type are removed: `io.parse()` and the imports accept only the current file `formatVersion`.
  - `document.migrate()` is removed.
  - Custom element types that declare no `style` support no style keys, instead of the stroke and fill keys.
  - `ElementQuery.includeRestricted` is removed (it had no effect on `query`); `inRenderOrder` takes a `RenderOrderQuery`, which keeps it.
  - The `LinkDialog` alias of `LinkEditor` is removed.

- 00a3845: `tools.setDefaults()` emits a new `tool.defaults.change` event (`{ tool, defaults }`), so UIs can follow tool defaults without polling. The line and arrow properties re-render from it instead of forcing a re-render after each change, so they also follow defaults set elsewhere.
- 339a4d0: `SystemClipboardBridge.read()` now types pasted files as `readonly AssetBlob[]` instead of `readonly unknown[]`. Browser `File` objects already fit; a custom bridge that returned other values gets a type error instead of failing when the image is inserted.

### Patch Changes

- 339a4d0: Small ellipses and rounded corners keep their minimum tessellation detail again: ellipses use at least 16 segments and rounded corners at least 2 steps, so tiny shapes no longer turn into coarse polygons in hit testing and bounds.
- 339a4d0: A connector whose binding update throws while pasting or importing is now reported through `events.onError` (context `clipboard bindings:<type>`) instead of being ignored; the pasted element keeps its original props as before.
- 339a4d0: `editor.elements.describe` now reports an error thrown by an element type's `describe` hook through `events.onError` (context `describe:<type>`) instead of silently ignoring it; the description still falls back to the built-in or type label. `describeElement` takes an optional third argument, `report`, that receives such errors.
- 339a4d0: `clipboard.pasteFromSystem()` falls back to the internal clipboard only when reading the system clipboard fails. When pasting what was read fails (for example an invalid payload, a permission error or a failing image insert), the promise now rejects with that error instead of pasting the internal clipboard in its place.
- 339a4d0: `snapping.configure()` validates every setting (`enabled`, `objects`, `connectionPoints`, `guides` must be booleans; `gridTarget` one of `auto`, `intersection`, `center`) and ignores unknown keys, so snapping preferences from an imported file can no longer store invalid or extra values.

## 0.6.0

### Minor Changes

- 8e9b8aa: Rounded corners adapt to the shape's size like Excalidraw's: `cornerRadius` is the largest radius, and a corner never takes more than a quarter of the shorter side (for diamonds, of the half width or height). The properties panel's "Round" edges now set `cornerRadius: 32` (`ROUND_CORNER_RADIUS`) instead of 12, so large shapes get Excalidraw's rounder corners and small ones stay in proportion. `cornerRadiusFor(element, side)` returns the radius drawn. Excalidraw files and clipboard data with rounded corners keep adapting when resized.

  New rectangles and diamonds have round edges by default, as in Excalidraw: their type default is `cornerRadius: 32`. Shapes keep the corners they were created with, so existing documents do not change. For sharp new shapes, set `styles.setDefaults({ cornerRadius: 0 }, { type: 'core.rectangle' })` (and `core.diamond`).

  Existing documents look slightly different where a radius was more than a quarter of the shape's shorter side: those corners are now smaller.

- 9144722: New context menu items, as in Excalidraw:

  - **Wrap selection in frame** puts the selected elements in a new frame with 16px padding, just below them (command `core.frame.wrap`, API `editor.frames.wrap(ids)`). It is shown when no frame is selected.
  - **Select all elements in frame** and **Remove all elements from frame** show when one frame is selected (commands `core.frame.selectChildren` and `core.frame.removeChildren`). Selecting leaves locked elements out, like select all.
  - **Copy to clipboard as text** copies the text of the selected text elements and labels, one per line (command `ui.copyAsText`, constant `COPY_AS_TEXT_COMMAND`). It is shown when the selection has text.
  - **Unbind text** turns the labels of the selected shapes and arrows into text elements at the same place (command `core.text.unbind`, API `editor.text.unbindLabels(ids)` and `editor.text.canUnbindLabel(id)`).

  The lock item reads "Lock" or "Unlock" depending on the selection instead of "Lock or unlock".

- 089768e: The serialized formats are named `drawback/<kind>`: documents are `drawback/document`, change sets `drawback/changes`, clipboard payloads `drawback/clipboard`, files `drawback/file` and bundles `drawback/bundle` (the exported constants such as `DOCUMENT_FORMAT` and `FILE_FORMAT` hold the new names). The HTML clipboard marker is `data-drawback-clipboard`.

  Breaking: data written with the old `interactive-canvas-*` names is rejected. Hosts that store documents, change sets or files must rewrite the `format` field to the new name before loading them.

- dfa6560: Content copied in Excalidraw can be pasted. `clipboard.pasteText` (and so Ctrl+V on the canvas) recognizes Excalidraw's `excalidraw/clipboard` data and pastes it like copied canvas content: centered at the pointer, into the active layer, and selected. Text bound to shapes and arrows becomes their label, and embedded images are uploaded through the configured uploader. `convertExcalidraw` accepts clipboard data as well as files.
- 2c3d15f: View mode no longer blocks the canvas background and grid settings: it protects the drawing from accidental edits. Who may change them is still up to `core.manage-canvas` and `core.manage-grid`.

### Patch Changes

- 4e13ae5: Free-draw strokes keep their shape when you release the pointer. Mouse and touch strokes are also smoother and no longer show pixel steps. Strokes keep every recorded point instead of being simplified on release. Mouse and touch input records one point per pointer event, like Excalidraw, instead of every coalesced sample. Pens still record every sample for pressure detail. The stroke outline is drawn with curves instead of straight segments.

  Free-draw strokes are now drawn at Excalidraw's weight: the pen is 2.125× the stroke width instead of 2.5×, with Excalidraw's sine pressure easing. Excalidraw stores freedraw widths at half the preset widths and draws them at 4.25×, so imported Excalidraw freedraw widths are now doubled. `freedrawSize` returns the new size.

- deff6ca: - `sync.changesSince()` returns changes that a `document.load` listener made, instead of rejecting the loaded revision.
  - Changing many elements at once is faster, most of all with many `elements.subscribe` listeners.
  - `links.canOpen` is only asked for link badges that are on screen.
- 1b876b5: Zooming past the smallest or largest zoom level keeps the point under the cursor in place instead of shifting the view.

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
