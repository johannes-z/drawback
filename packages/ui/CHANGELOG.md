# @drawback/ui

## 0.8.0

### Minor Changes

- 89fb0a7: The canvas properties in the main menu have a grid opacity slider, like the element opacity in the properties panel. The grid placement and opacity controls add the `grid.opacity`, `grid.placement`, `grid.placement.background` and `grid.placement.overlay` strings to the locales.
- 89fb0a7: The grid can be drawn over the content or between layers instead of under it: the document grid's new `placement` is `'background'` (the default), `'overlay'`, which draws it above every element but still under the editor's selection and controls, so a grid stays visible over a map image, or `{ aboveLayer: id }`, which draws it right above that layer and its sublayers and under the layers above, e.g. over a map layer but under the tokens. `editor.grid.layersBelow()` returns the layers drawn under the grid. Exports with `grid: true` follow it. The canvas properties in the main menu offer it as "Below content" / "Above content", with icons of a solid shape over the grid and the grid over a shape; they hide the switch while a host has placed the grid above a layer. Hosts with their own layers pass `gridPlacements` (a list of `{ placement, label }`) to `DefaultEditor`, `MainMenu` or `CanvasPropertiesPanel` to offer their placements in a list instead, e.g. Below content / Above “Map” / Above content.
- 89fb0a7: The default editor's toolbar never wraps onto a second row. Where the top row is too narrow, its last tools move into the "more tools" menu one by one, ahead of the tools that are always there; only when even its first three tools do not fit does the editor take the compact layout, and it returns to the regular one once there is room. `Toolbar` takes the room it may use as `maxWidth` and reports with `onShortfall` how much it still lacks.

### Patch Changes

- 89fb0a7: Escape closes the default editor's open layers panel before it cancels anything on the canvas, from the canvas or from inside the panel, and returns focus to the canvas. It still only ends a rename while one is in progress, and leaves open dialogs and popovers to handle it themselves.
- 89fb0a7: The color picker's hex field takes and shows codes with an alpha channel (`#rgba`, `#rrggbbaa`), which the document already accepts, instead of showing an empty field for them.
- f778796: Pill buttons (`db-pill`, e.g. in the `topRight` slot) keep their label on one line; the toolbar moves tools into its menu to make room for them instead. The start and end arrowhead rows in the properties panel no longer touch.
- Updated dependencies [89fb0a7]
  - @drawback/core@0.8.0
  - @drawback/canvas@0.8.0
  - @drawback/react@0.8.0

## 0.7.0

### Minor Changes

- 00a3845: Images can be exported in dark mode, like Excalidraw: `exportImage({ theme: 'dark' })` renders through the view's dark-mode filter (background included) while images keep their colors, for PNG and SVG. The export dialog has a Dark mode switch that follows the editor theme until toggled.
- 00a3845: The properties panel matches Excalidraw for free-draw strokes: a new Pressure control switches the selected strokes and the freedraw tool between constant width and pressure-sensitive, and sloppiness is no longer offered, since strokes never used it (`core.freedraw` now supports only `strokeColor` and `strokeWidth`). Opacity can be set before drawing: `ToolDefaults` has an `opacity` that the shape, line, arrow, freedraw and text tools apply to new elements, and the panel shows it while such a tool is active. `text.startCreating()` takes an `opacity`. The panel is as tall as its content instead of the full height.
- ee289f0: Migrations and legacy fallbacks are removed:

  - Element types no longer take `migrations`. A record whose `typeVersion` is older than its registered type is rejected on load (and reported, staying uninterpreted, when its type is registered later); newer versions are still carried along unchanged.
  - `io.registerDocumentMigration()` and the `DocumentMigration` type are removed: `io.parse()` and the imports accept only the current file `formatVersion`.
  - `document.migrate()` is removed.
  - Custom element types that declare no `style` support no style keys, instead of the stroke and fill keys.
  - `ElementQuery.includeRestricted` is removed (it had no effect on `query`); `inRenderOrder` takes a `RenderOrderQuery`, which keeps it.
  - The `LinkDialog` alias of `LinkEditor` is removed.

