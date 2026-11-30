# Clipboard format

`interactive-canvas-clipboard`, version 1. Produced by `editor.clipboard.serialize()`, `copy()` and `cut()`; accepted by `paste()` and `deserialize()`.

```ts
interface ClipboardPayload {
  format: 'interactive-canvas-clipboard';
  formatVersion: 1;
  source: { documentId: string; instanceId: string };
  elements: ElementRecord[]; // render order
  groups: GroupRecord[]; // groups whose members are all copied
  assets: AssetRecord[]; // records referenced by copied elements, never bytes
  layers: { id: string; name: string }[]; // layer hints
  bounds: Box; // union of the copied elements' geometric bounds
}
```

## Copy

- Copies the given ids or the selection, expanded to the outermost group of each element.
- Leaves out elements the actor cannot view (`core.view`) or select (`core.select`), and elements whose definition's `clipboard.copy(element)` returns `undefined`.
- Connector bindings to elements outside the payload are cleared; the ends keep their current positions.
- Includes a group only when all its members are copied.
- Includes asset records found through each definition's `assets` hook.

## Validation

`deserialize` and `paste` validate untrusted data:

- `format` and `formatVersion` must match; unknown versions are rejected.
- At most 10,000 elements and 5 MB of JSON.
- Every record is normalized with the same rules as document records (schemas, type migrations, prototype-safe JSON).

## Paste

1. `onBeforePaste` handlers run in order; one returning `false` vetoes, one returning a payload replaces it.
2. Element and group ids are regenerated. `groupId`, `frameId`, group `parentId`, binding `elementId` and `refs` are remapped. A `groupId` pointing at a group not in the payload is dropped; so is a `frameId` whose frame is not in the payload (the element then joins the frame it lands in). Copying a frame copies its children.
3. Assets: the same id with the same `src` is reused, then an existing asset with the same `src`, otherwise a new record (the source id when free).
4. Layers: in the same document each element keeps its layer while it exists; elsewhere elements go to the active layer. `layerId` forces one layer.
5. Position: `at` centers the content on a world point. Without it, repeated pastes into the source editor cascade by +10, +10; pastes from elsewhere center on the pointer when it is over the canvas, otherwise on the viewport center.
6. Definition `clipboard.paste(record, context)` hooks run on each new record.
7. Everything is created in one transaction (label `Paste`), selected unless `select: false`.

## System clipboard representations

| Format       | Content                                                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------------- |
| `text/plain` | The payload JSON                                                                                                      |
| `text/html`  | `<meta data-interactive-canvas-clipboard="BASE64(JSON)">` followed by a list of the copied elements' names (or types) |

Readers try the HTML attribute first, then plain text that parses as a payload.
