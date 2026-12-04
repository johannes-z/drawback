import type { Platform } from './types.js';

/** The user's platform, which decides whether `Mod` is Ctrl or Cmd. */
export function detectPlatform(): Platform {
  const navigatorObject = Reflect.get(globalThis, 'navigator');

  if (navigatorObject === null || typeof navigatorObject !== 'object') {
    return 'other';
  }

  const userAgentData = Reflect.get(navigatorObject, 'userAgentData');
  const platformValue =
    (userAgentData !== null && typeof userAgentData === 'object'
      ? Reflect.get(userAgentData, 'platform')
      : undefined) ?? Reflect.get(navigatorObject, 'platform');
  const platform = typeof platformValue === 'string' ? platformValue.toLowerCase() : '';

  if (platform.includes('mac') || platform.includes('iphone') || platform.includes('ipad')) {
    return 'mac';
  }

  if (platform.includes('win')) {
    return 'windows';
  }

  if (platform.includes('linux') || platform.includes('android')) {
    return 'linux';
  }

  return 'other';
}
