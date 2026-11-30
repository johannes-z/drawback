import { defineTool, type ToolDefinition } from './tools.js';

export const LASER_TOOL_ID = 'core.laser';

export function createLaserTool(): ToolDefinition {
  let strokeId: string | undefined;

  return defineTool({
    id: LASER_TOOL_ID,
    label: 'Laser pointer',
    shortcuts: ['K'],
    cursor: 'crosshair',
    onPointerDown(event, context) {
      if (event.button !== 0 || !context.editor.permissions.can('core.transient.laser')) {
        return 'pass';
      }

      strokeId = context.editor.laser.begin(event.world);
      return 'consume';
    },
    onPointerMove(event, context) {
      if (strokeId === undefined) {
        return;
      }

      const viewport = context.editor.viewport;
      const points =
        event.samples === undefined || event.samples.length === 0
          ? [event.world]
          : event.samples.map((sample) => viewport.screenToWorld(sample.screen));
      context.editor.laser.extend(strokeId, points);
    },
    onPointerUp(_event, context) {
      if (strokeId !== undefined) {
        context.editor.laser.end(strokeId);
        strokeId = undefined;
      }
    },
    onCancel(context) {
      if (strokeId !== undefined) {
        context.editor.laser.end(strokeId);
        strokeId = undefined;
      }
    },
  });
}
