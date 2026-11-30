---
'@drawback/core': minor
'@drawback/canvas': minor
---

Link badge and laser polish from the Fumble pilot.

- Link badges draw right after the selection band, so remote cursors and laser trails (`above`/`top` bands) cover them instead of sitting behind them.
- Link badges follow a peer's remote drag preview, so they no longer stay behind until the drop.
- The laser trail is smoothed and filled as one anti-aliased, tapered shape. It no longer draws separately stroked segments with visible joints.
- The trail is also smoothed over a few screen pixels of its length. The mouse reports whole-pixel positions, so shallow strokes used to look like a staircase.
- Eraser: a circle cursor (`ERASER_CURSOR`) and a grey trail that fades out behind the sweep. The trail is a local `core.eraser-trail` overlay (`ERASER_TRAIL_OVERLAY_KIND`) drawn by the new `eraserTrailOverlayRenderer`, and it is not synced to peers.
