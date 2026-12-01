# @drawback/ui

## 0.1.0

First release of the 0.x line. Versions 1.0.0 to 2.0.0 were published too early and have been unpublished from npm. Their changes are all part of 0.1.0 and are listed below.

### 2.0.0 (unpublished)

#### Patch Changes

- 4637130: Layers panel: 1px gap between rows, indent guides (shown on hover, the active one always), a clearer drop indicator (a line with a start marker at the target's indent, a filled outline for dropping inside, steady while moving across rows and the gaps between them, no longer clipped above the first row) and a small drag badge with the item name or count instead of the full row snapshot. Expanded layers stay pinned at the top while their contents scroll past, and take drops. The whole panel height accepts drops: a layer dropped below the rows moves to the bottom of the root, which makes unnesting easy. Dropping elements next to an element of another layer no longer fails with "The reference element must be in the same layer", and dropping several elements keeps their order.
- 0e15afb: Separators no longer collapse when a context menu is taller than the viewport and scrolls.
- Updated dependencies [145b911]
  - @drawback/core@2.0.0
  - @drawback/canvas@2.0.0
  - @drawback/react@2.0.0

### 1.0.2 (unpublished)

#### Patch Changes

- dbc62ef: Dragging an arrow end onto a shape no longer leaves the shape's binding anchors on screen after the drag. "Copy link to object" shows a short "Link copied" confirmation (`toast.linkCopied`); `CanvasCommands` now renders it.
- dbc62ef: New sloppiness icons (a clean stroke, a stroke with a second pass, a wobbly double stroke) and edge icons (a dotted square with a sharp or rounded solid corner). The shape "Edges" control now shows icons instead of text, like the line edges control.
- Updated dependencies [dbc62ef]
  - @drawback/core@1.0.2
  - @drawback/canvas@1.0.2
  - @drawback/react@1.0.2

### 1.0.1 (unpublished)

#### Patch Changes

- 28c8556: UI polish and on-demand locales.

  - Built-in catalogs other than English load on demand: `LANGUAGES` entries have a `load()`, `loadMessages(locale)` preloads (await it before mounting to skip the English first frame), and the editor keeps the previous language until the new catalog arrives. **Breaking:** `de` is no longer exported from `@drawback/ui`; import it from `@drawback/ui/locales/de`.
  - Hovering an active option, tool or row darkens it (new tokens `--nx-color-primary-hover`, `--nx-color-primary-soft-hover`).
  - The layers panel disables hide and lock where `core.lock` is denied, and it re-renders on permission changes.
  - Remote cursor names are small neutral text above and right of the pointer.
  - The grid's major-line step accepts 1 (no major lines, like Excalidraw's grid step 1), and minor lines are always dashed.

