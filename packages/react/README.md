# @drawback/react

React bindings for [drawback](https://github.com/johannes-z/drawback): an `<EditorProvider>`, an `<EditorView>` that mounts the canvas, hooks that subscribe to editor state, and React HTML views for custom elements.

```sh
npm install @drawback/core @drawback/canvas @drawback/react react react-dom
```

```tsx
import { createEditor } from '@drawback/core';
import { EditorProvider, EditorView, useSelection } from '@drawback/react';

const editor = createEditor();

function SelectionCount() {
  return <p>{useSelection().length} selected</p>;
}

export function Board() {
  return (
    <EditorProvider editor={editor}>
      <EditorView />
      <SelectionCount />
    </EditorProvider>
  );
}
```

Requires React 19.2 or later. See the [React guide](https://github.com/johannes-z/drawback/blob/main/docs/guides/react.md).

MIT licensed.