- 00a3845: Opacity picked in the properties panel, with or without a selection, becomes the opacity of every tool that creates elements, like the other style options. The freedraw Pressure control always shows the mode the next stroke uses. `Choice` takes `segmented` for one framed control with a filled active option; the theme and grid settings and the export dialog's scale use it.

### Patch Changes

- 00a3845: Activating a tool that does not work on the selection (any tool but the selection tool, e.g. a shape, freedraw, text, hand or eraser) clears the selection, as in Excalidraw, so the properties panel shows that tool's defaults instead of the previous selection. The properties panel is 195px wide, like Excalidraw's.
- 6a45e4a: Failures that were silently ignored are now reported through `events.onError`: the export dialog's preview and download (an export without image data now fails instead of saving nothing or an empty SVG), layer thumbnails, and the color picker's eyedropper (cancelling with Escape is still ignored). Snap guides with malformed points are skipped instead of being drawn to the origin.
- 00a3845: `tools.setDefaults()` emits a new `tool.defaults.change` event (`{ tool, defaults }`), so UIs can follow tool defaults without polling. The line and arrow properties re-render from it instead of forcing a re-render after each change, so they also follow defaults set elsewhere.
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
  - @drawback/react@0.7.0
  - @drawback/canvas@0.7.0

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

### Patch Changes

- 6dd6553: The minimap shows the drawing as large as possible: it fits the content and the visible area instead of keeping the visible area centered. The visible area is a light tint without an outline; set `colors.viewport` or `--db-color-minimap-viewport` to outline it.
- 6dd6553: One blue everywhere: the selection, line points, zoom and history bars and the minimap toggle use the toolbar's blue instead of lilac. All floating buttons except the toolbar are the same flat bar (`.db-bar`), without gaps between active and hovered neighbors. Buttons that hosts add through `slots` get that look with `<Island className="db-bar">`; their position no longer adds it. `--db-color-bar-outline` is gone, as nothing draws that outline anymore. The help button is a `.db-bar` too; its `db-help` class is gone.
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
  - @drawback/react@0.6.0

## 0.5.0

### Minor Changes

- 93d8a0d: New theme tokens. `--db-color-bar-active-hover` is the hover of an active control in the zoom and history bars (the open zoom menu, the pressed minimap toggle); it follows `--db-color-bar-active` and `--db-color-primary` by default. Pressed buttons in those bars, such as the grid toggle, now keep their `--db-color-primary-soft-hover` on hover instead of turning neutral. The minimap's colors are tokens too: `--db-color-minimap-background`, `-minimap-element`, `-minimap-viewport` and `-minimap-viewport-fill`. They default to the surface and primary colors, so hosts that theme those get a matching minimap; the defaults draw as before.

  The help button is a bar like zoom and history (class `db-help`): same height, padding and bar colors, so the bottom row reads as one.

- 6c48b10: Right-clicking a layer row in the layers panel opens a layer menu instead of the canvas menu for the current selection: cut, copy and paste (whole layers; paste puts copied elements into the layer and a copied layer above it), duplicate, lock or unlock, hide or show, and delete layer. Their shortcuts (Mod+X/C/V, Mod+D, Mod+Shift+L, Mod+Shift+H, Delete) show in the menu and work while a layer row has focus, as do those of registered layer items. Context menu items choose their menu with `target: 'canvas' | 'layer'` (default `'canvas'`); layer items get the layer as `context.layer`.

  Layer rows also get a delete button. Deleting removes the layer with its nested layers and all their elements in one undoable step, asks first when the layer is not empty, and is offered only where `core.delete` allows it and at least one layer would remain. Hide the button and menu item with `layers:delete`.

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

