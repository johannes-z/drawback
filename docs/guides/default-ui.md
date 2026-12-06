# Default UI

`@drawback/ui` is an Excalidraw-inspired editor built only on public APIs.

```tsx
import { DefaultEditor, createUiRegistry } from '@drawback/ui';
import '@drawback/ui/styles.css';

<div style={{ height: 600 }}>
  <DefaultEditor
    editor={editor}
    theme="system"
    canvas={{ renderers }}
    registry={registry}
    hidden={['laser', 'minimap']}
    slots={{ topRight: <ShareButton /> }}
    initialOpen={['layers']}
    onMount={() => void editor.viewport.zoomToFit({ maxZoom: 1 })}
  />
</div>;
```

The editor fills its container and owns no page layout: the toolbar, panels and controls float inside it, and menus and dialogs portal into it.

## Controls

| Area         | Content                                                                                        | Hide with                                                            |
| ------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Top left     | Main menu: open/save, save with images, export image, canvas settings, shortcuts, theme, reset | `mainMenu`, items with `menu:<id>`                                   |
| Top center   | Toolbar with tool lock and registered items                                                    | `toolbar`, `toolLock`, `tool:<id>`, `toolbar:<id>`                   |
| Top right    | Laser, layers toggle, `slots.topRight`                                                         | `laser`, `layers`                                                    |
| Left         | Properties panel (selection, or the active drawing tool's defaults)                            | `properties`                                                         |
| Right        | Layers and objects panel                                                                       | `layers`, add buttons with `layers:add`, delete with `layers:delete` |
| Bottom left  | Zoom menu with minimap toggle, undo/redo, grid toggle                                          | `zoom`, `minimap`, `undoRedo`, `grid`                                |
| Bottom right | Zen toggle, `slots.bottomRight`                                                                | `zen`                                                                |
| Canvas       | Context menu (right click)                                                                     | `contextMenu`                                                        |

To match the default buttons, wrap your own in `<Island className="db-bar">`.

The zoom percentage opens a menu (zoom in, zoom out, zoom to fit, zoom to selection, reset zoom). The map button next to it (or "Minimap" in the canvas context menu) shows the minimap above the bar (`initialOpen: ['minimap']` opens it on first render). A custom `components.ZoomControls` receives the minimap node as its `minimap` prop.

The properties panel uses icon choices for stroke width (thin, medium, bold), stroke style, sloppiness (architect, artist, cartoonist), line edges, polygon and arrow type (sharp, curved, elbow). Changed styles also become the defaults of every drawing tool that supports them, so the next shape uses them.

Stroke, background and text colors work like Excalidraw's. Each has five quick picks, then the current color as a button that opens the color picker (`ColorField`, `ColorPicker`):

- **Colors:** a 5×3 grid picked with the keys q–t, a–g and z–b. Strokes use the darkest shade, backgrounds a light one, and picking another color keeps the current shade.
- **Shades:** the active color's five shades, picked with Shift+1–5. Transparent, white and black have none.
- **Hex code:** an input, plus a pipette that copies a color from anywhere on screen through the browser's EyeDropper magnifier. It opens no picker dialog, and it is hidden where the browser lacks EyeDropper (Firefox, Safari).

While the picker is open, its keys take priority over canvas shortcuts, except when typing in a field. The palette (open-color) and its helpers are exported from `colors.ts` (`COLOR_GRID`, `COLOR_SHADES`, `STROKE_COLORS`, `FILL_COLORS`, …).

The context menu follows Excalidraw's layout. On an element: cut / copy / paste, wrap selection in frame (when no frame is selected), select all elements in frame and remove all elements from frame (when one frame is selected), copy to clipboard as PNG (Shift+Alt+C), SVG or text (when the selection has text or labels), copy / paste styles, unbind text (turns shape and arrow labels into text elements), group / ungroup, stacking order, flips, link / duplicate / lock or unlock (the label follows the selection), delete. On the empty canvas: paste, copy as PNG / SVG, select all, then toggles with check marks: grid (Ctrl+'), snap to objects (Alt+S), arrow binding, snap to midpoints, zen mode (Alt+Z), view mode (Alt+R), minimap, and canvas properties (Alt+/). `CanvasCommands` registers the UI commands behind them (`ui.copyAsPng`, `ui.copyAsSvg`, `ui.copyAsText`, `ui.minimap.toggle`, `ui.canvasProperties.toggle`); host items take a `checked(context)` callback to render as toggles too.

