import type { AnyEditor } from '../editor.js';
import type { Point } from '../geometry/types.js';
import type { ToolPointerEvent } from '../input/types.js';
import type { Gesture } from '../interactions/interactions.js';
import { FREEDRAW_TYPE, MAX_FREEDRAW_POINTS } from '../model/freedraw.js';
import { asElementId, type ElementId } from '../model/ids.js';
import { isJsonObject } from '../model/json.js';
import type { JsonObject } from '../model/types.js';
import { defineTool, type ToolContext, type ToolDefinition } from './tools.js';

export const FREEDRAW_TOOL_ID = 'core.freedraw';

const DEFAULT_PRESSURE = 0.5;

interface Sample extends Point {
  readonly pressure: number;
}

interface Stroke {
  readonly gesture: Gesture;
  readonly id: ElementId;
  readonly samples: Sample[];
  readonly simulatePressure: boolean;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampPressure(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : DEFAULT_PRESSURE;
}

/** Element input for a run of world-space samples; points are stored relative to the box. */
function strokeInput(
  editor: AnyEditor,
  context: ToolContext,
  stroke: Stroke,
  id: ElementId,
  samples: readonly Sample[],
  quantize: boolean,
) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const sample of samples) {
    minX = Math.min(minX, sample.x);
    minY = Math.min(minY, sample.y);
    maxX = Math.max(maxX, sample.x);
    maxY = Math.max(maxY, sample.y);
  }

  const points: number[] = [];

  for (const sample of samples) {
    const x = sample.x - minX;
    const y = sample.y - minY;
    points.push(quantize ? round(x) : x, quantize ? round(y) : y, round(sample.pressure));
  }

  const defaults = editor.tools.getDefaults(context.toolId);
  return {
    id,
    type: FREEDRAW_TYPE,
    x: minX,
    y: minY,
    w: maxX - minX,
    h: maxY - minY,
    props: {
      variability: 'constant',
      ...(isJsonObject(defaults.props) ? defaults.props : {}),
      points,
      simulatePressure: stroke.simulatePressure,
    } as JsonObject,
    ...(defaults.style === undefined ? {} : { style: defaults.style }),
    ...(defaults.opacity === undefined ? {} : { opacity: defaults.opacity }),
  };
}

function eventSamples(editor: AnyEditor, event: ToolPointerEvent, simulate: boolean): Sample[] {
  const pressure = (value: number) => (simulate ? DEFAULT_PRESSURE : clampPressure(value));

  // Like Excalidraw, simulated strokes take one sample per event: dense whole-pixel coalesced
  // samples read as slow movement to perfect-freehand and trace input staircases.
  if (!simulate && event.samples !== undefined && event.samples.length > 0) {
    return event.samples.map((sample) => ({
      ...editor.viewport.screenToWorld(sample.screen),
      pressure: pressure(sample.pressure),
    }));
  }

  return [{ ...event.world, pressure: pressure(event.pressure) }];
}

export function createFreedrawTool(): ToolDefinition {
  let stroke: Stroke | undefined;

  return defineTool({
    id: FREEDRAW_TOOL_ID,
    label: 'Free draw',
    shortcuts: ['P', '7'],
    cursor: 'crosshair',
    onPointerDown(event, context) {
      if (event.button !== 0) {
        return 'pass';
      }

      const editor = context.editor;
      const simulatePressure = event.pointerType !== 'pen';
      const defaults = editor.tools.getDefaults(context.toolId);
      const props = isJsonObject(defaults.props) ? defaults.props : {};

      // Like Excalidraw: strokes keep one width until a pen is first used, which turns pressure on.
      if (!simulatePressure && props.variability === undefined) {
        editor.tools.setDefaults(context.toolId, {
          ...defaults,
          props: { ...props, variability: 'variable' },
        });
      }

      stroke = {
        gesture: editor.interactions.begin({
          kind: 'draw',
          toolId: context.toolId,
          pointerId: event.pointerId,
          onCancel: () => {
            stroke = undefined;
          },
        }),
        id: asElementId(context.createId()),
        samples: [
          {
            ...event.world,
            pressure: simulatePressure ? DEFAULT_PRESSURE : clampPressure(event.pressure),
          },
        ],
        simulatePressure,
      };
      stroke.gesture.previewCreate(
        strokeInput(editor, context, stroke, stroke.id, stroke.samples, false),
      );
      return 'consume';
    },
    onPointerMove(event, context) {
      const current = stroke;

      if (current === undefined || !current.gesture.isActive()) {
        return;
      }

      const editor = context.editor;
      current.samples.push(...eventSamples(editor, event, current.simulatePressure));
      // Live previews keep the newest samples; overflow is split into elements on commit.
      const visible = current.samples.slice(-MAX_FREEDRAW_POINTS);
      current.gesture.previewCreate(
        strokeInput(editor, context, current, current.id, visible, false),
      );
    },
    onPointerUp(event, context) {
      const current = stroke;
      stroke = undefined;

      if (current === undefined || !current.gesture.isActive()) {
        return;
      }

      const editor = context.editor;

      if (event.dragging) {
        const last = current.samples.at(-1);
        current.samples.push(
          ...eventSamples(editor, event, current.simulatePressure).filter(
            (sample) => last === undefined || sample.x !== last.x || sample.y !== last.y,
          ),
        );
      }

      // Commit every sample: perfect-freehand derives simulated pressure and streamline from
      // sample spacing, so thinning the points would change the stroke from its preview.
      const { samples } = current;
      current.gesture.clearPreviews();

      for (let start = 0, part = 0; start < samples.length; part += 1) {
        // Consecutive chunks share their boundary sample so split strokes stay continuous.
        const end = Math.min(samples.length, start + MAX_FREEDRAW_POINTS);
        const id = part === 0 ? current.id : asElementId(context.createId());
        current.gesture.previewCreate(
          strokeInput(editor, context, current, id, samples.slice(start, end), true),
        );
        start = end >= samples.length ? end : end - 1;
      }

      current.gesture.commit({ label: 'Draw' });
    },
    onCancel() {
      stroke?.gesture.cancel();
      stroke = undefined;
    },
    onDeactivate() {
      stroke?.gesture.cancel();
      stroke = undefined;
    },
  });
}
