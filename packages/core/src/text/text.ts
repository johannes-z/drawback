import { NotFoundError, PermissionDeniedError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { ElementUpdate, TransactionOptions } from '../editor.js';
import { boxContainsPoint, expandBox } from '../geometry/boxes.js';
import { applyMatrix, elementMatrix, invertMatrix } from '../geometry/matrix.js';
import { shapeSubpaths } from '../geometry/shapes.js';
import type { Box, Point } from '../geometry/types.js';
import type { Gesture } from '../interactions/interactions.js';
import { asElementId, type ElementId } from '../model/ids.js';
import { labelText, normalizeText } from '../model/label.js';
import { orderKeyBetween } from '../model/order.js';
import { resolveStyle, type ElementStyle, type FontId } from '../model/style.js';
import { readTextProps, TEXT_TYPE } from '../model/text.js';
import type { ElementRecord, JsonObject, JsonValue } from '../model/types.js';
import { layoutText } from './layout.js';
import {
  cachedMeasurer,
  createApproximateMeasurer,
  type FontSpec,
  type TextMeasurer,
} from './measure.js';
import { clamp, pointAlong, readLabel, textStyleChanged } from './label-geometry.js';
import type {
  ElementTextLayout,
  TextApi,
  TextCreateInput,
  TextDependencies,
  TextEditingCreateOptions,
  TextEditingEndReason,
  TextEditingEvent,
  TextEditingSession,
  TextEditingStartOptions,
  TextSettings,
  TextTarget,
  TextUpdateState,
} from './types.js';

export * from './types.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  elements: true;
  interactions: 'begin';
  layers: 'active';
  permissions: 'can';
  transact: true;
}>;

const MIN_TEXT_SIZE = 1;
const EPSILON = 0.01;
const LABEL_GAP_PADDING = 4;
const EMPTY_TEXT = /^\s*$/u;

