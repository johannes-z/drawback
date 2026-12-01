# Assets

Images and other binary content live outside the document. The document stores **asset records** with durable sources; elements reference them by id.

## Records

```ts
{ kind: 'asset', id, type: 'image', status: 'ready' | 'pending', src?, mime?, width?, height?, bytes?, hash?, data? }
```

- `src` must be durable: `https:`, `http:`, a relative URL or a host scheme registered with `editor.assets.configure({ schemes: ['fumble-asset'] })`. `blob:`, `data:`, `file:` and script URLs are rejected, including in incoming change sets.
- Pending assets have no `src` yet. Creating, uploading and replacing assets are normal change-set operations and need the `core.edit.assets` capability locally.

## Host hooks

```ts
editor.assets.configure({
  schemes: ['fumble-asset'],
  resolver: {
    // Signed or authenticated URLs; or return a Blob fetched with credentials or from an offline cache.
    async resolve(asset, { signal }) {
      const { url, expiresAt } = await api.signAsset(asset.src, { signal });
      return { url, crossOrigin: 'anonymous', expiresAt };
    },
  },
  uploader: {
    async upload(file, { assetId, mime, signal }) {
      const response = await fetch('/api/uploads', {
        method: 'POST',
        body: file,
        headers: { 'Content-Type': mime },
        signal,
      });
      return { src: (await response.json()).url };
    },
  },
  maxFileBytes: 20 * 1024 * 1024,
  allowSvg: false,
  beforeInsert: ({ source, file }) => source !== 'paste' || (file?.size ?? 0) < 5_000_000,
});
```

The resolver receives `purpose`: `display` when the canvas loads pixels, `export` for image exports and bundles. Return a lighter rendition (e.g. WebP) for `display` and the original for `export`.

Without a resolver, `src` is loaded directly. The engine never uploads by itself: without an uploader, files stay pending.

## Adding images

```ts
await editor.images.insert({ file, x, y }); // pending → upload → ready
await editor.images.insert({ url: 'https://…/a.png' });
await editor.images.insert({ assetId, x, y, w: 200 }); // reuse an existing asset
const assetId = editor.assets.register({ src: '/maps/cave.png', width: 2048, height: 1024 });
```

Paste and drop on the canvas, the image tool (`9`) and the file picker all go through `images.insert`. The canvas package installs a default `<input type="file">` picker (`assets.configure({ pickFiles })` replaces it).

## Pending flow and serialization

1. The file is validated (type sniffed from bytes, size, SVG opt-in) and its size is read.
2. One transaction creates the pending asset and the image element; one undo entry.
3. The image shows immediately from a runtime object URL; the canvas draws an upload badge.
4. The uploader returns `src`; the engine commits `status: 'ready'` and folds it into the creating history entry (history mode `amend`).

`document.serialize()` throws `PendingAssetsError` while uploads are pending. Use `await editor.assets.flush()` first, or `serialize({ pendingAssets: 'omit' })` (drops pending assets and the elements using them) or `'keep'` (keeps records without `src`, e.g. for live snapshots to peers). Other clients show a "pending" placeholder until the upload patch arrives.

## States and loading

`assets.state(id)` is `idle`, `loading`, `ready`, `error`, `missing` (no record) or `pending`; `assets.info(id)` adds `local`, `decoded` and `uploading`. `asset.state` and `asset.upload` events report changes; failed loads and uploads are states, not `onError` reports. `assets.retry(id)` retries an upload or a load. Loads start when an image is drawn (visible elements only), are shared between elements using the same asset, and are cancelled by `release`, `document.load` and `dispose`.

## References and cleanup

- `assets.references(id)` lists elements using an asset; element types declare their references with the `assets(element)` definition hook (built-in images do).
- Deleting the last reference emits `asset.unreferenced`; `assets.unreferenced()` lists them. Nothing is deleted automatically; garbage collection is the host's decision.
- `assets.referencedBy({ layerIds?, visibleTo?, includeHidden? })` returns the assets a client needs. `visibleTo` evaluates `core.view` for that actor through the permission resolver (`permissions.canAs`), so a server can avoid sending GM-only images to players. Filtering and access control remain server-side duties.

## Browser notes

- **CORS:** the canvas loader uses `fetch` + `createImageBitmap`; sources without CORS headers fall back to `<img>` and taint the canvas, which matters for export (M10). Return `crossOrigin` from the resolver when your CDN supports it.
- **Caching:** loads use normal HTTP caching; serve immutable URLs with long cache lifetimes.
- **Memory:** `mountCanvas(editor, el, { images: { memoryBudget } })` (default 256 MB of decoded RGBA) evicts least-recently drawn images; evicted images reload when drawn again. Zoomed-out images draw downscaled copies.
- **SVG:** decoded as images, so scripts never run; local SVG files are accepted only with `allowSvg`.
- **Offline:** return cached blobs from the resolver.
