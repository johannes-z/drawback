# Custom tools

Tools receive normalized pointer and keyboard events from the router and use the same public APIs as built-in tools.

```ts
import { defineTool } from '@drawback/core';

export const stampTool = defineTool({
  id: 'example.stamp',
  label: 'Stamp',
  shortcuts: ['S'],
  cursor: 'copy',
  onPointerUp(event, context) {
    if (event.dragging) {
      return;
    }

    const id = context.editor.elements.create({
      type: 'example.counter-card',
      x: event.world.x - 50,
      y: event.world.y - 30,
      w: 100,
      h: 60,
    });
    context.editor.selection.set([id]);
    context.finish();
  },
});

const editor = createEditor({ tools: [stampTool] });
editor.tools.activate('example.stamp');
```

## Lifecycle

- `onActivate` / `onDeactivate` run on tool switches; activating another tool cancels the active interaction first.
- `onPointerDown` returns `'consume'` (default) or `'pass'`. A passed primary-button press pans the viewport.
- `onPointerMove` and `onPointerUp` receive `event.origin` (the pointerdown event) and `event.dragging` (drag threshold exceeded).
- `onHover` receives moves without a pressed pointer; `onDoubleClick` and `onKeyDown` work like the pointer hooks.
- `onCancel` runs on Escape, pointer cancellation or loss of capture.
- `context.finish()` returns to the selection tool unless tool lock is on. `context.setCursor()` overrides the tool cursor; `context.createId()` uses the editor id generator.
- `selection: true` enables selection handles and custom element interactions while the tool is active (used by `core.select`).

## Previews

Use interactions for live feedback that should not touch the document until the gesture ends:

```ts
const gesture = context.editor.interactions.begin({
  kind: 'create',
  toolId: context.toolId,
  pointerId: event.pointerId,
});
gesture.previewCreate({ id, type: 'core.rectangle', x, y, w, h });
gesture.commit({ label: 'Create rectangle' });
```

Previews are recomputed from the gesture start on each move, never enter change sets or history, and are published as `interaction.preview` events for future collaboration (M5). `gesture.commit()` writes one transaction with origin `local-user`; `commit({ apply })` lets a tool write custom operations instead of the previewed records.

## Availability and defaults

- `editor.tools.setAvailable(id, false)` deactivates a tool and makes activation fail with `UnavailableToolError`.
- `editor.tools.setDefaults(id, { style, props })` controls what shape tools create.
- `createShapeTool({ id, type, label, shortcuts })` creates a drag-to-create tool for any registered element type.
- Register a tool with an existing id and `{ replace: true }` to replace a built-in tool.
- `createLinearTool({ id, type, label, shortcuts, bind, closable })` creates a click-or-drag polyline tool for linear/connector types (used by `core.line` and `core.arrow`); `createFreedrawTool()` and `createEraserTool()` back `core.freedraw` (P / 7) and `core.eraser` (E / 0).
- Continuous tools read `event.samples` (coalesced pointer samples) and `event.pressure` / `event.pointerType` for pen input. The eraser marks elements through `editor.interactions` so renderers can fade them before the deletion commits. It shows a circle cursor (`ERASER_CURSOR`) and leaves a short-lived local `core.eraser-trail` overlay behind the sweep.
