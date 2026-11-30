# React bindings

`@drawback/react` (React 19) mounts the canvas, exposes editor state as hooks and renders React components as element views.

```tsx
import { EditorProvider, EditorView, useSelection } from '@drawback/react';

function Board({ editor }) {
  return (
    <EditorProvider editor={editor}>
      <EditorView
        options={{ renderers: [tokenRenderer], defaultBackground: '#fafafa' }}
        onMount={(view) => void editor.viewport.zoomToFit()}
      />
      <SelectionCount />
    </EditorProvider>
  );
}

function SelectionCount() {
  return <span>{useSelection().length} selected</span>;
}
```

- `EditorProvider` scopes everything to one editor; several providers on a page are independent.
- `<EditorView>` fills its parent and mounts `mountCanvas` once. `background`, `defaultBackground`, `grid` and `onContextMenu` update without remounting; other options apply at mount. Children render above the canvas. `ref` and `useCanvasView()` give the `CanvasView` (export, hit testing, renderer registry).

## Hooks

```ts
const zoom = useEditorValue((editor) => Math.round(editor.viewport.get().zoom * 100), {
  events: ['viewport.change'],
});
```

`useEditorValue(selector, { events?, equals? })` runs the selector after editor events (all events by default, through `events.onAny`) and re-renders only when the result changes (`shallowEqual` by default; `deepEqual` is exported). Selectors run on pointer moves too, so keep them cheap and pass `events` when you know them.

Ready-made hooks: `useSelection`, `useSelectedElements`, `useElement(id)`, `useActiveTool`, `useToolLocked`, `useTools`, `useHistoryState`, `useViewport`, `useStyleSummary(ids?)`, `useLayers`, `useActiveLayer`, `useMode`, `usePresentation`, `useGrid`, `useSnapping`, `useBackground`, `usePermission(capability, target?)`, `usePresence`, and

```ts
const undo = useCommand('core.undo'); // { enabled, label, shortcuts, run }
```

`useCommand` re-checks `canRun` after the events in `COMMAND_EVENTS` (document, selection, tool, mode, permission, history and similar changes, plus `command.change`), not on pointer moves. Pass a third argument with other events if a command depends on them.

## React element views

```tsx
const tokenRenderer = defineReactRenderer<TokenRecord>('fumble.token', {
  draw: drawTokenOnCanvas, // export, minimap and thumbnails still use canvas drawing
  view: ({ element, renderContext }) => <TokenCard token={element} />,
  interactive: 'when-selected',
  minZoom: 0.4,
});
```

Inside an `<EditorView>` the component renders as a portal of the provider tree, so the host's context providers (theme, stores, router) reach it. With plain `mountCanvas` each view gets its own React root. `reactHtmlView(Component, options)` returns just the HTML part for `defineRenderer`.
