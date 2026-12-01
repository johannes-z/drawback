import type { EditorEventMap, EditorEventName } from './events.js';
import type { Platform } from './input/types.js';
import type { FrameScheduler } from './viewport/types.js';
import type { AnyEditor } from './editor.js';

/** What a controller gets from its editor; `Editor` is the {@link EditorSlice} it calls. */
export interface EditingHost<Editor = AnyEditor, ExtensionEditor = unknown> {
  readonly editor: Editor;
  /** The full editor, only for public extension points; `unknown` unless declared `AnyEditor`. */
  readonly extensionEditor: ExtensionEditor;
  readonly scheduler: FrameScheduler;
  readonly platform: Platform;
  emit<EventName extends EditorEventName>(name: EventName, value: EditorEventMap[EventName]): void;
  nextId(): string;
  report(error: unknown, context: string): void;
}

type SliceSpec = {
  readonly [Namespace in keyof AnyEditor]?: true | keyof AnyEditor[Namespace];
};

/** Narrow editor API: each namespace maps to the members used, or `true` for all of it. */
export type EditorSlice<Spec extends SliceSpec> = {
  readonly [Namespace in keyof Spec & keyof AnyEditor]: Spec[Namespace] extends true
    ? AnyEditor[Namespace]
    : Pick<AnyEditor[Namespace], Spec[Namespace] & keyof AnyEditor[Namespace]>;
};
