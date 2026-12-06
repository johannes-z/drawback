import { toError } from '../errors.js';
import type { AnyEditor } from '../editor.js';
import type { ElementId } from '../model/ids.js';
import { defineTool, type ToolDefinition } from './tools.js';

export const IMAGE_TOOL_ID = 'core.image';
const MIN_DRAG_SIZE = 8;

async function placeFiles(
  editor: AnyEditor,
  placement: { readonly x: number; readonly y: number; readonly w?: number },
): Promise<void> {
  const pick = editor.assets.settings().pickFiles;

  if (pick === undefined) {
    return;
  }

  const files = await pick({ multiple: true });
  const created: ElementId[] = [];

  for (const [index, file] of files.entries()) {
    try {
      created.push(
        await editor.images.insert({
          file,
          source: 'picker',
          x: placement.x + index * 24,
          y: placement.y + index * 24,
          ...(placement.w === undefined ? {} : { w: placement.w }),
        }),
      );
    } catch (error) {
      editor.events.reportError(toError(error), 'image tool');
    }
  }

  if (created.length > 0) {
    editor.selection.set(created);
  }
}

/** Click places picked images centered at the point; drag sets their width. */
export function createImageTool(): ToolDefinition {
  return defineTool({
    id: IMAGE_TOOL_ID,
    label: 'Image',
    shortcuts: ['9'],
    cursor: 'crosshair',
    onPointerDown(event) {
      return event.button === 0 ? 'consume' : 'pass';
    },
    onPointerUp(event, context) {
      const editor = context.editor;
      const layerId = editor.layers.active();

      if (
        event.button !== 0 ||
        layerId === undefined ||
        !editor.permissions.can('core.create', { layer: layerId }) ||
        !editor.permissions.can('core.edit.assets')
      ) {
        return;
      }

      const start = event.origin.world;
      const width = Math.abs(event.world.x - start.x);
      const dragged = event.dragging && width >= MIN_DRAG_SIZE;
      const placement = dragged
        ? {
            x: (start.x + event.world.x) / 2,
            y: (start.y + event.world.y) / 2,
            w: width,
          }
        : { x: start.x, y: start.y };
      context.finish();
      void placeFiles(editor, placement);
    },
  });
}
