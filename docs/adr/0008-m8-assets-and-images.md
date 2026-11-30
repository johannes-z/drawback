# ADR 0008: M8 assets, images, crop and masks

- Status: accepted
- Date: 2026-11-29
- Milestone: M8 ([architecture](../architecture.md))

## Context

The document format had `asset` records but nothing used them. Fumble stores images as base64 in its scene, diffs binary files on every change, repaints after decode with timing hacks, and sends GM-only images to every player. Images must be URL-based, survive collaboration and undo, never leak temporary browser URLs into stored data, and let hosts control storage, authentication and per-client delivery.

## Decisions

1. **Assets are document records.** Creating, uploading (`status: 'pending'` → `'ready'` with `src`) and replacing assets are ordinary change-set operations. Elements reference assets by id; many elements can share one asset. Deleting the last reference never deletes the record or remote files: `asset.unreferenced` and `assets.unreferenced()` tell the host, which decides about garbage collection.
2. **Durable sources only.** `src` accepts http(s), relative URLs and host schemes registered with `assets.configure({ schemes })`. `blob:`, `data:`, `file:` and script URLs are rejected in records and change sets. Object URLs exist only inside the canvas image cache.
3. **Pending flow.** A local file is validated (type sniffed from bytes, size limit, SVG opt-in), committed as a pending asset with its size, shown from a runtime object URL and handed to the host `uploader`. The upload result is committed with the new history mode `amend`, which folds it into the entry that created the asset, so undo removes it and redo restores the uploaded version without uploading again. `document.serialize()` throws `PendingAssetsError` while uploads are pending unless the host passes `pendingAssets: 'omit' | 'keep'`.
4. **Core owns state, the view owns pixels.** `editor.assets` keeps the load state (`idle`, `loading`, `ready`, `error`, `missing`, `pending`), the resolver/uploader contracts, cancellation and reference tracking without the DOM. The canvas package installs the loader: decoding (`fetch` + `createImageBitmap`, `<img>` for SVG and non-CORS sources), downscaled copies and a memory budget with least-recently-drawn eviction.
5. **Resolution is a host hook.** `resolver.resolve(asset)` returns a URL (with `crossOrigin` and `expiresAt`) or a blob, which covers signed, authenticated and offline sources. Expired URLs are re-resolved on the next load and once after a load error.
6. **Crop lives in source pixels** (`props.crop`), separate from the element box and the mask. Crop mode edits it with handles and panning; drags in one crop session merge into one history entry within the merge window. Replacing an asset updates `naturalWidth/Height` and clamps crops as derived ops.
7. **Masks are geometry.** `props.mask` selects a registered mask (`rect`, `ellipse`, `diamond`, custom `defineMask` shapes); its shape is the element geometry, so rendering, hit testing, bounds, selection and bindings follow it. Rounded rectangles use `cornerRadius`.
8. **Permissions.** Local asset operations require the editor capability `core.edit.assets` (blocked in view mode). `permissions.canAs(actor, capability, target)` evaluates another actor through the same resolver, so `assets.referencedBy({ visibleTo })` can compute per-client asset sets.
9. **Expected failures are states, not errors.** Failed loads and uploads set the asset state (`error`) and emit `asset.state` / `asset.upload`; they are not reported through `events.onError`.

## Consequences

Hosts own storage, authentication and per-client filtering; the library never uploads or deletes anything on its own. Images draw only after the canvas loader decodes them, so headless editors work with records and states only. Zooming out draws downscaled copies, but full-resolution bitmaps are only released under budget pressure, so memory does not drop just by zooming out.
