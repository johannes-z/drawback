import type { TransactionOptions } from '../editor.js';
import type { Box, Point } from '../geometry/types.js';
import type { ElementDefinition } from '../model/elements.js';
import type { ElementId, LayerId } from '../model/ids.js';
import type { ElementStyle, ElementStyleDefaults } from '../model/style.js';
import type { TextSizing } from '../model/text.js';
import type { ElementRecord, JsonObject } from '../model/types.js';
import type { FontsApi } from '../fonts/fonts.js';
import type { TextLayout } from './layout.js';
import type { FontSpec, TextMeasurer } from './measure.js';

export type TextTarget = 'text' | 'label';

/** Layout of an element's text (standalone text or label) in element-local space. */
export interface ElementTextLayout {
  readonly target: TextTarget;
  readonly text: string;
  readonly layout: TextLayout;
  readonly font: FontSpec;
  /** CSS `font` shorthand with the registered family and fallbacks. */
  readonly css: string;
  readonly color: string;
  readonly align: ElementStyle['textAlign'];
  /** Box of the laid-out text block in element-local space. */
  readonly box: Box;
  /** Wrap box (shape labels, fixed text); equals `box` for auto text and connector labels. */
  readonly frame: Box;
  /** Connector labels stay horizontal and cut a gap into the stroke. */
  readonly placement: 'box' | 'path';
}

export interface TextCreateInput {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly sizing?: TextSizing;
  /** Wrap width for `fixed` sizing. */
  readonly width?: number;
  readonly layerId?: LayerId;
  readonly style?: JsonObject;
  readonly id?: string;
}

export interface TextEditingSession {
  readonly id: string;
  readonly elementId: ElementId;
  readonly target: TextTarget;
  readonly value: string;
  readonly initialValue: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly composing: boolean;
  /** The element is created by this session and does not exist in the document yet. */
  readonly isNew: boolean;
}

export interface TextEditingStartOptions {
  readonly target?: TextTarget;
  readonly selection?: 'all' | 'end' | { readonly start: number; readonly end: number };
}

export interface TextEditingCreateOptions {
  readonly x: number;
  readonly y: number;
  readonly sizing?: TextSizing;
  readonly width?: number;
  readonly layerId?: LayerId;
  readonly style?: JsonObject;
  readonly opacity?: number;
  readonly toolId?: string;
}

export interface TextUpdateState {
  readonly selectionStart?: number;
  readonly selectionEnd?: number;
  readonly composing?: boolean;
}

export type TextEditingEndReason = 'commit' | 'cancel' | 'deleted' | 'denied';

export interface TextEditingEvent {
  readonly state: 'start' | 'change' | 'end';
  readonly elementId: ElementId;
  readonly target: TextTarget;
  readonly reason?: TextEditingEndReason;
}

export interface TextSettings {
  /** Double-clicking empty canvas with the selection tool creates text. */
  readonly doubleClickCreatesText: boolean;
  /** Milliseconds the editor waits for a font before measuring new text. */
  readonly fontWaitTimeout: number;
}

export interface TextApi {
  configure(settings: Partial<TextSettings>): TextSettings;
  settings(): TextSettings;
  create(input: TextCreateInput, options?: TransactionOptions): ElementId;
  canEdit(id: ElementId, target?: TextTarget): boolean;
  startEditing(id: ElementId, options?: TextEditingStartOptions): TextEditingSession;
  /** Starts a session for a new text element that is created when the session commits. */
  startCreating(options: TextEditingCreateOptions): TextEditingSession;
  editing(): TextEditingSession | undefined;
  update(value: string, state?: TextUpdateState): void;
  stopEditing(options?: { readonly commit?: boolean }): void;
  /** Layout of a committed element's text or label. */
  layout(id: ElementId): ElementTextLayout | undefined;
  /** Layout of any record, e.g. a previewed or remote record. */
  layoutOf(record: ElementRecord): ElementTextLayout | undefined;
  /** Whether a world point hits the element's label text. */
  labelHit(id: ElementId, world: Point): boolean;
  /** Whether the element has a non-empty label that `unbindLabels` can turn into text. */
  canUnbindLabel(id: ElementId): boolean;
  /**
   * Moves the labels of these elements into standalone text elements at the same place, just
   * above their elements. Returns the new text ids.
   */
  unbindLabels(ids: readonly ElementId[], options?: TransactionOptions): readonly ElementId[];
  /** Recomputes auto-size text boxes and label growth in one transaction. */
  refit(ids?: readonly ElementId[], options?: TransactionOptions): void;
  setMeasurer(measurer: TextMeasurer | undefined): () => void;
  measurer(): TextMeasurer;
}

export interface TextDependencies {
  readonly definitionOf: (type: string) => ElementDefinition | undefined;
  readonly styleChain: (type: string) => ElementStyleDefaults;
  readonly fonts: FontsApi;
  readonly onLayoutChange: () => void;
}
