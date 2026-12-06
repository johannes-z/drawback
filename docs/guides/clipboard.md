# Clipboard

`editor.clipboard` copies, cuts and pastes elements inside one editor, between editors and through the system clipboard. The payload format is described in [clipboard-format.md](../spec/clipboard-format.md).

```ts
const payload = editor.clipboard.copy(); // selection; also kept as clipboard.current()
const { deleted, kept } = editor.clipboard.cut([a, b]); // kept: elements that may not be deleted
editor.clipboard.paste(); // pastes clipboard.current()
editor.clipboard.paste(payload, { at: { x: 400, y: 300 }, layerId, select: false });
other.clipboard.paste(payload); // another editor: new ids, assets reused by src

const json = JSON.stringify(editor.clipboard.serialize(ids)); // no clipboard side effects
const checked = editor.clipboard.deserialize(untrustedText); // throws ValidationError
await editor.clipboard.pasteText('Hello'); // text element; image URLs become images
await editor.clipboard.pasteText(excalidrawJson); // `excalidraw/clipboard` data: shapes, labels, images

editor.clipboard.copyLayer(layerId); // the layer, its nested layers and their elements
editor.clipboard.cutLayer(layerId); // copies, then deletes them
const { layerIds } = editor.clipboard.paste(undefined, { layerId: other }); // new layers above `other`
await editor.clipboard.copyLayerToSystem(layerId); // also cutLayerToSystem
```

Every paste is one transaction and one undo entry. It needs `core.create` on the target layer (plus `core.group` for groups and `core.edit.assets` for new assets); a denied paste throws and changes nothing.

## Keyboard and system clipboard

`mountCanvas` handles native `copy`, `cut` and `paste` while focus is in the canvas and not in an editable field or the text editor. Mod+C/X/V therefore work without permission prompts. Pasted image files and URLs keep the [images](./images.md) behavior; other text becomes a text element. Dropping a copied payload onto a canvas pastes it at the drop point.

Toolbar actions should run the commands, which use `navigator.clipboard` when the browser allows it:

```ts
await editor.commands.execute('core.copy');
await editor.commands.execute('core.paste');
editor.events.on('clipboard.fallback', ({ operation, reason }) => showHint(reason));
```

When access is denied or unavailable, the commands fall back to a buffer shared by all editors on the page and emit `clipboard.fallback`; they never throw for that reason.

Turn the adapter off with `mountCanvas(editor, host, { clipboard: false })` and drive `editor.clipboard` yourself. A non-browser host can install its own bridge:

```ts
editor.clipboard.setSystemBridge({
  write: async (payload) => native.write(JSON.stringify(payload)),
  read: async () => ({ text: await native.readText() }),
});
```

## Hooks

```ts
// Strip GM-only elements from everything a player pastes.
editor.clipboard.onBeforePaste((payload, { sameDocument, source }) => ({
  ...payload,
  elements: payload.elements.filter((element) => element.data?.['vtt.gmOnly'] !== true),
}));

// Return false to veto.
const stop = editor.clipboard.onBeforePaste(() => (readOnlyTable ? false : undefined));
```

Element definitions can sanitize copies and adjust pastes:

```ts
defineElement({
  type: 'vtt.token',
  // …
  clipboard: {
    copy: (element) => (element.data?.['vtt.secret'] ? undefined : element), // undefined: not copied
    paste: (record, { sameDocument }) => ({
      ...record,
      data: { ...record.data, 'vtt.owner': null },
    }),
  },
});
```

## Events

- `clipboard.copy { payload, cut }`
- `clipboard.paste { elementIds, source: 'internal' | 'system' | 'api' }`
- `clipboard.fallback { operation, reason }`

## Browser notes

- Firefox targets clipboard events at the body when no text is selected; the canvas listens on the document while focus is inside it.
- Writing both `text/plain` and `text/html` lets other apps show a readable list while canvas editors in any tab read the full payload.
- Pending assets (local files still uploading) can be pasted into another editor, but only the original editor holds the file, so they stay placeholders there.
