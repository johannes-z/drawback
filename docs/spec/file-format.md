# File and bundle formats

## Document file

`interactive-canvas-file`, version 1. Produced by `editor.io.exportDocument()`.

```ts
interface DocumentFile {
  format: 'interactive-canvas-file';
  formatVersion: 1;
  document: DocumentSnapshot; // see document-format.md
  preferences?: { styleDefaults?: Partial<ElementStyle>; snapping?: JsonObject };
  view?: { viewport: { x: number; y: number; zoom: number } };
  meta?: JsonObject; // e.g. { app, exportedAt }; hosts use namespaced keys
}
```

| Block         | Holds                                                                    | Applied on import                  |
| ------------- | ------------------------------------------------------------------------ | ---------------------------------- |
| `document`    | Layers, groups, elements, asset records (URLs only), the settings record | always                             |
| `preferences` | The exporting user's style defaults and snapping settings                | only with `applyPreferences: true` |
| `view`        | Viewport                                                                 | only with `applyView: true`        |
| `meta`        | Free-form JSON                                                           | never                              |

Never written: selection, interactions, previews, presence, overlays, runtime state, local history.

`preferences`, `view` and `meta` together are limited to 1 MB; `document` follows the document limits (100,000 records). Unknown top-level fields are rejected.

### Import

- `parse(input)` validates and migrates without touching the editor.
- `importDocument(input, { mode: 'replace' })` (default) needs `core.manage-layers` and performs one atomic `document.load`; history is cleared unless `keepHistory: true`.
- `importDocument(input, { mode: 'merge' })` inserts the file's records into the current document in one transaction with clipboard remapping (new ids, layers added on top, assets reused). The file's grid is applied only with `mergeSettings: true`.
- Failures throw `ValidationError` or `PermissionDeniedError` and leave the document unchanged.
- The `ImportReport` lists counts, unknown element types (kept as unknown elements), skipped records and pending assets.

### Migrations

`io.registerDocumentMigration(fromVersion, migrate)` registers a step from `fromVersion` to `fromVersion + 1` for versions below the current one. Files are migrated step by step before validation. Files with a newer version are rejected. Element type migrations still run per record.

## Bundle

`interactive-canvas-bundle`, version 1. Produced by `editor.io.exportBundle()`.

```ts
interface DocumentBundle {
  format: 'interactive-canvas-bundle';
  formatVersion: 1;
  file: DocumentFile;
  assets: Record<string, { mime: string; bytes: number; data: string /* base64 */; hash?: string }>;
}
```

- Keys of `assets` are asset ids in `file.document`.
- Export fetches each referenced asset through `fetchAsset`, the local file of a pending asset, or the resolver and `fetch`. The total is limited by `maxBytes` (default 200 MB). Assets that cannot be fetched are listed in `unembedded` and stay URL-only.
- Import decodes each entry, checks it with `assets.prepareFile` (sniffed type, size limits, SVG only with `allowSvg`), turns the asset record into a pending one and attaches the bytes, so the host uploader replaces them with a durable URL. Without an uploader the assets stay pending and `serialize()` reports them.
