# Images, crop and masks

`core.image` draws an asset inside the element box.

```ts
props: {
  assetId: string;
  naturalWidth: number;  // asset size snapshot, kept in sync with the asset
  naturalHeight: number;
  crop?: { x, y, width, height }; // source pixels
  mask?: 'rect' | 'ellipse' | 'diamond' | 'app.custom';
}
```

- Images are created aspect-locked (`aspectLocked: true`); resize, rotate, flip and opacity work like other elements. Flip mirrors the picture.
- Style keys: `cornerRadius` (rounded rectangle mask) and an optional border (`strokeColor`, `strokeWidth`, `strokeStyle`; no border by default).

## Crop

- Double-click an image (or press `Enter`) to enter crop mode. Edge and corner handles move the crop frame in source space; dragging inside pans the picture under the frame; the uncropped image shows dimmed. `Escape` leaves crop mode. Drags in one crop session merge into one undo entry within the history merge window.
- API: `images.startCrop(id)`, `images.stopCrop()`, `images.cropping()`, `images.setCrop(id, crop)`, `images.resetCrop(ids)` (restores the full image around the visible part). Commands: `core.image.crop`, `core.image.resetCrop`.
- Crop changes are leaf patches (`props.crop`) and stream as previews to peers.

## Replacing the source

- `images.replace(elementId, fileOrUrl)` points one element at a new asset; other elements sharing the old asset are unchanged. The element keeps its id and box; the crop is reset.
- `assets.replace(assetId, fileOrUrl)` changes the asset itself for every element using it; natural sizes update and crops are clamped in the same transaction.

## Masks

```ts
const hexagon = defineMask('example.hexagon', {
  shape: (w, h) => ({ kind: 'polygon', points: [/* … */] }),
});
const editor = createEditor({ masks: [hexagon] });
editor.images.setMask(ids, 'example.hexagon');
```

The mask shape is the element geometry: rendering clips to it and hit testing, bounds, selection outlines and bindings use it. Masks never change the source image or the crop. Unknown mask ids fall back to `rect` and are reported once.

## States on the canvas

The canvas draws `Loading…`, `Uploading…` (pending without pixels), `Image failed to load` and `Missing image` placeholders, and an upload badge while a local image is pending.

## Custom renderers

Custom element types reference assets with the `assets(element)` definition hook and draw them through the render context:

```ts
defineRenderer('example.token', {
  draw(ctx, token, rc) {
    const image = rc.assets.image(token.props.assetId, {
      width: token.w * rc.zoom,
      height: token.h * rc.zoom,
    });

    if (image.source !== undefined) {
      ctx.drawImage(
        image.source,
        0,
        0,
        image.width * image.scale,
        image.height * image.scale,
        0,
        0,
        token.w,
        token.h,
      );
    }
  },
});
```

`image.state` follows `editor.assets.state`; `source` is a decoded image (possibly a downscaled copy, see `scale`) and is available while a pending upload or a reload runs.
