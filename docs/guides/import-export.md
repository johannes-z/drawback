# Import and export

Formats are specified in [file-format.md](../spec/file-format.md).

## JSON files

```ts
const file = editor.io.exportDocument({ preferences: true, view: true, meta: { app: 'fumble' } });
const json = editor.io.stringify(file, { space: 2 });

const checked = editor.io.parse(json); // validates and migrates, no side effects
const report = editor.io.importDocument(json); // replace (atomic load, clears history)
editor.io.importDocument(json, { mode: 'merge' }); // add as new layers, one undo entry
editor.io.importDocument(json, { applyView: true, applyPreferences: true });
```

- `pendingAssets: 'error' | 'omit' | 'keep'` controls assets still uploading (default `'error'`, as for `document.serialize`).
- A failed import throws and leaves the document unchanged.
- `report.unknownTypes` lists element types without a definition; those elements are kept.
- Register migrations for older file versions with `editor.io.registerDocumentMigration(fromVersion, migrate)`.

## Bundles

A bundle embeds asset bytes next to a normal file, for offline sharing.

```ts
const { bundle, unembedded } = await editor.io.exportBundle({ maxBytes: 100 * 1024 * 1024 });
download(editor.io.stringify(bundle));

const report = await editor.io.importBundle(text); // or { mode: 'merge' }
await editor.io.importBundle(convertExcalidraw(JSON.parse(excalidrawText)));
report.pendingAssets; // re-uploaded through the configured uploader
```

Assets that cannot be fetched or are not usable images (CORS, 404, over the limit) are listed in `unembedded` and stay URL-only. Outside browsers, pass `fetchAsset(asset) → Promise<Blob>`.

## PNG and SVG

```ts
import { exportImage } from '@drawback/canvas';

const png = await view.exportImage({ format: 'png', scale: 2 }); // uses the view's renderers
const svg = await exportImage(editor, { format: 'svg', renderers: [tokenRenderer] });
png.blob; // image/png
svg.svg; // markup
png.warnings; // [{ elementId, reason, message? }]
```

| Option            | Default     | Meaning                                                                    |
| ----------------- | ----------- | -------------------------------------------------------------------------- |
| `format`          | `'png'`     | `'png'` returns `blob`, `'svg'` returns `svg`                              |
| `ids`, `layerIds` | everything  | Restrict the exported elements                                             |
| `bounds`          | `'content'` | `'content'`, `'selection'` (also limits to the selection) or a world `Box` |
| `padding`         | `16`        | World units around content or selection bounds                             |
| `scale`           | `1`         | Pixels per world unit, 0.01–8                                              |
| `background`      | white       | CSS color or `'transparent'`                                               |
| `grid`            | `false`     | Draw the document grid                                                     |
| `embedAssets`     | `false`     | SVG: images as data URLs instead of their URLs                             |
| `signal`          | —           | Abort while assets load                                                    |

Only elements the actor may view and export (`core.view`, `core.export` on the element and its layer) are drawn. Hidden elements and layers, selection chrome, overlays, presence and guides never are. PNG output is limited to 16,384 px per side and 268M pixels.

### Custom renderers in SVG

```ts
defineRenderer('vtt.token', {
  draw(context, element, renderContext) {
    /* canvas drawing */
  },
  exportSvg(element, renderContext) {
    return `<circle cx="${element.w / 2}" cy="${element.h / 2}" r="${element.w / 2}" fill="#e8590c"/>`;
  },
});
```

`exportSvg` returns markup in element-local coordinates; the engine adds the element transform and opacity. Without it, the element is rasterized from `draw` and embedded as a PNG `<image>` with an `svg-raster-fallback` warning. The same happens when a built-in draw uses something SVG cannot express (gradients, patterns, pixel reads), for example a custom fill pattern.

### Warnings and limitations

| Reason                | When                                                                 |
| --------------------- | -------------------------------------------------------------------- |
| `svg-raster-fallback` | The element was rasterized into the SVG                              |
| `html-view`           | The element has an HTML view; its canvas `draw` was exported instead |
| `tainted-image`       | PNG: the image has no CORS access and was left out                   |
| `missing-asset`       | The asset could not be loaded or resolved                            |
| `unknown-type`        | No renderer for the element type; the fallback box was drawn         |

- SVG references fonts by family name and does not embed them; viewers without the fonts substitute.
- Raster fallbacks draw without images.
- Hand-drawn style is not rendered (v1.x).
