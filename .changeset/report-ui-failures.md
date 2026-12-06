---
'@drawback/canvas': patch
'@drawback/ui': patch
---

Failures that were silently ignored are now reported through `events.onError`: the export dialog's preview and download (an export without image data now fails instead of saving nothing or an empty SVG), layer thumbnails, and the color picker's eyedropper (cancelling with Escape is still ignored). Snap guides with malformed points are skipped instead of being drawn to the origin.
