import type { AnyEditor } from '../editor.js';
import type { ToolPointerEvent } from '../input/types.js';
import { TEXT_TYPE } from '../model/text.js';
import { defineTool, SELECT_TOOL_ID, type ToolDefinition } from './tools.js';

export const TEXT_TOOL_ID = 'core.text';
const MIN_FIXED_WIDTH = 16;

function textHit(editor: AnyEditor, event: ToolPointerEvent) {
  const id = editor.elements.hitTest(event.world, { includeLocked: false })[0];
  const element = id === undefined ? undefined : editor.elements.get(id);
  return element?.type === TEXT_TYPE && editor.text.canEdit(element.id, 'text')
    ? element
    : undefined;
}

/** Click creates auto-size text, drag creates a fixed-width box, click on text edits it. */
export function createTextTool(): ToolDefinition {
  let stopListening: (() => void) | undefined;

  const watchSession = (editor: AnyEditor): void => {
    stopListening?.();
    stopListening = editor.events.on('text.editing', (event) => {
      if (event.state !== 'end') {
        return;
      }

      stopListening?.();
      stopListening = undefined;

      if (editor.tools.active() === TEXT_TOOL_ID && !editor.tools.locked()) {
        editor.tools.activate(SELECT_TOOL_ID);
      }
    });
  };

  return defineTool({
    id: TEXT_TOOL_ID,
    label: 'Text',
    shortcuts: ['T', '8'],
    cursor: 'text',
    onPointerDown(event, context) {
      if (event.button !== 0) {
        return 'pass';
      }

      if (context.editor.text.editing() !== undefined) {
        context.editor.text.stopEditing({ commit: true });
      }

      return 'consume';
    },
    onPointerUp(event, context) {
      const editor = context.editor;

      if (event.button !== 0 || editor.text.editing() !== undefined) {
        return;
      }

      const existing = event.dragging ? undefined : textHit(editor, event);

      if (existing !== undefined) {
        editor.selection.set([existing.id]);
        watchSession(editor);
        editor.text.startEditing(existing.id, { target: 'text', selection: 'end' });
        return;
      }

      const start = editor.snapping.snapPoint(event.origin.world, {
        modifiers: event.modifiers,
        purpose: 'create',
      }).point;
      editor.snapping.clearGuides();
      const width = Math.abs(event.world.x - start.x);
      const fixed = event.dragging && width >= MIN_FIXED_WIDTH;
      const defaults = editor.tools.getDefaults(context.toolId);
      const style = editor.styles.defaults({ type: TEXT_TYPE });
      const x = fixed ? Math.min(start.x, event.world.x) : start.x;
      const y = fixed
        ? Math.min(start.y, event.world.y)
        : start.y - (style.fontSize * style.lineHeight) / 2;

      editor.selection.set([]);
      watchSession(editor);
      editor.text.startCreating({
        x,
        y,
        toolId: context.toolId,
        ...(fixed ? { sizing: 'fixed', width } : { sizing: 'auto' }),
        ...(defaults.style === undefined ? {} : { style: defaults.style }),
        ...(defaults.opacity === undefined ? {} : { opacity: defaults.opacity }),
      });
    },
    onCancel(context) {
      if (context.editor.text.editing() !== undefined) {
        context.editor.text.stopEditing({ commit: true });
      }
    },
  });
}