export class TextController {
  readonly api: TextApi;
  #base: TextMeasurer = createApproximateMeasurer(
    (family) => this.#dependencies.fonts.get(family)?.metrics,
  );
  #current = cachedMeasurer(this.#base);
  #layouts = new WeakMap<ElementRecord, ElementTextLayout | null>();
  #layoutVersion = -1;
  #textSettings: TextSettings = Object.freeze({
    doubleClickCreatesText: true,
    fontWaitTimeout: 1500,
  });
  #session:
    | {
        state: TextEditingSession;
        gesture: Gesture;
        create?: TextEditingCreateOptions;
        ending: boolean;
      }
    | undefined;

  readonly #host: EditingHost<HostEditor>;
  readonly #dependencies: TextDependencies;

  constructor(host: EditingHost<HostEditor>, dependencies: TextDependencies) {
    this.#host = host;
    this.#dependencies = dependencies;
    this.api = {
      configure: (settings) => this.#configure(settings),
      settings: () => this.#textSettings,
      create: (input, options) => this.#create(input, options),
      canEdit: (id, target) => this.#canEdit(id, target),
      startEditing: (id, options) => this.#startEditing(id, options),
      startCreating: (options) => this.#startCreating(options),
      editing: () => this.#session?.state,
      update: (value, state) => this.#update(value, state),
      stopEditing: (options) => this.#stopEditing(options?.commit ?? true),
      layout: (id) => {
        const element = this.#host.editor.elements.get(id);
        return element === undefined ? undefined : this.layoutOf(element);
      },
      layoutOf: (record) => this.layoutOf(record),
      labelHit: (id, world) => this.#labelHit(id, world),
      canUnbindLabel: (id) => this.#unbindableLayout(id) !== undefined,
      unbindLabels: (ids, options) => this.#unbindLabels(ids, options),
      refit: (ids, options) => this.#refit(ids, options),
      setMeasurer: (measurer) => this.#setMeasurer(measurer),
      measurer: () => this.#current,
    };
  }

  #configure(settings: Partial<TextSettings>): TextSettings {
    const next = { ...this.#textSettings, ...settings };

    if (typeof next.doubleClickCreatesText !== 'boolean') {
      throw new ValidationError('doubleClickCreatesText must be a boolean.');
    }

    if (!Number.isFinite(next.fontWaitTimeout) || next.fontWaitTimeout < 0) {
      throw new ValidationError('fontWaitTimeout must be a non-negative number.');
    }

    this.#textSettings = Object.freeze(next);
    return this.#textSettings;
  }

  dispose(): void {
    if (this.#session !== undefined) {
      this.#session.gesture.cancel();
      this.#session = undefined;
    }
  }

  /** Called when fonts change; clears caches so layouts use the new metrics. */
  invalidate(): void {
    this.#current.clear();
    this.#layouts = new WeakMap();
    this.#layoutVersion = this.#dependencies.fonts.version();
  }

  #setMeasurer(measurer: TextMeasurer | undefined): () => void {
    const previous = this.#base;
    this.#base =
      measurer ??
      createApproximateMeasurer((family) => this.#dependencies.fonts.get(family)?.metrics);
    this.#current = cachedMeasurer(this.#base);
    this.invalidate();
    this.#dependencies.onLayoutChange();
    const installed = this.#base;
    return () => {
      if (this.#base === installed) {
        this.#setMeasurer(previous);
      }
    };
  }

  #styleOf(element: ElementRecord): ElementStyle {
    return resolveStyle(element, this.#dependencies.styleChain(element.type));
  }

  #fontOf(style: ElementStyle): FontSpec {
    return {
      family: style.fontFamily,
      size: style.fontSize,
      weight: style.fontWeight,
      style: style.fontStyle,
    };
  }

  #ensureVersion(): void {
    const version = this.#dependencies.fonts.version();

    if (version !== this.#layoutVersion) {
      this.invalidate();
    }
  }

  layoutOf(element: ElementRecord): ElementTextLayout | undefined {
    this.#ensureVersion();
    const cached = this.#layouts.get(element);

    if (cached !== undefined) {
      return cached ?? undefined;
    }

    let result: ElementTextLayout | undefined;

    try {
      result = this.#computeLayout(element);
    } catch (error) {
      this.#host.report(error, `text layout:${element.type}`);
    }

    this.#layouts.set(element, result ?? null);
    return result;
  }

  #computeLayout(element: ElementRecord): ElementTextLayout | undefined {
    if (element.type === TEXT_TYPE) {
      const { text, sizing } = readTextProps(element);
      const style = this.#styleOf(element);
      const font = this.#fontOf(style);
      const layout = layoutText(
        text,
        {
          font,
          lineHeight: style.lineHeight,
          align: style.textAlign,
          alignWidth: element.w,
          ...(sizing === 'fixed' ? { maxWidth: Math.max(MIN_TEXT_SIZE, element.w) } : {}),
        },
        this.#current,
      );
      const frame = { minX: 0, minY: 0, maxX: element.w, maxY: element.h };
      const top = this.#verticalOffset(style, frame, layout.height);
      return Object.freeze({
        target: 'text',
        text,
        layout,
        font,
        css: this.#dependencies.fonts.css(font),
        color: style.textColor,
        align: style.textAlign,
        frame,
        box: { minX: 0, minY: top, maxX: element.w, maxY: top + layout.height },
        placement: 'box',
      });
    }

    const hooks = this.#dependencies.definitionOf(element.type)?.label;
    const label = readLabel(element);
    const text = labelText(label);

    if (hooks === undefined || text === undefined) {
      return undefined;
    }

    const style = this.#styleOf(element);
    const font = this.#fontOf(style);
    const textBox = hooks.textBox(element);

    if (textBox === 'path') {
      const layout = layoutText(
        text,
        { font, lineHeight: style.lineHeight, align: style.textAlign },
        this.#current,
      );
      const shape = this.#dependencies.definitionOf(element.type)?.geometry?.shape(element);
      const points = shape === undefined ? [] : (shapeSubpaths(shape)[0]?.points ?? []);
      const position = typeof label?.position === 'number' ? label.position : 0.5;
      const offset = typeof label?.offset === 'number' ? label.offset : 0;
      const along = pointAlong(points, position) ?? {
        point: { x: element.w / 2, y: element.h / 2 },
        normal: { x: 0, y: -1 },
      };
      const center = {
        x: along.point.x + along.normal.x * offset,
        y: along.point.y + along.normal.y * offset,
      };
      const box = {
        minX: center.x - layout.width / 2,
        minY: center.y - layout.height / 2,
        maxX: center.x + layout.width / 2,
        maxY: center.y + layout.height / 2,
      };
      return Object.freeze({
        target: 'label',
        text,
        layout,
        font,
        css: this.#dependencies.fonts.css(font),
        color: style.textColor,
        align: style.textAlign,
        frame: box,
        box,
        placement: 'path',
      });
    }

    const width = Math.max(MIN_TEXT_SIZE, textBox.maxX - textBox.minX);
    const layout = layoutText(
      text,
      {
        font,
        lineHeight: style.lineHeight,
        align: style.textAlign,
        maxWidth: width,
      },
      this.#current,
    );
    const top = this.#verticalOffset(style, textBox, layout.height);
    return Object.freeze({
      target: 'label',
      text,
      layout,
      font,
      css: this.#dependencies.fonts.css(font),
      color: style.textColor,
      align: style.textAlign,
      frame: textBox,
      box: {
        minX: textBox.minX,
        minY: top,
        maxX: textBox.maxX,
        maxY: top + layout.height,
      },
      placement: 'box',
    });
  }

  #verticalOffset(style: ElementStyle, frame: Box, height: number): number {
    const space = frame.maxY - frame.minY - height;

    switch (style.verticalAlign) {
      case 'middle':
        return frame.minY + space / 2;
      case 'bottom':
        return frame.minY + space;
      default:
        return frame.minY;
    }
  }

  /** Local box of a connector label, padded for the stroke gap; feeds bounds and hit tests. */
  labelBox(element: ElementRecord): Box | undefined {
    const hooks = this.#dependencies.definitionOf(element.type)?.label;

    if (hooks === undefined || labelText(element.label) === undefined) {
      return undefined;
    }

    if (hooks.textBox(element) !== 'path') {
      return undefined;
    }

    const layout = this.layoutOf(element);
    return layout?.placement === 'path' ? expandBox(layout.box, LABEL_GAP_PADDING) : undefined;
  }

  #labelHit(id: ElementId, world: Point): boolean {
    const element = this.#host.editor.elements.get(id);
    const layout = element === undefined ? undefined : this.layoutOf(element);

    if (element === undefined || layout === undefined) {
      return false;
    }

    const local = applyMatrix(invertMatrix(elementMatrix(element)), world);
    return boxContainsPoint(expandBox(layout.box, LABEL_GAP_PADDING), local);
  }

  /** Fields that keep a text record consistent (box fitting, corner scaling, labels). */
  normalize(
    before: ElementRecord | undefined,
    after: ElementRecord,
    force = false,
  ): ElementUpdate | undefined {
    if (after.type === TEXT_TYPE) {
      return this.#normalizeText(before, after, force);
    }

    const hooks = this.#dependencies.definitionOf(after.type)?.label;

    if (hooks?.fitHeight === undefined) {
      return undefined;
    }

    const text = labelText(after.label);

    if (text === undefined || text === '') {
      return undefined;
    }

    const changed =
      force ||
      before === undefined ||
      labelText(before.label) !== text ||
      before.w !== after.w ||
      textStyleChanged(before, after);

    if (!changed) {
      return undefined;
    }

    const layout = this.layoutOf(after);

    if (layout === undefined || layout.placement !== 'box') {
      return undefined;
    }

    const needed = hooks.fitHeight(after, layout.layout.height);
    return Number.isFinite(needed) && needed > after.h + EPSILON ? { h: needed } : undefined;
  }

  #normalizeText(
    before: ElementRecord | undefined,
    after: ElementRecord,
    force: boolean,
  ): ElementUpdate | undefined {
    let record = after;
    const patch: Record<string, JsonValue> = {};
    let { sizing } = readTextProps(after);

    if (before !== undefined && before.type === TEXT_TYPE && !force) {
      const previous = readTextProps(before);
      const sameContent =
        previous.text === readTextProps(after).text && !textStyleChanged(before, after);
      const widthChanged = Math.abs(before.w - after.w) > EPSILON;
      const heightChanged = Math.abs(before.h - after.h) > EPSILON;

      if (sameContent && widthChanged && heightChanged && before.w > 0) {
        const style = this.#styleOf(before);
        const ratio = after.w / before.w;
        const fontSize = clamp(style.fontSize * ratio, 1, 1000);
        patch.style = { ...(after.style ?? {}), fontSize };
        record = { ...record, style: patch.style as JsonObject };
      } else if (sameContent && widthChanged && !heightChanged && sizing === 'auto') {
        sizing = 'fixed';
        patch.props = { ...(after.props as JsonObject), sizing };
        record = { ...record, props: patch.props };
      }
    }

    const style = this.#styleOf(record);
    const font = this.#fontOf(style);
    const { text } = readTextProps(record);
    const layout = layoutText(
      text,
      {
        font,
        lineHeight: style.lineHeight,
        ...(sizing === 'fixed' ? { maxWidth: Math.max(MIN_TEXT_SIZE, record.w) } : {}),
      },
      this.#current,
    );
    const width = sizing === 'fixed' ? record.w : Math.max(MIN_TEXT_SIZE, layout.width);
    const height = Math.max(MIN_TEXT_SIZE, layout.height);

    if (Math.abs(width - record.w) > EPSILON) {
      patch.w = width;

      const anchored =
        before !== undefined && Math.abs(before.x - after.x) <= EPSILON && after.rotation === 0;

      if (anchored && style.textAlign === 'center') {
        patch.x = after.x + (after.w - width) / 2;
      } else if (anchored && style.textAlign === 'right') {
        patch.x = after.x + after.w - width;
      }
    }

    if (Math.abs(height - record.h) > EPSILON) {
      patch.h = height;
    }

    return Object.keys(patch).length === 0 ? undefined : (patch as ElementUpdate);
  }

  /** Top-level fields of `after` that equal what local normalization would derive. */
  derivedFields(before: ElementRecord, after: ElementRecord): string[] {
    const fields = ['x', 'w', 'h'] as const;
    const changed = fields.filter((field) => before[field] !== after[field]);

    if (changed.length === 0) {
      return [];
    }

    const reverted: ElementRecord = {
      ...after,
      x: before.x,
      w: before.w,
      h: before.h,
    };
    const patch = this.normalize(before, reverted) as Record<string, unknown> | undefined;

    if (patch === undefined) {
      return [];
    }

    return changed.filter((field) => {
      const value = patch[field];
      return typeof value === 'number' && Math.abs(value - after[field]) <= EPSILON;
    });
  }

  /** Runs normalization for elements changed by a local commit (derived ops). */
  deriveCommit(
    ids: Iterable<ElementId>,
    staged: (id: ElementId) => ElementRecord | undefined,
    update: (id: ElementId, patch: ElementUpdate) => void,
  ): ElementId[] {
    const changed: ElementId[] = [];

    for (const id of ids) {
      const after = staged(id);

      if (after === undefined) {
        continue;
      }

      const patch = this.normalize(this.#host.editor.elements.get(id), after);

      if (patch !== undefined) {
        update(id, patch);
        changed.push(id);
      }
    }

    return changed;
  }

  #create(input: TextCreateInput, options: TransactionOptions = {}): ElementId {
    const editor = this.#host.editor;
    const sizing = input.sizing ?? (input.width === undefined ? 'auto' : 'fixed');
    const width = Math.max(MIN_TEXT_SIZE, input.width ?? MIN_TEXT_SIZE);

    if (!Number.isFinite(input.x) || !Number.isFinite(input.y) || !Number.isFinite(width)) {
      throw new ValidationError('Text position and width must be finite numbers.');
    }

    return editor.transact(
      (transaction) =>
        transaction.elements.create({
          type: TEXT_TYPE,
          ...(input.id === undefined ? {} : { id: input.id }),
          ...(input.layerId === undefined ? {} : { layerId: input.layerId }),
          x: input.x,
          y: input.y,
          w: width,
          h: MIN_TEXT_SIZE,
          props: { text: normalizeText(input.text), sizing },
          ...(input.style === undefined ? {} : { style: input.style }),
        } as never),
      { label: 'Create text', ...options },
    ) as ElementId;
  }

  #canEdit(id: ElementId, target?: TextTarget): boolean {
    const editor = this.#host.editor;
    const element = editor.elements.get(id);

    if (element === undefined || editor.elements.isLocked(id)) {
      return false;
    }

    const resolved = target ?? (element.type === TEXT_TYPE ? 'text' : 'label');

    if (resolved === 'text' && element.type !== TEXT_TYPE) {
      return false;
    }

    if (
      resolved === 'label' &&
      this.#dependencies.definitionOf(element.type)?.label === undefined
    ) {
      return false;
    }

    return editor.permissions.can('core.edit.content', id);
  }

  #emitEditing(state: TextEditingEvent['state'], reason?: TextEditingEndReason): void {
    const session = this.#session;

    if (session === undefined) {
      return;
    }

    if (state === 'end') {
      this.#session = undefined;
    }

    this.#host.emit('text.editing', {
      state,
      elementId: session.state.elementId,
      target: session.state.target,
      ...(reason === undefined ? {} : { reason }),
    });
  }

  #selectionFor(
    value: string,
    selection: TextEditingStartOptions['selection'],
  ): { start: number; end: number } {
    if (selection === 'all') {
      return { start: 0, end: value.length };
    }

    if (selection === undefined || selection === 'end') {
      return { start: value.length, end: value.length };
    }

    const start = clamp(Math.floor(selection.start), 0, value.length);
    return {
      start,
      end: clamp(Math.floor(selection.end), start, value.length),
    };
  }

  #startEditing(id: ElementId, options: TextEditingStartOptions = {}): TextEditingSession {
    const editor = this.#host.editor;
    const element = editor.elements.get(id);

    if (element === undefined) {
      throw new NotFoundError(`Element "${id}" does not exist.`);
    }

    const target = options.target ?? (element.type === TEXT_TYPE ? 'text' : 'label');

    if (!this.#canEdit(id, target)) {
      throw new PermissionDeniedError('core.edit.content', `element "${id}"`);
    }

    if (this.#session !== undefined) {
      this.#stopEditing(true);
    }

    const value =
      target === 'text' ? readTextProps(element).text : (labelText(element.label) ?? '');
    const selection = this.#selectionFor(value, options.selection);
    void this.#dependencies.fonts.load(this.#styleOf(element).fontFamily);
    return this.#open(
      {
        id: '',
        elementId: id,
        target,
        value,
        initialValue: value,
        selectionStart: selection.start,
        selectionEnd: selection.end,
        composing: false,
        isNew: false,
      },
      undefined,
    );
  }

  #startCreating(options: TextEditingCreateOptions): TextEditingSession {
    const editor = this.#host.editor;
    const layerId = options.layerId ?? editor.layers.active();

    if (layerId === undefined || !editor.permissions.can('core.create', { layer: layerId })) {
      throw new PermissionDeniedError('core.create', `layer "${String(layerId)}"`);
    }

    if (this.#session !== undefined) {
      this.#stopEditing(true);
    }

    const create = { ...options, layerId };
    const elementId = asElementId(this.#host.nextId());
    const family = create.style?.fontFamily;
    void this.#dependencies.fonts.load(
      typeof family === 'string' ? (family as FontId) : this.#styleChainFont(),
    );
    return this.#open(
      {
        id: '',
        elementId,
        target: 'text',
        value: '',
        initialValue: '',
        selectionStart: 0,
        selectionEnd: 0,
        composing: false,
        isNew: true,
      },
      create,
    );
  }

  #styleChainFont(): FontId {
    return resolveStyle({}, this.#dependencies.styleChain(TEXT_TYPE)).fontFamily;
  }

  #open(
    initial: TextEditingSession,
    create: TextEditingCreateOptions | undefined,
  ): TextEditingSession {
    const editor = this.#host.editor;
    const gesture = editor.interactions.begin({
      kind: 'text',
      elementIds: [initial.elementId],
      ...(create?.toolId === undefined ? {} : { toolId: create.toolId }),
      onCancel: () => {
        const session = this.#session;

        if (session !== undefined && session.gesture === gesture && !session.ending) {
          this.#emitEditing('end', 'cancel');
          this.#session = undefined;
        }
      },
      onSupersede: () => {
        if (this.#session?.gesture === gesture) {
          this.#stopEditing(true);
        }
      },
    });
    const state: TextEditingSession = Object.freeze({
      ...initial,
      id: gesture.id,
    });
    this.#session = {
      state,
      gesture,
      ...(create === undefined ? {} : { create }),
      ending: false,
    };
    this.#applyPreview();
    this.#emitEditing('start');
    return state;
  }

  #applyPreview(): void {
    const session = this.#session;

    if (session === undefined || !session.gesture.isActive()) {
      return;
    }

    const { state, gesture, create } = session;

    if (create !== undefined) {
      const sizing = create.sizing ?? (create.width === undefined ? 'auto' : 'fixed');
      gesture.previewCreate({
        id: state.elementId,
        type: TEXT_TYPE,
        ...(create.layerId === undefined ? {} : { layerId: create.layerId }),
        x: create.x,
        y: create.y,
        w: Math.max(MIN_TEXT_SIZE, create.width ?? MIN_TEXT_SIZE),
        h: MIN_TEXT_SIZE,
        props: { text: state.value, sizing },
        ...(create.style === undefined ? {} : { style: create.style }),
      } as never);
      return;
    }

    const element = this.#host.editor.elements.get(state.elementId);

    if (element === undefined) {
      return;
    }

    gesture.preview(state.elementId, this.#contentPatch(element, state.value));
  }

  #contentPatch(element: ElementRecord, value: string): ElementUpdate {
    if (this.#session?.state.target === 'text' || element.type === TEXT_TYPE) {
      return {
        props: { ...(element.props as JsonObject), text: value },
      } as ElementUpdate;
    }

    return {
      label: { ...(readLabel(element) ?? {}), text: value },
    } as ElementUpdate;
  }

  #update(value: string, state: TextUpdateState = {}): void {
    const session = this.#session;

    if (session === undefined) {
      throw new ValidationError('No text editing session is active.');
    }

    const normalized = normalizeText(value);
    const selectionStart = clamp(
      state.selectionStart ?? session.state.selectionStart,
      0,
      normalized.length,
    );
    const selectionEnd = clamp(
      state.selectionEnd ?? session.state.selectionEnd,
      selectionStart,
      normalized.length,
    );
    const composing = state.composing ?? false;
    const changed = normalized !== session.state.value;
    session.state = Object.freeze({
      ...session.state,
      value: normalized,
      selectionStart,
      selectionEnd,
      composing,
    });

    if (changed && !composing) {
      this.#applyPreview();
    }

    this.#emitEditing('change');
  }

  #stopEditing(commit: boolean): void {
    const session = this.#session;

    if (session === undefined || session.ending) {
      return;
    }

    session.ending = true;
    const { state, gesture } = session;

    if (!gesture.isActive()) {
      this.#session = undefined;
      return;
    }

    if (!commit) {
      gesture.cancel();
      this.#emitEditing('end', 'cancel');
      this.#session = undefined;
      return;
    }

    const value = state.value;
    const empty = EMPTY_TEXT.test(value);
    const label = state.target === 'label' ? 'Edit label' : 'Edit text';

    try {
      if (state.isNew) {
        if (empty) {
          gesture.cancel();
        } else {
          this.#applyPreview();
          gesture.commit({ label: 'Create text' });
        }
      } else if (value === state.initialValue) {
        gesture.cancel();
      } else {
        const element = this.#host.editor.elements.get(state.elementId);

        if (element === undefined) {
          gesture.cancel();
        } else if (empty && state.target === 'text') {
          gesture.commit({
            label: 'Delete text',
            apply: (transaction) => transaction.elements.delete(state.elementId),
          });
        } else if (empty) {
          gesture.commit({
            label,
            apply: (transaction) =>
              transaction.elements.update(state.elementId, {
                label: undefined,
              } as ElementUpdate),
          });
        } else {
          this.#applyPreview();
          gesture.commit({ label });
        }
      }

      this.#emitEditing('end', 'commit');
    } catch (error) {
      if (gesture.isActive()) {
        gesture.cancel();
      }

      this.#emitEditing('end', error instanceof PermissionDeniedError ? 'denied' : 'cancel');
      this.#session = undefined;
      throw error;
    }

    this.#session = undefined;
  }

  /** Ends the session without committing when its element disappears. */
  handleRemoval(): void {
    const session = this.#session;

    if (session === undefined || session.state.isNew || session.ending) {
      return;
    }

    if (this.#host.editor.elements.get(session.state.elementId) === undefined) {
      session.ending = true;
      session.gesture.cancel();
      this.#emitEditing('end', 'deleted');
      this.#session = undefined;
    }
  }

  #unbindableLayout(id: ElementId): ElementTextLayout | undefined {
    const element = this.#host.editor.elements.get(id);
    const layout = element === undefined ? undefined : this.layoutOf(element);
    return layout?.target === 'label' && !EMPTY_TEXT.test(layout.text) && this.#canEdit(id, 'label')
      ? layout
      : undefined;
  }

  #unbindLabels(ids: readonly ElementId[], options: TransactionOptions = {}): readonly ElementId[] {
    const editor = this.#host.editor;
    const targets = ids.flatMap((id) => {
      const element = editor.elements.get(id);
      const layout = this.#unbindableLayout(id);
      return element === undefined || layout === undefined ? [] : [{ element, layout }];
    });

    if (targets.length === 0) {
      return [];
    }

    return editor.transact(
      (transaction) =>
        targets.map(({ element, layout }) => {
          const style = this.#styleOf(element);
          // Like Excalidraw: auto-sized text of the unwrapped label, anchored by its alignment
          // inside the visible text block, so a label that did not wrap stays in place.
          const unwrapped = layoutText(
            layout.text,
            { font: layout.font, lineHeight: style.lineHeight, align: style.textAlign },
            this.#current,
          );
          let left = Number.POSITIVE_INFINITY;
          let right = Number.NEGATIVE_INFINITY;

          for (const line of layout.layout.lines) {
            left = Math.min(left, layout.box.minX + line.x);
            right = Math.max(right, layout.box.minX + line.x + line.width);
          }

          const width = Math.max(MIN_TEXT_SIZE, unwrapped.width);
          const height = Math.max(MIN_TEXT_SIZE, unwrapped.height);
          const localX =
            style.textAlign === 'center'
              ? (left + right - width) / 2
              : style.textAlign === 'right'
                ? right - width
                : left;
          const center = applyMatrix(elementMatrix(element), {
            x: localX + width / 2,
            y: layout.box.minY + height / 2,
          });
          const siblings = editor.elements.inRenderOrder({
            layerId: element.layerId,
            includeHidden: true,
          });
          const above = siblings[siblings.findIndex((sibling) => sibling.id === element.id) + 1];
          const textId = transaction.elements.create({
            type: TEXT_TYPE,
            layerId: element.layerId,
            order: orderKeyBetween(element.order, above?.order ?? null),
            ...(element.groupId === undefined ? {} : { groupId: element.groupId }),
            ...(element.frameId === undefined ? {} : { frameId: element.frameId }),
            x: center.x - width / 2,
            y: center.y - height / 2,
            w: width,
            h: height,
            rotation: element.rotation,
            opacity: element.opacity,
            props: { text: layout.text, sizing: 'auto' },
            style: {
              fontFamily: style.fontFamily,
              fontSize: style.fontSize,
              fontWeight: style.fontWeight,
              fontStyle: style.fontStyle,
              textColor: style.textColor,
              textAlign: style.textAlign,
              lineHeight: style.lineHeight,
            },
          });
          transaction.elements.update(element.id, { label: undefined });
          return textId;
        }),
      { label: 'Unbind text', ...options },
    );
  }

  #refit(ids: readonly ElementId[] | undefined, options: TransactionOptions = {}): void {
    const editor = this.#host.editor;
    const targets =
      ids ??
      editor.elements
        .query({ includeHidden: true })
        .filter(
          (element) =>
            element.type === TEXT_TYPE ||
            this.#dependencies.definitionOf(element.type)?.label !== undefined,
        )
        .map((element) => element.id);
    const patches: [ElementId, ElementUpdate][] = [];

    for (const id of targets) {
      const element = editor.elements.get(id);
      const patch = element === undefined ? undefined : this.normalize(undefined, element, true);

      if (patch !== undefined) {
        patches.push([id, patch]);
      }
    }

    if (patches.length === 0) {
      return;
    }

    editor.transact(
      (transaction) => {
        for (const [id, patch] of patches) {
          transaction.elements.update(id, patch);
        }
      },
      {
        origin: { kind: 'local-api' },
        history: 'skip',
        label: 'Refit text',
        ...options,
      },
    );
  }
}
