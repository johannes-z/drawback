import type { EditorEventMap, EditorEventName } from './events.js';
import type { Platform } from './input/types.js';
import type { FrameScheduler } from './viewport/types.js';
import type { AnyEditor } from './editor.js';

/**
 * What a controller gets from the editor that owns it. `Editor` is the part of the editor API
 * the controller itself calls, an {@link EditorSlice}.
 */
export interface EditingHost<Editor = AnyEditor, ExtensionEditor = unknown> {
  readonly editor: Editor;
  /**
   * The full editor, only for handing to public extension points (tool contexts, element
   * hooks, permission resolvers, paste hooks, link handlers, snap strategies). Modules that run
   * extensions declare it as `AnyEditor`; for everyone else it is `unknown`.
   */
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

/**
 * A narrow view of the editor API: each namespace maps to the members a controller uses, or to
 * `true` for the whole namespace (or a top-level method such as `transact`).
 *
 * @example EditorSlice<{ elements: 'get' | 'boundsFor'; transact: true }>
 */
export type EditorSlice<Spec extends SliceSpec> = {
  readonly [Namespace in keyof Spec & keyof AnyEditor]: Spec[Namespace] extends true
    ? AnyEditor[Namespace]
    : Pick<AnyEditor[Namespace], Spec[Namespace] & keyof AnyEditor[Namespace]>;
};
