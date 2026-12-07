import { ValidationError } from '../errors.js';

const ID_BRAND: unique symbol = Symbol('canvas-id');
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export type IdKind = 'document' | 'element' | 'layer' | 'group' | 'asset';
export type BrandedId<Kind extends IdKind> = string & { readonly [ID_BRAND]: Kind };
export type DocumentId = BrandedId<'document'>;
export type ElementId = BrandedId<'element'>;
export type LayerId = BrandedId<'layer'>;
export type GroupId = BrandedId<'group'>;
export type AssetId = BrandedId<'asset'>;
export type IdGenerator = () => string;

const NAMESPACED_ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;

/** Lowercase dotted id such as `fumble.tokens`, used for plugins, capabilities, masks and kinds. */
export function isNamespacedId(value: string): boolean {
  return NAMESPACED_ID.test(value);
}

export function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);

    if (code < 32 || code === 127) {
      return true;
    }
  }

  return false;
}

function asId<Kind extends IdKind>(kind: Kind, value: string): BrandedId<Kind> {
  if (value.length === 0 || value.length > 256 || hasControlCharacter(value)) {
    throw new ValidationError(`Invalid ${kind} id.`);
  }

  return value as BrandedId<Kind>;
}

export function asDocumentId(value: string): DocumentId {
  return asId('document', value);
}

export function asElementId(value: string): ElementId {
  return asId('element', value);
}

export function asLayerId(value: string): LayerId {
  return asId('layer', value);
}

export function asGroupId(value: string): GroupId {
  return asId('group', value);
}

export function asAssetId(value: string): AssetId {
  return asId('asset', value);
}

export function createRandomId(): string {
  const cryptoApi = Reflect.get(globalThis, 'crypto');

  if (cryptoApi === null || typeof cryptoApi !== 'object') {
    throw new ValidationError('A cryptographically secure random number generator is required.');
  }

  const getRandomValues = Reflect.get(cryptoApi, 'getRandomValues');

  if (typeof getRandomValues !== 'function') {
    throw new ValidationError('A cryptographically secure random number generator is required.');
  }

  const requestedBytes = new Uint8Array(16);
  const returnedBytes: unknown = Reflect.apply(getRandomValues, cryptoApi, [requestedBytes]);

  if (!(returnedBytes instanceof Uint8Array)) {
    throw new ValidationError('Failed to generate secure random bytes.');
  }

  const bytes = returnedBytes;
  let accumulator = 0;
  let bitCount = 0;
  let result = '';

  for (const byte of bytes) {
    accumulator = (accumulator << 8) | byte;
    bitCount += 8;

    while (bitCount >= 6) {
      bitCount -= 6;
      const character = ID_ALPHABET[(accumulator >> bitCount) & 63];

      if (character === undefined) {
        throw new ValidationError('Failed to generate an id.');
      }

      result += character;
      accumulator &= (1 << bitCount) - 1;
    }
  }

  if (bitCount > 0) {
    const character = ID_ALPHABET[(accumulator << (6 - bitCount)) & 63];

    if (character === undefined) {
      throw new ValidationError('Failed to generate an id.');
    }

    result += character;
  }

  return result;
}
