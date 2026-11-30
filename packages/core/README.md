# @drawback/core

The headless engine of [drawback](https://github.com/johannes-z/drawback): the document model, editor, tools, selection, history, layers, groups, frames, permissions, change sets and sync contracts. No DOM, so it also runs on servers (for example to validate and apply collaborators' changes).

```sh
npm install @drawback/core
```

```ts
import { createEditor } from '@drawback/core';

const editor = createEditor();
const id = editor.elements.create({ type: 'core.rectangle', x: 0, y: 0, w: 120, h: 80 });

editor.document.onChange((changeSet) => send(changeSet)); // forward to your server
remoteEditor.sync.applyChanges(changeSet, { trust: 'authoritative' });
```

Subpaths: `@drawback/core/geometry` (pure geometry) and `@drawback/core/grid` (grid math). Render it in the browser with `@drawback/canvas`. See the [guides](https://github.com/johannes-z/drawback/tree/main/docs/guides) and the [document format](https://github.com/johannes-z/drawback/blob/main/docs/spec/document-format.md).

MIT licensed.
