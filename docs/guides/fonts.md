# Fonts

Documents store font ids in `style.fontFamily`; the editor maps ids to CSS families through `editor.fonts`.

## Built-in ids

| Id          | Without `@drawback/fonts` | With `registerDefaultFonts`         |
| ----------- | ------------------------- | ----------------------------------- |
| `core.sans` | system UI stack           | Inter (variable, normal and italic) |
| `core.hand` | `cursive` stack           | Architects Daughter                 |
| `core.mono` | system monospace stack    | Inconsolata (variable)              |

The three default fonts average about 0.5 em per character, so switching a text between them keeps its width (within about 2 %).

`registerExtraFonts(editor, options)` adds `fonts.caveat` (Caveat), `fonts.lora` (Lora) and `fonts.shantell-sans` (Shantell Sans). They are not needed for documents that use only the defaults; the default UI's font picker lists every registered font.

```ts
import { registerDefaultFonts } from '@drawback/fonts';
registerDefaultFonts(editor); // files next to the package
registerDefaultFonts(editor, { baseUrl: '/static/fonts/' }); // serve the files yourself
registerDefaultFonts(editor, { files: { 'inter-latin-wght-normal.woff2': interUrl } }); // bundler asset URLs
registerExtraFonts(editor, { files }); // optional picker fonts (EXTRA_FONT_FILES)
```

With a bundler, `import { fontFiles } from '@drawback/fonts/assets'` gives the URL of every file (Bun, Vite and webpack 5 turn the font imports into assets): `registerDefaultFonts(editor, { files: fontFiles })`. Bundlers that do not rewrite `new URL(…, import.meta.url)` (for example Bun's HTML bundler) need `baseUrl` or `files`; the playground imports the `.woff2` files and passes their URLs. `DEFAULT_FONT_FILES` and `EXTRA_FONT_FILES` list the file names.

## Registering fonts

```ts
editor.fonts.register({
  id: 'example.serif',
  family: 'Example Serif',
  sources: [{ url: 'https://cdn.example.com/serif.woff2', weight: '400 700', style: 'normal' }],
  fallback: ['Georgia', 'serif'],
  metrics: { ascent: 0.9, descent: 0.25, avgAdvance: 0.5 },
});
```

- `label` is the name font pickers show (default: `family`); `category` (`sans`, `serif`, `mono`, `hand`, `display`) picks the picker icon.
- `fonts.used()` lists the font ids the document's text and labels use.
- Ids are namespaced; families are plain names. Source URLs must be `https:`, `http:` or relative; `data:` URLs need `{ allowDataUrls: true }`.
- `metrics` (em units) feed the headless approximate measurer; browsers measure the real font.
- `register(…, { replace: true })` replaces a descriptor; built-in ids can always be replaced.

## Loading and fallback

- `mountCanvas` installs a `FontFace` loader. Fonts load on first use; `mountCanvas(editor, el, { fonts: { preload: ['core.sans'] } })` loads them up front. Faces are shared per document across editors.
- `fonts.status(id)` is `unloaded`, `loading`, `loaded` or `failed`; `font.status` events report changes. `fonts.load(ids)` and `fonts.ready()` (all fonts used by the document) return promises.
- A failed font keeps rendering with its fallback stack; the error goes to `events.onError`. An unknown id renders with `core.sans` and is reported once.
- When a font loads, layouts are recomputed and the canvas repaints, but the document is never changed. Auto-size boxes measured with a fallback can be refit with `editor.text.refit(ids?)` (one transaction, no history entry). The textarea waits up to `text.configure({ fontWaitTimeout })` (default 1.5 s) for the edited font.

## Headless measurement

Servers and tests have no canvas. `createApproximateMeasurer(metricsOf?)` is the default: deterministic per-script em advances (Latin ~0.55 em, CJK 1 em, emoji 1.2 em). Inject a better one (for example a server-side font shaper) with `editor.text.setMeasurer(measurer)`. Remote change sets are never re-measured, so this only matters for text the headless editor creates or edits itself.
