import { ValidationError } from '../errors.js';
import type {
  CanvasKeyEvent,
  KeyBinding,
  KeyBindingOptions,
  KeymapApi,
  KeymapConflict,
  Platform,
} from './types.js';

interface ParsedShortcut {
  readonly key: string;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

interface StoredBinding extends KeyBinding {
  readonly parsed: ParsedShortcut;
  readonly token: symbol;
}

const KEY_ALIASES: Readonly<Record<string, string>> = {
  esc: 'escape',
  del: 'delete',
  space: ' ',
  spacebar: ' ',
  plus: '+',
  minus: '-',
  equal: '=',
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
};

function normalizeKey(key: string): string {
  const lower = key.toLowerCase();
  return KEY_ALIASES[lower] ?? lower;
}

function codeToKey(code: string): string | undefined {
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3).toLowerCase();
  }

  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5);
  }

  if (/^Numpad[0-9]$/.test(code)) {
    return code.slice(6);
  }

  switch (code) {
    case 'Equal':
      return '=';
    case 'Minus':
      return '-';
    case 'NumpadAdd':
      return '+';
    case 'NumpadSubtract':
      return '-';
    case 'BracketLeft':
      return '[';
    case 'BracketRight':
      return ']';
    case 'Quote':
      return "'";
    case 'Semicolon':
      return ';';
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'Slash':
      return '/';
    case 'Backslash':
      return '\\';
    case 'Backquote':
      return '`';
    default:
      return undefined;
  }
}

function parseShortcut(shortcut: string, platform: Platform): ParsedShortcut {
  const parts = shortcut.split('+');
  const rawKey = parts.at(-1) === '' && parts.length > 1 ? '+' : parts.at(-1);

  if (rawKey === undefined || rawKey.length === 0) {
    throw new ValidationError(`Invalid shortcut "${shortcut}".`);
  }

  const modifiers = parts.slice(0, rawKey === '+' ? -2 : -1).map((part) => part.toLowerCase());
  const parsed = {
    key: normalizeKey(rawKey),
    ctrl: false,
    meta: false,
    alt: false,
    shift: false,
  };

  for (const modifier of modifiers) {
    switch (modifier) {
      case 'mod':
        if (platform === 'mac') {
          parsed.meta = true;
        } else {
          parsed.ctrl = true;
        }

        break;
      case 'ctrl':
      case 'control':
        parsed.ctrl = true;
        break;
      case 'meta':
      case 'cmd':
        parsed.meta = true;
        break;
      case 'alt':
      case 'option':
        parsed.alt = true;
        break;
      case 'shift':
        parsed.shift = true;
        break;
      default:
        throw new ValidationError(`Unknown modifier "${modifier}" in shortcut "${shortcut}".`);
    }
  }

  return Object.freeze(parsed);
}

function shortcutSignature(parsed: ParsedShortcut): string {
  return `${parsed.ctrl ? 'C' : ''}${parsed.meta ? 'M' : ''}${parsed.alt ? 'A' : ''}${parsed.shift ? 'S' : ''}:${parsed.key}`;
}

function modifiersMatch(parsed: ParsedShortcut, event: CanvasKeyEvent): boolean {
  return (
    parsed.ctrl === event.modifiers.ctrl &&
    parsed.meta === event.modifiers.meta &&
    parsed.alt === event.modifiers.alt &&
    parsed.shift === event.modifiers.shift
  );
}

export class Keymap {
  readonly api: KeymapApi;
  #bindings: StoredBinding[] = [];

  readonly #platform: Platform;
  readonly #onChange: () => void;

  constructor(platform: Platform, onChange: () => void = () => undefined) {
    this.#platform = platform;
    this.#onChange = onChange;
    this.api = {
      bind: (shortcut, commandId, options) => this.#bind(shortcut, commandId, options),
      unbind: (target) => this.#unbind(target),
      list: () => this.#bindings.map((binding) => this.#publicBinding(binding)),
      conflicts: () => this.#conflicts(),
      match: (event) => this.match(event).map((binding) => this.#publicBinding(binding)),
    };
  }

  match(event: CanvasKeyEvent): readonly StoredBinding[] {
    const key = normalizeKey(event.key);
    const byKey = this.#bindings.filter(
      (binding) => binding.parsed.key === key && modifiersMatch(binding.parsed, event),
    );

    if (byKey.length > 0) {
      return byKey;
    }

    const fromCode = codeToKey(event.code);

    if (fromCode === undefined) {
      return [];
    }

    return this.#bindings.filter(
      (binding) => binding.parsed.key === fromCode && modifiersMatch(binding.parsed, event),
    );
  }

  #bind(shortcut: string, commandId: string, options: KeyBindingOptions = {}): () => void {
    const token = Symbol(shortcut);
    const binding: StoredBinding = Object.freeze({
      shortcut,
      commandId,
      parsed: parseShortcut(shortcut, this.#platform),
      repeat: options.repeat ?? false,
      token,
      ...(options.args === undefined ? {} : { args: options.args }),
      ...(options.when === undefined ? {} : { when: options.when }),
    });
    this.#bindings.push(binding);
    this.#onChange();
    return () => {
      this.#bindings = this.#bindings.filter((entry) => entry.token !== token);
      this.#onChange();
    };
  }

  #unbind(target: string): number {
    const before = this.#bindings.length;
    let signature: string | undefined;

    try {
      signature = shortcutSignature(parseShortcut(target, this.#platform));
    } catch {
      // A command id is not always a valid shortcut; it then matches by id only.
      signature = undefined;
    }

    this.#bindings = this.#bindings.filter(
      (binding) =>
        binding.commandId !== target &&
        binding.shortcut !== target &&
        (signature === undefined || shortcutSignature(binding.parsed) !== signature),
    );

    if (this.#bindings.length !== before) {
      this.#onChange();
    }

    return before - this.#bindings.length;
  }

  #conflicts(): readonly KeymapConflict[] {
    const groups = new Map<string, StoredBinding[]>();

    for (const binding of this.#bindings) {
      if (binding.when !== undefined) {
        continue;
      }

      const signature = shortcutSignature(binding.parsed);
      groups.set(signature, [...(groups.get(signature) ?? []), binding]);
    }

    return [...groups.values()]
      .filter(
        (group) =>
          new Set(group.map((binding) => binding.commandId + JSON.stringify(binding.args ?? null)))
            .size > 1,
      )
      .map((group) => ({
        shortcut: group[0]?.shortcut ?? '',
        commandIds: group.map((binding) => binding.commandId),
      }));
  }

  #publicBinding(binding: StoredBinding): KeyBinding {
    return Object.freeze({
      shortcut: binding.shortcut,
      commandId: binding.commandId,
      repeat: binding.repeat,
      ...(binding.args === undefined ? {} : { args: binding.args }),
      ...(binding.when === undefined ? {} : { when: binding.when }),
    });
  }
}
