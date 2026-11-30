# @drawback/fonts

Self-hosted default fonts for the canvas engine:

- `core.sans`: Inter (variable weight, normal and italic)
- `core.hand`: Architects Daughter
- `core.mono`: Inconsolata (variable weight)

The three have nearly the same average character width, so switching a text between them keeps its size. `registerExtraFonts(editor)` adds Caveat, Lora and Shantell Sans for font pickers.

```ts
import { registerDefaultFonts } from '@drawback/fonts';

registerDefaultFonts(editor);
// or serve the files yourself:
registerDefaultFonts(editor, { baseUrl: 'https://cdn.example.com/fonts/' });
```

The package is optional. The engine never depends on it, and documents store only font ids. See `NOTICE.md` for the font licenses.