- 28c8556: Excalidraw-style color controls for stroke, background, text color and the canvas background.

  - `ColorField` shows five quick picks and a current-color button that opens the new `ColorPicker`.
  - `ColorPicker` has a 5×3 color grid with q–t, a–g and z–b hotkeys, a shades row (Shift+1–5; none for transparent, white and black) and a hex code input with a pipette that picks a color from anywhere on screen (the browser's EyeDropper; Chromium only, so the button is hidden elsewhere).
  - `ColorField` takes `kind: 'stroke' | 'background'` to choose the grid's default shade (darkest for strokes, light for backgrounds).
  - The open-color palette and helpers are exported: `COLOR_GRID`, `COLOR_SHADES`, `DEFAULT_SHADE`, `familyColor`, `familyOf` and `normalizeHex`.
  - `STROKE_COLORS` and `FILL_COLORS` now hold Excalidraw's five quick picks; grape was dropped.
  - Transparent shows as a checkerboard.
  - `Popover` now focuses its content once it is positioned, which fixes keyboard focus on open. It prefers an element marked `data-autofocus`.

- 28c8556: Context menu aligned with Excalidraw's, and object snapping is off by default.

  - **Breaking default:** `snapping.settings().objects` now defaults to `false`. Shapes still snap to the grid (while it is shown) and to anchors, but not to other shapes' edges and centers until object snapping is turned on. Call `editor.snapping.configure({ objects: true })` to restore the old behavior.
  - New core commands: `core.snapping.objects.toggle` (Alt+S), `core.snapping.midpoints.toggle`, `core.bindings.toggle` and `core.view.toggle` (Alt+R).
  - The context menu follows Excalidraw's order and look. It is a compact list with check marks for toggles and shortcuts as plain text, and no item is focused when it opens. New entries: copy to clipboard as PNG (Shift+Alt+C) and SVG, snap to objects, arrow binding, snap to midpoints, view mode, minimap and canvas properties (Alt+/).
  - New UI exports: `CanvasCommands` (registers `ui.copyAsPng`, `ui.copyAsSvg`, `ui.minimap.toggle` and `ui.canvasProperties.toggle`) and the command id constants. `ContextMenuItem.checked` and `MenuEntry.checked` render toggle items. The minimap can be toggled; it starts shown in `<DefaultEditor>`.
  - Dialogs close on Escape even when focus has left them, which happens in Safari after clicking a button.

- 28c8556: Excalidraw look and feel (M13, ADR 0013).

  - Hand-drawn rendering through roughjs. `style.roughness` 0/1/2 is architect, artist or cartoonist, and artist stays the default. Rough strokes, fills and arrowheads are deterministic per element seed.
  - Elbow arrows: `props.elbowed` and `props.fixedSegments`, plus `linear.setArrowType(ids, 'sharp' | 'curved' | 'elbow')`. `routeElbow` exposes the DOM-free router. Segments can be dragged to pin them.
  - Lines are curved by default. `linear.setClosed(ids, closed)` turns lines with three or more points into polygons.
  - Connector hooks: `withEndpoints` receives `startTarget`/`endTarget` bounds, and the optional `routed(element)` hook re-derives whole-path connectors.
  - Subtler default grid: a solid major line every 5 cells, with dashed minor lines that stay put while panning.
  - The minimap keeps a stable extent and shows drag previews, and `setOptions` ignores unchanged options.
  - Default UI: `ZoomControls` is a zoom % menu with a minimap toggle (`ZoomControlsProps.minimap`). The minimap moves from the bottom right into it. Icon choices for stroke width (thin, medium, bold), stroke style, sloppiness, line edges, polygon and arrow type. Style changes become the defaults of every drawing tool that supports them. `Shift+0` resets the zoom.

- 28c8556: Frames and HTML z-banding (ADR 0014).

  - New `core.frame` element and frame tool (F, in the toolbar's "more tools" menu). Elements store their frame in the optional `frameId` field.
  - Frames clip their children (canvas, HTML views and exports). Moving a frame moves its children, and deleting, duplicating, copying or exporting a frame includes them. Local edits put elements into the frame that contains them (`frames.configure({ autoAssign })`).
  - `editor.frames`: `list`, `children`, `frameOf`, `assign`, `startEditingName`/`stopEditingName` (double-click a frame's name), and the `frame.editing` event. `frameId` changes need `core.move`.
  - HTML views now stack between canvas elements in render order. A canvas element that overlaps an HTML view below it is drawn on an extra scene canvas. `mountCanvas({ htmlBands })` caps the canvases (default 8; `1` restores the previous behavior), and `CanvasStats.sceneBands` reports them.

- 28c8556: The grid is a document-wide setting only; the per-user visibility override is gone. Hosts decide whether the grid setting syncs.

  - Removed `grid.setLocalVisibility()` and `grid.localVisibility()`; `grid.visible()` now follows the document grid.
  - `GridChangeEvent` no longer has `local`.
  - `FileView` no longer has `gridVisible`; exports omit it and imports ignore it.
  - Canvas settings no longer show "Show grid for me".
  - Color pickers and other popovers now open above dialogs.

- 28c8556: Excalidraw-style link editing, thinner icons and a wider eraser trail.

  - Links are edited in a popover above the selected element (`LinkEditor`) instead of a dialog. It has an input ("Type or paste your link here"; Enter or clicking away saves, Escape cancels). Once saved, it shows the clickable URL with edit and remove buttons. `LinkDialog` remains as a deprecated alias. Hide it with `hidden: ['linkEditor']`.
  - "Copy link to object" in the element menu (command `ui.copyElementLink`) copies a link that points at the shape. It sits with "Edit link…" in its own group, separate from Duplicate and Lock, as in Excalidraw. In core, `links.elementUrl(id)`, `links.elementOf(url)` and `links.setElementLinks(format)` (default `pageElementLinks`: the current page with `?element=<id>`) build and recognize these links. Opening one centers the view on the element instead of opening a new tab. Like Excalidraw, it does not change the selection.
  - Excalidraw-style selection:
    - The outline and handles sit 4 screen pixels outside the shapes (`selection.configure({ padding })`).
    - Lavender colour, small rounded corner knobs and a round rotation knob. With several shapes, each has a solid outline inside a dashed group box.
    - Side handles are no longer drawn. Instead, each side resizes from anywhere along its length (`SelectionHandle.span`).
    - Resizing keeps the offset to where you grabbed, so the shape doesn't jump by the padding.
    - `rotateHandleOffset` now defaults to 20 and is measured from the padded outline. `SelectionRenderModel` gained `padding`.
  - The canvas link badge is now a bare blue external-link icon that shows the URL in a dark tooltip on hover, with a pointer cursor. `linkBadges: 'unselected'` (the default UI's setting) leaves the selected element to the popover.
  - UI icons render at 16px with 1px strokes (was 18px and 2 units, about 1.5px). `Icon` takes `strokeWidth` in screen pixels, and registry icons receive the matching value on lucide's 24-unit grid. On 1x screens, icons shift by half a pixel so their straight lines land on pixel centers and stay sharp.
  - Tooltips list every shortcut of a tool or command ("Rectangle — R or 2"); the toolbar hint still shows the first. `IconButton`'s `shortcut` also takes a list, and `ToolButton` takes `shortcuts`.
  - The eraser trail is 10px wide (was 5px), matching Excalidraw's.

- 28c8556: Performance pass, plugins and decoupling (ADR 0016).

  - `definePlugin` and `editor.plugins` (`install`, `uninstall`, `list`, `has`; `createEditor({ plugins })`; `plugin.change` event) package element types, tools, commands, key bindings, capabilities, fonts, link schemes, commit and paste hooks, plus `canvas` and `ui` facets that views and the default UI install automatically. `<UiPlugins />` for custom layouts.
  - Much faster group, selection, duplicate, copy and layer operations; cached geometry, bounds and resolved styles; memoized whole-document queries; level-of-detail drawing (`mountCanvas({ detailThreshold })`).
  - `useCommand` re-checks after `COMMAND_EVENTS` only (exported); new `command.change` event.
  - `toError` is exported from core; `@drawback/fonts/assets` exports every font file URL as `fontFiles`.
  - The JSON value limit is 10,000,000 (documents with up to 100,000 records load again).
  - Values returned by `elements.query`, `elements.inRenderOrder` and `resolveStyle` are frozen.

- 28c8556: Fixes from the Fumble pilot feedback.

  - Remote cursors move with remote drags: the local cursor is sent in the pointer's own frame, and remote cursors glide over `presence.configureRemote({ cursorInterpolation })` (default 80 ms, matching remote previews; `0` jumps). New `cursorAt(data, now)` helper.
  - `snapping.configure({ grid: 'auto' })` now snaps to the grid only while it is shown (`grid.visible()`), not whenever the document has a grid.
  - `viewport.centerOn` rejects its promise instead of throwing when the element does not exist.
  - Default UI: a link dialog (`LinkDialog`, `LINK_COMMAND`, Mod+K, "Edit link…" in the context menu and the properties actions) sets and removes element links.
  - "Scroll back to content" centers the content at 100% zoom instead of fitting it into the view.

- 28c8556: Width-matched default fonts and a font picker.

  - `core.hand` is now Architects Daughter and `core.mono` is Inconsolata. Both match Inter's average width, so switching fonts keeps a text's size. Hosts that pass `files` to `registerDefaultFonts` must map the new files (`DEFAULT_FONT_FILES`).
  - `extraFonts()` / `registerExtraFonts()` add Caveat (now `fonts.caveat`), Lora and Shantell Sans.
  - `FontDescriptor` takes an optional `label` and `category`, and `fonts.used()` lists the document's fonts.
  - Text properties: text color comes first. Font family is a radio group of hand-drawn, normal and code plus a searchable `FontPicker` for every registered font, and font size uses S/M/L/XL buttons (`ChoiceOption.glyph`).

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
  - @drawback/canvas@2.0.0
  - @drawback/react@2.0.0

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
  - @drawback/canvas@1.0.0
  - @drawback/react@1.0.0
