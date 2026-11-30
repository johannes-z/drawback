import { diamondElement, ellipseElement, rectangleElement } from './elements.js';
import { freedrawElement } from './freedraw.js';
import { arrowElement, lineElement } from './linear.js';
import { textElement } from './text.js';
import { frameElement } from './frame.js';
import { createImageElement } from './image.js';
import { MaskRegistry } from '../masks/masks.js';

/** `core.image` with the built-in masks; each editor registers its own instance. */
export const imageElement = createImageElement(new MaskRegistry());

export const builtinElements = [
  rectangleElement,
  ellipseElement,
  diamondElement,
  lineElement,
  arrowElement,
  freedrawElement,
  textElement,
  imageElement,
  frameElement,
] as const;