Links are edited in a popover above the single selected element (`LinkEditor`, hidden with `linkEditor`). When the element has a link it shows the URL (click to open), an edit button and a remove button; Mod+K, "Edit link…" in the context menu and the link button in the properties actions switch it to an input (command `ui.link.edit`). Enter or clicking away saves, Escape cancels, and an empty input removes the link. "Scroll back to content" appears when no content is visible and centers it at 100% zoom.

Main menu item ids are `open`, `save`, `exportImage`, `canvas`, `shortcuts`, `theme-light`, `theme-dark`, `theme-system` and `reset`.

View mode (Alt+R) hides the toolbar, properties and undo/redo and switches to the hand tool; leaving it brings back the previous tool. Zen mode (Alt+Z) leaves only the toolbar's icons, the zoom level and an exit button. The menu saves `.drawback` files with their images embedded and opens them, older `.json` files and `.excalidraw` files. `?` opens the shortcut reference.

## Replacing and extending

```tsx
<DefaultEditor
  editor={editor}
  components={{ PropertiesPanel: MyPanel, Minimap: () => null }}
/>;

const registry = createUiRegistry();
registry.toolbar.register({ id: 'fumble.fog', order: 650, render: () => <FogButton /> });
registry.propertyEditors.register('fumble.token', TokenProperties); // ({ editor, elements }) => ReactNode
// Above the style sections; registered for several types, it shows once for all of them.
registry.propertyEditors.register('core.rect', OwnerProperties, { placement: 'start' });
registry.contextMenu.register({
  id: 'fumble.token.damage',
  group: 'edit',
  order: 350,
  label: 'Damage…',
  when: (context) => context.element?.type === 'fumble.token',
  run: (context) => openDamageDialog(context.element),
});
// Right-clicking a layer row opens a menu of `target: 'layer'` items only, with `context.layer` set.
registry.contextMenu.register({
  id: 'fumble.layer.fog',
  target: 'layer',
  label: 'Cover with fog',
  run: (context) => coverWithFog(context.layer!.id),
});
registry.icons.register('token', TokenIcon); // icon ids come from element `describe`
```

Element definitions name themselves for the layers panel and menus:

```ts
defineElement({
  type: 'fumble.token',
  /* … */ describe: (token) => ({ label: token.props.name, icon: 'token' }),
});
```

Tool buttons use the catalog key `tool.<id>`, then the tool's own `label`. Built-in toolbar positions are 100–700; registered items sort by `order`.

## Using components alone

Every component works inside an `EditorProvider` and a `UiProvider`. `EditorRoot` supplies the `.db-editor` scope, theme and portal target. See [custom UI](./custom-ui.md).

## Layers panel

The tree shows layers (top first), groups and elements (topmost first). Click selects (Shift for ranges, Ctrl/Cmd to toggle), double-click or F2 renames, the eye and lock buttons toggle visibility and locking, the trash button deletes a layer with its nested layers and their elements, asking first when it is not empty, and dragging reorders elements, moves them onto another layer, or reorders and nests layers. Alt+↑/↓ reorders from the keyboard. `thumbnails` shows small previews.

Right-clicking a layer row opens the layer menu: cut, copy and paste (a layer with its nested layers and elements; paste puts copied elements into the layer and a copied layer above it), duplicate, lock or unlock, hide or show, and delete. While a layer row has focus its shortcuts work too: Mod+X/C/V, Mod+D, Mod+Shift+L (lock), Mod+Shift+H (hide) and Delete or Backspace. Registered `target: 'layer'` items with a `shortcut` get the same treatment.
