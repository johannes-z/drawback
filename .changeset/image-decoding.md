---
'@drawback/core': patch
'@drawback/canvas': patch
---

Images are decoded and shrunk in the background, so adding or opening large images no longer freezes the canvas. Visible images over the memory budget are not loaded again, and an uploaded file is not downloaded again.
