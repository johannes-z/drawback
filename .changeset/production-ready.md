---
'@drawback/core': patch
'@drawback/canvas': patch
'@drawback/react': minor
'@drawback/ui': patch
'@drawback/fonts': patch
---

Publishing and React cleanups.

- The packages now ship `src/` too, so `@drawback/ui/styles.css` and the `source` export condition resolve from the published packages. Internal dependencies are `^` ranges, and the manifests link to the repository.
- `@drawback/react` and `@drawback/ui` need React 19.2 or later (`useEffectEvent`).
- Effects follow "You might not need an effect": no state copied from props (color hex field, opacity slider, font picker), no ref writes during render, and popovers no longer re-subscribe their document listeners on every render.
- Hover colors on active controls are mixed from `--nx-color-primary`, so themed hosts get matching shades.
- Remote cursor names are semibold.
