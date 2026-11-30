import type { StandardSchemaV1 } from '@standard-schema/spec';
import { ValidationError } from '../errors.js';
import { cloneJson } from './json.js';

export type AnyStandardSchema = StandardSchemaV1<unknown, unknown>;

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

export type StandardSchemaInput<Schema extends AnyStandardSchema> =
  NonNullable<Schema['~standard']['types']> extends { readonly input: infer Input }
    ? Input
    : unknown;

export type StandardSchemaOutput<Schema extends AnyStandardSchema> =
  NonNullable<Schema['~standard']['types']> extends { readonly output: infer Output }
    ? Output
    : unknown;

export function parseStandardSchema<Schema extends AnyStandardSchema>(
  schema: Schema,
  value: unknown,
  context: string,
): StandardSchemaOutput<Schema> {
  const result = schema['~standard'].validate(value);

  if (isPromiseLike(result)) {
    throw new ValidationError(`Asynchronous schema validation is not supported for ${context}.`);
  }

  if (result.issues !== undefined) {
    const details = result.issues.map((issue) => issue.message).join('; ');
    throw new ValidationError(`Invalid ${context}${details.length > 0 ? `: ${details}` : '.'}`);
  }

  return cloneJson(result.value, context) as StandardSchemaOutput<Schema>;
}
