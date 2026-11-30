# Presence, overlays and the laser pointer

## Overlays

Overlays are transient drawings that are never part of the document, history, exports or hit testing.

```ts
const ping = editor.overlays.add({
  kind: 'app.ping',
  space: 'world', // or 'screen'
  band: 'above', // 'below-selection' | 'selection' | 'above' | 'top'
  data: { x: 120, y: 80, color: '#e8590c' },
  owner: 'app.pings',
  expiresAt: editor.overlays.now() + 2_000,
});
ping.update({ data: { x: 140, y: 80, color: '#e8590c' } });
editor.overlays.clear({ owner: 'app.pings' });
```

Render custom kinds in the browser view:

```ts
import { defineOverlayRenderer, mountCanvas } from '@drawback/canvas';

const pingRenderer = defineOverlayRenderer('app.ping', {
  draw(context, overlay, { viewport, now }) {
    context.beginPath();
    context.arc(Number(overlay.data.x), Number(overlay.data.y), 12 / viewport.zoom, 0, Math.PI * 2);
    context.stroke();
  },
  animated: () => false,
});

mountCanvas(editor, host, { overlayRenderers: [pingRenderer] });
```

World overlays receive the viewport transform; screen overlays are drawn in CSS pixels. Bands render in order `below-selection`, selection chrome, `above`, `top`. Renderers that return `animated: true` keep the overlay canvas repainting; the scene canvas is never redrawn for overlays.

Built-in kinds: `core.laser`, `core.eraser-trail` (the local grey trail behind an eraser sweep), `core.cursor`, `core.remote-selection`, `core.remote-viewport`, `core.preview-outline`, `core.highlight` (all exported as renderers and replaceable).

## Presence

```ts
editor.presence.setLocal({ name: 'Alice', color: '#e8590c', data: { 'app.role': 'gm' } });
editor.presence.configure({
  track: { cursor: true, selection: true, viewport: true, laser: true },
  throttle: 50,
});
editor.presence.update('peer-1', { name: 'Bob', cursor: { x: 10, y: 20 }, selection: [id] });
editor.presence.configureRemote({ showViewports: true, timeout: 30_000 });
editor.presence.remove('peer-1');
```

Remote presence becomes overlays owned by `presence:<peerId>`. Cursors are in world coordinates and follow pan/zoom; selections only outline elements the local actor may view. Limits: name 64 chars, color 32 chars, selection 10,000 ids, laser 512 points, data 16 KB.

## Laser pointer

- Tool `core.laser` (shortcut K), available in edit and view modes; requires `core.transient.laser`.
- `editor.laser.configure({ color, width, opacity, trailDuration, fadeDuration, maxPoints })`.
- `editor.laser.draw(points)` draws a trail programmatically; `begin/extend/end` give full control.
- Local strokes are overlays owned by `local` and published through presence (`laser`), so remote peers render the same fading trail. Remote strokes are re-timed to the receiver's clock.
- Never creates elements, history entries, selection or export content.

Remote cursors glide to each new position over `presence.configureRemote({ cursorInterpolation })` milliseconds (default 80, the same as remote preview interpolation), so a peer's cursor and the elements it drags move together; `0` makes cursors jump. The local cursor is sent in the same frame as the pointer move that caused it.
