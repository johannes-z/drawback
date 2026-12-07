import { DuplicateIdError, NotFoundError, ValidationError } from '../errors.js';
import type { AnyEditor } from '../editor.js';

export interface CommandContext {
  readonly editor: AnyEditor;
}

export interface CommandDefinition<Args = unknown> {
  readonly id: string;
  readonly label?: string;
  /** Title of the section that lists the command in the shortcut reference. */
  readonly category?: string;
  run(args: Args, context: CommandContext): unknown;
  canRun?(args: Args, context: CommandContext): boolean;
}

export interface CommandInfo {
  readonly id: string;
  readonly label?: string;
  readonly category?: string;
}

export interface CommandsApi {
  register<Args>(
    command: CommandDefinition<Args>,
    options?: { readonly replace?: boolean },
  ): () => void;
  unregister(id: string): boolean;
  /** `false` when `canRun` refuses; a command whose `run` returns a promise returns one that settles when it finishes. */
  execute(id: string, args?: unknown): boolean | Promise<boolean>;
  canExecute(id: string, args?: unknown): boolean;
  has(id: string): boolean;
  list(): readonly CommandInfo[];
  /** Label of a registered command. */
  label(id: string): string | undefined;
  /** Keymap shortcuts bound to a command, in binding order. */
  shortcutsFor(id: string): readonly string[];
}

const COMMAND_ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-zA-Z0-9-]+)+$/;

export function defineCommand<Args = unknown>(
  command: CommandDefinition<Args>,
): CommandDefinition<Args> {
  if (!COMMAND_ID_PATTERN.test(command.id)) {
    throw new ValidationError(`Command id "${command.id}" must be namespaced, e.g. "app.action".`);
  }

  return Object.freeze({ ...command });
}

export class CommandRegistry {
  readonly api: CommandsApi;
  readonly #commands = new Map<string, CommandDefinition>();

  readonly #getEditor: () => AnyEditor;
  readonly #onChange: (id: string, reason: 'register' | 'unregister') => void;

  constructor(
    getEditor: () => AnyEditor,
    onChange: (id: string, reason: 'register' | 'unregister') => void = () => undefined,
  ) {
    this.#getEditor = getEditor;
    this.#onChange = onChange;
    this.api = {
      register: (command, options = {}) => {
        const defined = defineCommand(command) as CommandDefinition;

        if (this.#commands.has(defined.id) && options.replace !== true) {
          throw new DuplicateIdError(`Command "${defined.id}" is already registered.`);
        }

        this.#commands.set(defined.id, defined);
        this.#onChange(defined.id, 'register');
        return () => {
          if (this.#commands.get(defined.id) === defined) {
            this.#commands.delete(defined.id);
            this.#onChange(defined.id, 'unregister');
          }
        };
      },
      unregister: (id) => {
        const removed = this.#commands.delete(id);

        if (removed) {
          this.#onChange(id, 'unregister');
        }

        return removed;
      },
      execute: (id, args) => {
        const command = this.#require(id);
        const context = { editor: this.#getEditor() };

        if (command.canRun !== undefined && !command.canRun(args, context)) {
          return false;
        }

        const result = command.run(args, context);
        return result instanceof Promise ? result.then(() => true) : true;
      },
      canExecute: (id, args) => {
        const command = this.#commands.get(id);

        if (command === undefined) {
          return false;
        }

        return command.canRun?.(args, { editor: this.#getEditor() }) ?? true;
      },
      has: (id) => this.#commands.has(id),
      label: (id) => this.#commands.get(id)?.label,
      shortcutsFor: (id) => [
        ...new Set(
          this.#getEditor()
            .input.keymap.list()
            .filter((binding) => binding.commandId === id)
            .map((binding) => binding.shortcut),
        ),
      ],
      list: () =>
        [...this.#commands.values()].map((command) =>
          Object.freeze({
            id: command.id,
            ...(command.label === undefined ? {} : { label: command.label }),
            ...(command.category === undefined ? {} : { category: command.category }),
          }),
        ),
    };
  }

  #require(id: string): CommandDefinition {
    const command = this.#commands.get(id);

    if (command === undefined) {
      throw new NotFoundError(`Command "${id}" is not registered.`);
    }

    return command;
  }
}
