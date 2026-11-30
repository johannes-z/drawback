import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { ValidationError } from '../errors.js';
import type { OrderKey } from './types.js';

export function asOrderKey(value: string): OrderKey {
  if (value.length === 0 || value.length > 256) {
    throw new ValidationError('Invalid order key.');
  }

  return value as OrderKey;
}

export function orderKeyBetween(lower: OrderKey | null, upper: OrderKey | null): OrderKey {
  try {
    return asOrderKey(generateKeyBetween(lower, upper));
  } catch (error) {
    throw new ValidationError('Unable to generate an order key for the supplied bounds.', error);
  }
}

export function orderKeysBetween(
  lower: OrderKey | null,
  upper: OrderKey | null,
  count: number,
): readonly OrderKey[] {
  try {
    return generateNKeysBetween(lower, upper, count).map((key) => asOrderKey(key));
  } catch (error) {
    throw new ValidationError('Unable to generate order keys for the supplied bounds.', error);
  }
}
