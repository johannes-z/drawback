# Custom UI

Hosts can skip `<DefaultEditor>` and build their own layout from hooks and selected stock components. `apps/custom-ui` (`bun run dev:custom-ui`, port 3003) is a working example.

```tsx
<EditorProvider editor={editor}>
  <UiProvider
    registry={registry}
    theme="light"
    portalContainer={root}
  >
    <HostToolbar /> {/* useTools, useActiveTool, useCommand */}
    <EditorRoot
      ref={setRoot}
      className="board"
    >
      <Board /> {/* <EditorView options={{ onContextMenu }} /> */}
      <ContextMenu />
    </EditorRoot>
    <aside
      className="db-editor"
      data-theme="light"
    >
      <PropertiesPanel />
      <LayersPanel />
      <Minimap />
    </aside>
  </UiProvider>
</EditorProvider>
```

- `UiProvider` supplies strings, the registry, hidden controls, theme and panel state. Stock components need it; your own components only need `EditorProvider`.
- `EditorRoot` renders the `.db-editor` scope with the theme and gives menus and dialogs a portal target (pass its element as `portalContainer`).
- Stock components placed outside the canvas need an ancestor with the `.db-editor` class for their styles.
- `useContextMenuForCanvas()` returns the `onContextMenu` callback that selects the element under the pointer and opens `ContextMenu`.

## Feature checklist

| Feature                 | Building block                                                         |
| ----------------------- | ---------------------------------------------------------------------- |
| Tool buttons            | `useTools`, `useActiveTool`, `editor.tools.activate`, or `ToolButton`  |
| Tool lock               | `useToolLocked`, `useCommand('core.tool.toggleLock')`                  |
| Undo/redo               | `useHistoryState`, `useCommand('core.undo' / 'core.redo')`             |
| Zoom                    | `useViewport`, `core.zoomIn/zoomOut/resetZoom/zoomToFit`               |
| Element properties      | `PropertiesPanel`, or `useStyleSummary` + `editor.styles.apply`        |
| Custom property editors | `registry.propertyEditors`                                             |
| Canvas properties       | `CanvasPropertiesPanel`, or `useGrid`, `useSnapping`, `useBackground`  |
| Layers and objects      | `LayersPanel`, or `buildLayerRows(editorTreeSource(editor), …)`        |
| Context menus           | `ContextMenu` + `registry.contextMenu`, or `onContextMenu` on the view |
| Minimap                 | `Minimap` or `mountMinimap`                                            |
| Grid and laser          | `GridControls`, `LaserButton`                                          |
| Scroll back to content  | `ScrollToContent`                                                      |
| Shortcut reference      | `ShortcutsDialog`, or `editor.input.keymap.list()` + `commands.label`  |
| Import and export       | `MainMenu`, `ExportDialog`, or `editor.io.*` and `view.exportImage`    |
| Zen and view modes      | `usePresentation`, `useMode`, `core.zen.toggle`                        |
