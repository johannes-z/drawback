import { ValidationError } from '../errors.js';

export const IMAGE_MIME_TYPES: readonly string[] = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/svg+xml',
  'image/bmp',
]);

export const MAX_ASSET_DIMENSION = 65_535;
export const MAX_ASSET_BYTES = 2 ** 40;
const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const HOST_SCHEME = /^[a-z][a-z0-9+.-]*$/;

/** Scheme of a URL, lower-cased, or `undefined` for relative URLs. */
export function urlScheme(url: string): string | undefined {
  return SCHEME.exec(url.trim())?.[1]?.toLowerCase();
}

export function isHostScheme(value: string): boolean {
  return (
    HOST_SCHEME.test(value) && !['javascript', 'data', 'blob', 'vbscript', 'file'].includes(value)
  );
}

/**
 * Durable asset sources: http(s), relative URLs and host schemes. Runtime-only
 * (`blob:`, `data:`) and script URLs are rejected.
 */
export function validateAssetSource(
  src: unknown,
  context: string,
  hostSchemes?: ReadonlySet<string>,
): string {
  if (typeof src !== 'string' || src.trim().length === 0 || src.length > 8192) {
    throw new ValidationError(`${context}.src must be a non-empty URL of at most 8192 characters.`);
  }

  const scheme = urlScheme(src);

  if (scheme === undefined || scheme === 'http' || scheme === 'https') {
    return src;
  }

  if (scheme === 'javascript' || scheme === 'vbscript') {
    throw new ValidationError(`${context}.src uses an unsafe URL scheme.`);
  }

  if (scheme === 'blob' || scheme === 'data') {
    throw new ValidationError(
      `${context}.src must be durable; "${scheme}:" URLs are runtime-only and cannot be stored.`,
    );
  }

  if (hostSchemes !== undefined && !hostSchemes.has(scheme)) {
    throw new ValidationError(`${context}.src uses the unregistered scheme "${scheme}:".`);
  }

  if (scheme === 'file') {
    throw new ValidationError(`${context}.src cannot use "file:" URLs.`);
  }

  return src;
}
