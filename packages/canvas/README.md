# @drawback/canvas

The browser view for [drawback](https://github.com/johannes-z/drawback): renders an editor from `@drawback/core` into Canvas 2D (with HTML views for custom elements) and turns pointer, keyboard, wheel, clipboard and drop input into editor actions.

```sh
npm install @drawback/core @drawback/canvas
```

```ts
import { createEditor } from '@drawback/core';
import { detectPlatform, mountCanvas } from '@drawback/canvas';

const editor = createEditor({ platform: detectPlatform() });
const view = mountCanvas(editor, document.querySelector('#board')!);
// later: view.dispose();
```

Also exported: custom renderers (`defineRenderer`), overlay renderers, image export (`view.exportImage`), the minimap (`mountMinimap`) and grid drawing. See the [custom renderer guide](https://github.com/johannes-z/drawback/blob/main/docs/guides/custom-renderer.md).

MIT licensed.
