import { describe, expect, test } from 'bun:test';
import {
  COLOR_GRID,
  DEFAULT_SHADE,
  familyColor,
  familyOf,
  hasShades,
  isDarkColor,
  normalizeHex,
} from '../src/components/color-picker/colors.js';

describe('color palette', () => {
  test('the grid is 5×3 with the q–t / a–g / z–b hotkeys', () => {
    expect(COLOR_GRID.map((cell) => cell.key).join('')).toBe('qwertasdfgzxcvb');
    expect(new Set(COLOR_GRID.map((cell) => cell.family)).size).toBe(15);
  });

  test('strokes get the darkest shade, backgrounds a light one', () => {
    expect(familyColor('cyan', DEFAULT_SHADE.stroke)).toBe('#0c8599');
    expect(familyColor('blue', DEFAULT_SHADE.background)).toBe('#a5d8ff');
    expect(familyColor('black', DEFAULT_SHADE.background)).toBe('#1e1e1e');
  });

  test('transparent, white and black have no shades', () => {
    expect(hasShades('transparent')).toBe(false);
    expect(hasShades('white')).toBe(false);
    expect(hasShades('black')).toBe(false);
    expect(familyOf('#FFFFFF')).toEqual({ family: 'white', shade: undefined });
    expect(familyOf('transparent')).toEqual({ family: 'transparent', shade: undefined });
  });

  test('finds the family and shade of palette colors only', () => {
    expect(familyOf('#99E9F2')).toEqual({ family: 'cyan', shade: 1 });
    expect(familyOf('#123456')).toBeUndefined();
    expect(familyOf(undefined)).toBeUndefined();
  });

  test('normalizes hex input', () => {
    expect(normalizeHex('ABC')).toBe('#aabbcc');
    expect(normalizeHex('#0C8599')).toBe('#0c8599');
    expect(normalizeHex('#868E9666')).toBe('#868e9666');
    expect(normalizeHex('abcd')).toBe('#aabbccdd');
    expect(normalizeHex('12345')).toBeUndefined();
    expect(normalizeHex('1234567')).toBeUndefined();
    expect(normalizeHex('red')).toBeUndefined();
  });

  test('dark colors get light hotkey labels', () => {
    expect(isDarkColor('#1e1e1e')).toBe(true);
    expect(isDarkColor('#ffffff')).toBe(false);
    expect(isDarkColor('transparent')).toBe(false);
  });
});