- d7c0e90: The properties panel shows "Crop image" only when a single image is selected, instead of disabling it for everything else.
- 721c117: Shortcuts are shown with the keys of the user's keyboard layout, for example `Ctrl+Ä` instead of `Ctrl+'` on a German keyboard. Shortcuts with `/`, `\`, `;`, `,`, `.` or a backtick also work by physical key, so `Alt+/` can be pressed where `/` needs Shift.

  `Mod++` zooms in on every layout, and `Mod+ArrowUp` and `Mod+ArrowDown` bring the selection forward and send it backward. Shortcuts keep working after clicking buttons, menus and dialogs: the canvas gets the focus back.

  Editors created in a browser detect the platform when `createEditor` gets no `platform`, so Cmd shortcuts work on Macs without setting it.

- a53b66b: The link popover no longer covers the properties and layers panels: it now sits below the editor controls.
- d43557e: "Reset the canvas" also deletes locked and hidden elements and all layers, leaving one new empty layer. Layers and elements that `core.delete` protects stay.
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

- b04c9f5: The search field of the keyboard shortcuts dialog stays visible while scrolling.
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
  - @drawback/react@0.5.0

## 0.4.0

### Minor Changes

- 14d5bc9: `registry.propertyEditors.register(type, component, { placement: 'start' })` shows a property editor above the style sections instead of below them; `registry.propertyEditors.placement(type)` reads it back. A component registered for several element types now shows once, with every selected element of those types, instead of once per type.

### Patch Changes

- @drawback/core@0.4.0
- @drawback/canvas@0.4.0
- @drawback/react@0.4.0

## 0.3.0

### Minor Changes

- e3c754c: The compact (phone) layout works on real phones and follows Excalidraw's mobile UI. `DefaultEditor` now measures itself and switches to it below 640px wide, or below 500px tall on touch devices (phones in landscape); the root carries `data-layout="compact"` (or `"regular"`), and the compact styles key on that attribute instead of a container query.

  In the compact layout:

  - Controls use Excalidraw's phone scale (36px buttons).
  - The toolbar docks to the bottom edge and shows only hand, select, draw, eraser, a shapes button (rectangle, diamond, ellipse) and a lines button (arrow, line). A group button shows its last used tool; a tap activates it and opens a popover with the others. Everything else moves into the "more tools" menu, which opens upward; the tool lock is left out on phones. Host toolbar items stay in the row.
  - The bottom controls keep only undo/redo, as subtle bare icons lined up with the toolbar's right edge: zoom (with the minimap), grid and the shortcuts help are hidden.
  - Hotkey hints are hidden, on tool buttons and in menus.
  - The properties and layers panels share one bottom sheet between the top bar and the bottom controls: properties open from a new style toggle (`properties-toggle`) instead of on every selection, opening one panel closes the other, and both start closed on phones even when `initialOpen` lists them.
  - Safe-area insets are respected.

  New: `compact` on `UiContextValue` and `UiProviderProps`, the `'properties'` panel id, the `'top-end'` popover placement and the `properties.toggle` message.

  Arrowhead choices in the properties panel are icons instead of text labels (start heads point left, end heads right); their names remain as accessible labels and tooltips.

- 06ba637: The built-in icons no longer come from the `lucide-react` package, which is no longer a dependency: general icons keep Lucide's outlines (vendored as data, ISC, see `THIRD_PARTY_NOTICES.md`), and drawback's own icons (arrowheads, stroke width and style, sloppiness, edges, arrow types, polygon, polyline, fonts) are redrawn on Lucide's 24-unit grid in Lucide's style. All icons render through one component with the same stroke, caps and corners, so the set reads as one family. Icon overrides through the registry are unchanged, and Lucide components can still be registered.
- 56c01dc: The properties panel has a "Position & size" section for the selection: X, Y, width, height and (for one element) the angle, editable in place. Type a value and press Enter, use the arrow keys or the mouse wheel (while the field is focused), or drag a field's label left and right. With Shift, arrow keys step and dragging snaps by 10 (15° for the angle). One element keeps its opposite edge when resized; several scale together from their top-left corner. Fields are read-only where `core.move`, `core.resize` or `core.rotate` is missing or the element is locked.

### Patch Changes

- 2fd211d: The properties panel's actions are grouped into two rows with separators, like the toolbar: duplicate and delete, then group and ungroup; flips, then lock, link and crop. The stroke style icons tell dashed and dotted apart more clearly at small sizes.
- e3c754c: The opacity slider in the properties panel has a custom look: a thin track filled up to the value, a round thumb with a focus ring, and a fixed-width percentage label.
  - @drawback/core@0.3.0
  - @drawback/canvas@0.3.0
  - @drawback/react@0.3.0

## 0.2.0

### Minor Changes

- 031647b: Dark mode now works like Excalidraw's: the scene canvases (and the in-place text editor) are shown through `invert(93%) hue-rotate(180deg)` instead of being drawn on a dark background, so black strokes read as light and document colors are left unchanged. New `theme` canvas option and `RenderContext.imageFilter`, which custom renderers apply to images and anything else that must keep its colors. `DefaultEditor` passes its theme to the canvas and no longer swaps the default background to `#121212`; color swatches use the same filter.
- 9710cff: The CSS prefix changed from `nx` to `db`: classes are now `.db-*` (for example `.db-editor`, `.db-island`, `.db-layers`) and design tokens are `--db-*` (for example `--db-color-primary`). Rename both in host stylesheets and theme overrides.
- 88f8751: New `core.rename` capability (layers): changing a layer's `name` now needs it in addition to `core.manage-layers`, so a host can allow creating layers inside a layer while keeping its name fixed. The layers panel only opens the rename field (double-click, F2) when the row may be renamed.
- b21f5ff: Layer rows in the layers panel show the layer's name as a tooltip (instead of a permission reason) and get a "+" button that creates a layer inside that layer. It needs `core.manage-layers` on the layer and is hidden together with the header's add button (`layers:add`).
- 6ec51d8: Pressing Escape twice quickly leaves zen mode, like VS Code. `DefaultEditor` no longer shows the "Exit zen mode" button; the "Zen mode" context menu entry and `Alt+Z` still toggle it.

### Patch Changes

- 64cc24c: Hex grids support `majorEvery`: the grid is outlined in super-hexes of radius N − 1 (2 outlines a hex and its six neighbors), and the canvas settings show the "Major lines every" field for hex grids.
- 8fe3eb0: The properties panel stays hidden while a drawing tool without style options is active (such as the frame tool), instead of showing an empty panel.
- Updated dependencies [031647b]
- Updated dependencies [64cc24c]
- Updated dependencies [88f8751]
- Updated dependencies [6ec51d8]
  - @drawback/canvas@0.2.0
  - @drawback/core@0.2.0
  - @drawback/react@0.2.0

## 0.1.0

Initial release.

### Patch Changes

- 4637130: Layers panel: 1px gap between rows, indent guides (shown on hover, the active one always), a clearer drop indicator (a line with a start marker at the target's indent, a filled outline for dropping inside, steady while moving across rows and the gaps between them, no longer clipped above the first row) and a small drag badge with the item name or count instead of the full row snapshot. Expanded layers stay pinned at the top while their contents scroll past, and take drops. The whole panel height accepts drops: a layer dropped below the rows moves to the bottom of the root, which makes unnesting easy. Dropping elements next to an element of another layer no longer fails with "The reference element must be in the same layer", and dropping several elements keeps their order.
- 0e15afb: Separators no longer collapse when a context menu is taller than the viewport and scrolls.
- dbc62ef: Dragging an arrow end onto a shape no longer leaves the shape's binding anchors on screen after the drag. "Copy link to object" shows a short "Link copied" confirmation (`toast.linkCopied`); `CanvasCommands` now renders it.
- dbc62ef: New sloppiness icons (a clean stroke, a stroke with a second pass, a wobbly double stroke) and edge icons (a dotted square with a sharp or rounded solid corner). The shape "Edges" control now shows icons instead of text, like the line edges control.
