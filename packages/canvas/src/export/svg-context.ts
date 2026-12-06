type Matrix = readonly [number, number, number, number, number, number];

type Command =
  | { readonly op: 'M' | 'L'; readonly x: number; readonly y: number }
  | {
      readonly op: 'C';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly op: 'Q';
      readonly x1: number;
      readonly y1: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly op: 'Z' };

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export class UnsupportedSvgOperation extends Error {
  constructor(operation: string) {
    super(`"${operation}" cannot be represented in SVG export.`);
  }
}

function multiply(left: Matrix, right: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = left;
  const [a2, b2, c2, d2, e2, f2] = right;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

function apply(matrix: Matrix, x: number, y: number): [number, number] {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

function number(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/** Cubic Bézier segments approximating an elliptical arc in local space. */
function arcCommands(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotation: number,
  start: number,
  end: number,
  counterclockwise: boolean,
  connect: boolean,
): Command[] {
  let sweep = end - start;
  const full = Math.PI * 2;

  if (!counterclockwise && sweep < 0) {
    sweep = (sweep % full) + full;
  } else if (counterclockwise && sweep > 0) {
    sweep = (sweep % full) - full;
  }

  if (Math.abs(end - start) >= full) {
    sweep = counterclockwise ? -full : full;
  }

  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const point = (angle: number): [number, number] => {
    const x = rx * Math.cos(angle);
    const y = ry * Math.sin(angle);
    return [cx + x * cos - y * sin, cy + x * sin + y * cos];
  };
  const derivative = (angle: number): [number, number] => {
    const x = -rx * Math.sin(angle);
    const y = ry * Math.cos(angle);
    return [x * cos - y * sin, x * sin + y * cos];
  };
  const segments = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
  const step = sweep / segments;
  const k = (4 / 3) * Math.tan(step / 4);
  const [sx, sy] = point(start);
  const commands: Command[] = [{ op: connect ? 'L' : 'M', x: sx, y: sy }];

  for (let index = 0; index < segments; index += 1) {
    const a0 = start + step * index;
    const a1 = a0 + step;
    const [x0, y0] = point(a0);
    const [x1, y1] = point(a1);
    const [dx0, dy0] = derivative(a0);
    const [dx1, dy1] = derivative(a1);
    commands.push({
      op: 'C',
      x1: x0 + dx0 * k,
      y1: y0 + dy0 * k,
      x2: x1 - dx1 * k,
      y2: y1 - dy1 * k,
      x: x1,
      y: y1,
    });
  }

  return commands;
}

/** Path recorder used in place of `Path2D` during SVG export. */
export class RecordingPath {
  commands: Command[] = [];
  #current: [number, number] | undefined;

  constructor(path?: RecordingPath | string) {
    if (path instanceof RecordingPath) {
      this.commands = [...path.commands];
    } else if (typeof path === 'string') {
      throw new UnsupportedSvgOperation('Path2D(svgPathData)');
    }
  }

  moveTo(x: number, y: number): void {
    this.commands.push({ op: 'M', x, y });
    this.#current = [x, y];
  }

  lineTo(x: number, y: number): void {
    this.commands.push({ op: this.#current === undefined ? 'M' : 'L', x, y });
    this.#current = [x, y];
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    this.#ensure(x1, y1);
    this.commands.push({ op: 'C', x1, y1, x2, y2, x, y });
    this.#current = [x, y];
  }

  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    this.#ensure(x1, y1);
    this.commands.push({ op: 'Q', x1, y1, x, y });
    this.#current = [x, y];
  }

  arc(
    x: number,
    y: number,
    radius: number,
    start: number,
    end: number,
    counterclockwise = false,
  ): void {
    this.ellipse(x, y, radius, radius, 0, start, end, counterclockwise);
  }

  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    counterclockwise = false,
  ): void {
    const commands = arcCommands(
      x,
      y,
      rx,
      ry,
      rotation,
      start,
      end,
      counterclockwise,
      this.#current !== undefined,
    );
    this.commands.push(...commands);
    const last = commands.at(-1);

    if (last !== undefined && last.op !== 'Z') {
      this.#current = [last.x, last.y];
    }
  }

  arcTo(): void {
    throw new UnsupportedSvgOperation('arcTo');
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.moveTo(x, y);
    this.lineTo(x + width, y);
    this.lineTo(x + width, y + height);
    this.lineTo(x, y + height);
    this.closePath();
  }

  roundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    radii?: number | readonly number[],
  ): void {
    const value = typeof radii === 'number' ? radii : (radii?.[0] ?? 0);
    const radius = Math.max(0, Math.min(value, Math.abs(width) / 2, Math.abs(height) / 2));

    if (radius === 0) {
      this.rect(x, y, width, height);
      return;
    }

    this.moveTo(x + radius, y);
    this.lineTo(x + width - radius, y);
    this.arc(x + width - radius, y + radius, radius, -Math.PI / 2, 0);
    this.lineTo(x + width, y + height - radius);
    this.arc(x + width - radius, y + height - radius, radius, 0, Math.PI / 2);
    this.lineTo(x + radius, y + height);
    this.arc(x + radius, y + height - radius, radius, Math.PI / 2, Math.PI);
    this.lineTo(x, y + radius);
    this.arc(x + radius, y + radius, radius, Math.PI, Math.PI * 1.5);
    this.closePath();
  }

  closePath(): void {
    this.commands.push({ op: 'Z' });
  }

  addPath(
    path: RecordingPath,
    transform?: { a: number; b: number; c: number; d: number; e: number; f: number },
  ): void {
    if (!(path instanceof RecordingPath)) {
      throw new UnsupportedSvgOperation('addPath(native Path2D)');
    }

    if (transform === undefined) {
      this.commands.push(...path.commands);
      return;
    }

    const matrix: Matrix = [
      transform.a,
      transform.b,
      transform.c,
      transform.d,
      transform.e,
      transform.f,
    ];
    this.commands.push(...transformCommands(path.commands, matrix));
  }

  #ensure(x: number, y: number): void {
    if (this.#current === undefined) {
      this.moveTo(x, y);
    }
  }
}

function transformCommands(commands: readonly Command[], matrix: Matrix): Command[] {
  return commands.map((command) => {
    switch (command.op) {
      case 'M':
      case 'L': {
        const [x, y] = apply(matrix, command.x, command.y);
        return { op: command.op, x, y };
      }
      case 'C': {
        const [x1, y1] = apply(matrix, command.x1, command.y1);
        const [x2, y2] = apply(matrix, command.x2, command.y2);
        const [x, y] = apply(matrix, command.x, command.y);
        return { op: 'C', x1, y1, x2, y2, x, y };
      }
      case 'Q': {
        const [x1, y1] = apply(matrix, command.x1, command.y1);
        const [x, y] = apply(matrix, command.x, command.y);
        return { op: 'Q', x1, y1, x, y };
      }
      default:
        return command;
    }
  });
}

function pathData(commands: readonly Command[]): string {
  return commands
    .map((command) => {
      switch (command.op) {
        case 'M':
        case 'L':
          return `${command.op}${number(command.x)} ${number(command.y)}`;
        case 'C':
          return `C${number(command.x1)} ${number(command.y1)} ${number(command.x2)} ${number(command.y2)} ${number(command.x)} ${number(command.y)}`;
        case 'Q':
          return `Q${number(command.x1)} ${number(command.y1)} ${number(command.x)} ${number(command.y)}`;
        case 'Z':
          return 'Z';
      }
    })
    .join('');
}

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (character) =>
    character === '&'
      ? '&amp;'
      : character === '<'
        ? '&lt;'
        : character === '>'
          ? '&gt;'
          : character === '"'
            ? '&quot;'
            : '&apos;',
  );
}

interface State {
  matrix: Matrix;
  alpha: number;
  filter: string;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  dash: number[];
  dashOffset: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  direction: CanvasDirection;
  openGroups: number;
}

export interface SvgImageSource {
  readonly svgHref: string;
  readonly width: number;
  readonly height: number;
}

function isSvgImageSource(value: unknown): value is SvgImageSource {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as SvgImageSource).svgHref === 'string'
  );
}

/** Subset of `CanvasRenderingContext2D` that records drawing as SVG markup. */
export class SvgRecordingContext {
  readonly #parts: string[] = [];
  readonly #definitions: string[] = [];
  #state: State;
  readonly #stack: State[] = [];
  #path = new RecordingPath();
  #clipCounter = 0;
  #measureContext: CanvasRenderingContext2D | null | undefined;

  readonly #idPrefix: string;
  readonly #imageHref: (source: unknown) => string | undefined;

  constructor(idPrefix: string, imageHref: (source: unknown) => string | undefined) {
    this.#idPrefix = idPrefix;
    this.#imageHref = imageHref;
    this.#state = {
      matrix: IDENTITY,
      alpha: 1,
      filter: 'none',
      fillStyle: '#000000',
      strokeStyle: '#000000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      dash: [],
      dashOffset: 0,
      font: '10px sans-serif',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      direction: 'inherit',
      openGroups: 0,
    };
  }

  /** Appends trusted markup at the current position. */
  raw(markup: string): void {
    this.#parts.push(markup);
  }

  mark(): { readonly parts: number; readonly definitions: number } {
    return { parts: this.#parts.length, definitions: this.#definitions.length };
  }

  rollback(mark: { readonly parts: number; readonly definitions: number }): void {
    this.#parts.length = mark.parts;
    this.#definitions.length = mark.definitions;
  }

  markup(): { readonly body: string; readonly definitions: string } {
    while (this.#stack.length > 0) {
      this.restore();
    }

    for (let index = 0; index < this.#state.openGroups; index += 1) {
      this.#parts.push('</g>');
    }

    this.#state.openGroups = 0;
    return { body: this.#parts.join(''), definitions: this.#definitions.join('') };
  }

  /** Recorded for images only, like the dark-mode counter-filter. */
  get filter(): string {
    return this.#state.filter;
  }
  set filter(value: string) {
    this.#state.filter = value;
  }
  get globalAlpha(): number {
    return this.#state.alpha;
  }
  set globalAlpha(value: number) {
    this.#state.alpha = value;
  }
  get fillStyle(): unknown {
    return this.#state.fillStyle;
  }
  set fillStyle(value: unknown) {
    this.#state.fillStyle = value;
  }
  get strokeStyle(): unknown {
    return this.#state.strokeStyle;
  }
  set strokeStyle(value: unknown) {
    this.#state.strokeStyle = value;
  }
  get lineWidth(): number {
    return this.#state.lineWidth;
  }
  set lineWidth(value: number) {
    this.#state.lineWidth = value;
  }
  get lineCap(): CanvasLineCap {
    return this.#state.lineCap;
  }
  set lineCap(value: CanvasLineCap) {
    this.#state.lineCap = value;
  }
  get lineJoin(): CanvasLineJoin {
    return this.#state.lineJoin;
  }
  set lineJoin(value: CanvasLineJoin) {
    this.#state.lineJoin = value;
  }
  get lineDashOffset(): number {
    return this.#state.dashOffset;
  }
  set lineDashOffset(value: number) {
    this.#state.dashOffset = value;
  }
  get font(): string {
    return this.#state.font;
  }
  set font(value: string) {
    this.#state.font = value;
  }
  get textAlign(): CanvasTextAlign {
    return this.#state.textAlign;
  }
  set textAlign(value: CanvasTextAlign) {
    this.#state.textAlign = value;
  }
  get textBaseline(): CanvasTextBaseline {
    return this.#state.textBaseline;
  }
  set textBaseline(value: CanvasTextBaseline) {
    this.#state.textBaseline = value;
  }
  get direction(): CanvasDirection {
    return this.#state.direction;
  }
  set direction(value: CanvasDirection) {
    this.#state.direction = value;
  }

  imageSmoothingEnabled = true;
  imageSmoothingQuality: ImageSmoothingQuality = 'high';
  miterLimit = 10;
  shadowBlur = 0;
  shadowColor = 'transparent';
  shadowOffsetX = 0;
  shadowOffsetY = 0;
  globalCompositeOperation: GlobalCompositeOperation = 'source-over';
  fontKerning: CanvasFontKerning = 'auto';
  letterSpacing = '0px';

  save(): void {
    this.#stack.push({ ...this.#state, dash: [...this.#state.dash] });
    this.#state.openGroups = 0;
  }

  restore(): void {
    for (let index = 0; index < this.#state.openGroups; index += 1) {
      this.#parts.push('</g>');
    }

    const previous = this.#stack.pop();

    if (previous !== undefined) {
      this.#state = previous;
    } else {
      this.#state.openGroups = 0;
    }
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.#state.matrix = multiply(this.#state.matrix, [a, b, c, d, e, f]);
  }

  setTransform(
    a?: number | DOMMatrix2DInit,
    b?: number,
    c?: number,
    d?: number,
    e?: number,
    f?: number,
  ): void {
    if (typeof a === 'object' || a === undefined) {
      const matrix = a ?? {};
      this.#state.matrix = [
        matrix.a ?? 1,
        matrix.b ?? 0,
        matrix.c ?? 0,
        matrix.d ?? 1,
        matrix.e ?? 0,
        matrix.f ?? 0,
      ];
      return;
    }

    this.#state.matrix = [a, b ?? 0, c ?? 0, d ?? 1, e ?? 0, f ?? 0];
  }

  resetTransform(): void {
    this.#state.matrix = IDENTITY;
  }

  getTransform(): { a: number; b: number; c: number; d: number; e: number; f: number } {
    const [a, b, c, d, e, f] = this.#state.matrix;
    return { a, b, c, d, e, f };
  }

  translate(x: number, y: number): void {
    this.transform(1, 0, 0, 1, x, y);
  }

  scale(x: number, y: number): void {
    this.transform(x, 0, 0, y, 0, 0);
  }

  rotate(angle: number): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.transform(cos, sin, -sin, cos, 0, 0);
  }

  setLineDash(segments: readonly number[]): void {
    this.#state.dash = [...segments];
  }

  getLineDash(): number[] {
    return [...this.#state.dash];
  }

  beginPath(): void {
    this.#path = new RecordingPath();
  }

  #pushTransformed(record: (path: RecordingPath) => void): void {
    const local = new RecordingPath();
    record(local);
    this.#path.commands.push(...transformCommands(local.commands, this.#state.matrix));
  }

  moveTo(x: number, y: number): void {
    this.#pushTransformed((path) => path.moveTo(x, y));
  }

  lineTo(x: number, y: number): void {
    const [tx, ty] = apply(this.#state.matrix, x, y);
    this.#path.commands.push({ op: this.#path.commands.length === 0 ? 'M' : 'L', x: tx, y: ty });
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    const [ax, ay] = apply(this.#state.matrix, x1, y1);
    const [bx, by] = apply(this.#state.matrix, x2, y2);
    const [cx, cy] = apply(this.#state.matrix, x, y);
    this.#path.commands.push({ op: 'C', x1: ax, y1: ay, x2: bx, y2: by, x: cx, y: cy });
  }

  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    const [ax, ay] = apply(this.#state.matrix, x1, y1);
    const [cx, cy] = apply(this.#state.matrix, x, y);
    this.#path.commands.push({ op: 'Q', x1: ax, y1: ay, x: cx, y: cy });
  }

  arc(
    x: number,
    y: number,
    radius: number,
    start: number,
    end: number,
    counterclockwise = false,
  ): void {
    const connect = this.#path.commands.length > 0;
    const commands = arcCommands(x, y, radius, radius, 0, start, end, counterclockwise, connect);
    this.#path.commands.push(...transformCommands(commands, this.#state.matrix));
  }

  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    counterclockwise = false,
  ): void {
    const connect = this.#path.commands.length > 0;
    const commands = arcCommands(x, y, rx, ry, rotation, start, end, counterclockwise, connect);
    this.#path.commands.push(...transformCommands(commands, this.#state.matrix));
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.#pushTransformed((path) => path.rect(x, y, width, height));
  }

  roundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    radii?: number | readonly number[],
  ): void {
    this.#pushTransformed((path) => path.roundRect(x, y, width, height, radii));
  }

  closePath(): void {
    this.#path.closePath();
  }

  #color(value: unknown, what: string): string {
    if (typeof value !== 'string') {
      throw new UnsupportedSvgOperation(`${what} gradients and patterns`);
    }

    return value;
  }

  #resolve(path: unknown): Command[] {
    if (path === undefined || typeof path === 'string') {
      return this.#path.commands;
    }

    if (!(path instanceof RecordingPath)) {
      throw new UnsupportedSvgOperation('native Path2D');
    }

    return transformCommands(path.commands, this.#state.matrix);
  }

  #opacity(): string {
    return this.#state.alpha < 1 ? ` opacity="${number(this.#state.alpha)}"` : '';
  }

  fill(pathOrRule?: unknown, rule?: CanvasFillRule): void {
    const commands = this.#resolve(pathOrRule);
    const fillRule = typeof pathOrRule === 'string' ? pathOrRule : rule;

    if (commands.length === 0) {
      return;
    }

    const color = this.#color(this.#state.fillStyle, 'fill');
    this.#parts.push(
      `<path d="${pathData(commands)}" fill="${escapeXml(color)}"${fillRule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${this.#opacity()}/>`,
    );
  }

  stroke(path?: unknown): void {
    const commands = this.#resolve(path);

    if (commands.length === 0 || this.#state.lineWidth <= 0) {
      return;
    }

    const color = this.#color(this.#state.strokeStyle, 'stroke');
    const [a, b, c, d] = this.#state.matrix;
    const factor = Math.sqrt(Math.abs(a * d - b * c)) || 1;
    const dash =
      this.#state.dash.length > 0
        ? ` stroke-dasharray="${this.#state.dash.map((value) => number(value * factor)).join(' ')}"`
        : '';
    this.#parts.push(
      `<path d="${pathData(commands)}" fill="none" stroke="${escapeXml(color)}" stroke-width="${number(this.#state.lineWidth * factor)}" stroke-linecap="${this.#state.lineCap}" stroke-linejoin="${this.#state.lineJoin}"${dash}${this.#opacity()}/>`,
    );
  }

  clip(pathOrRule?: unknown, rule?: CanvasFillRule): void {
    const commands = this.#resolve(pathOrRule);
    const fillRule = typeof pathOrRule === 'string' ? pathOrRule : rule;
    this.#clipCounter += 1;
    const id = `${this.#idPrefix}c${this.#clipCounter}`;
    this.#definitions.push(
      `<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${pathData(commands)}"${fillRule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/></clipPath>`,
    );
    this.#parts.push(`<g clip-path="url(#${id})">`);
    this.#state.openGroups += 1;
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    const path = new RecordingPath();
    path.rect(x, y, width, height);
    this.fill(path);
  }

  strokeRect(x: number, y: number, width: number, height: number): void {
    const path = new RecordingPath();
    path.rect(x, y, width, height);
    this.stroke(path);
  }

  clearRect(): void {}

  fillText(text: string, x: number, y: number): void {
    const [a, b, c, d, e, f] = this.#state.matrix;
    const anchor =
      this.#state.textAlign === 'center'
        ? 'middle'
        : this.#state.textAlign === 'right' || this.#state.textAlign === 'end'
          ? 'end'
          : 'start';
    const baseline =
      this.#state.textBaseline === 'middle'
        ? 'middle'
        : this.#state.textBaseline === 'top' || this.#state.textBaseline === 'hanging'
          ? 'hanging'
          : this.#state.textBaseline === 'bottom' || this.#state.textBaseline === 'ideographic'
            ? 'text-after-edge'
            : 'alphabetic';
    const color = this.#color(this.#state.fillStyle, 'text');
    this.#parts.push(
      `<text transform="matrix(${[a, b, c, d, e, f].map(number).join(' ')})" x="${number(x)}" y="${number(y)}" style="font: ${escapeXml(this.#state.font)}; white-space: pre" fill="${escapeXml(color)}" text-anchor="${anchor}" dominant-baseline="${baseline}"${this.#state.direction === 'rtl' ? ' direction="rtl"' : ''}${this.#opacity()}>${escapeXml(text)}</text>`,
    );
  }

  strokeText(): void {
    throw new UnsupportedSvgOperation('strokeText');
  }

  measureText(text: string): TextMetrics {
    if (this.#measureContext === undefined) {
      this.#measureContext = document.createElement('canvas').getContext('2d');
    }

    if (this.#measureContext === null) {
      return { width: text.length * 6 } as TextMetrics;
    }

    this.#measureContext.font = this.#state.font;
    return this.#measureContext.measureText(text);
  }

  drawImage(source: unknown, ...args: number[]): void {
    const href = isSvgImageSource(source) ? source.svgHref : this.#imageHref(source);

    if (href === undefined) {
      throw new UnsupportedSvgOperation('drawImage(unexported source)');
    }

    const natural = source as {
      width?: number;
      height?: number;
      naturalWidth?: number;
      naturalHeight?: number;
    };
    const width = natural.naturalWidth ?? natural.width ?? 0;
    const height = natural.naturalHeight ?? natural.height ?? 0;
    let sx = 0;
    let sy = 0;
    let sw = width;
    let sh = height;
    let dx: number;
    let dy: number;
    let dw = width;
    let dh = height;

    if (args.length >= 8) {
      [sx, sy, sw, sh, dx, dy, dw, dh] = args as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
    } else if (args.length >= 4) {
      [dx, dy, dw, dh] = args as [number, number, number, number];
    } else {
      [dx, dy] = args as [number, number];
    }

    const [a, b, c, d, e, f] = this.#state.matrix;
    this.#parts.push(
      `<g transform="matrix(${[a, b, c, d, e, f].map(number).join(' ')})"${this.#opacity()}><svg x="${number(dx)}" y="${number(dy)}" width="${number(dw)}" height="${number(dh)}" viewBox="${number(sx)} ${number(sy)} ${number(sw)} ${number(sh)}" preserveAspectRatio="none" overflow="hidden"><image href="${escapeXml(href)}" width="${number(width)}" height="${number(height)}"${this.filter === 'none' ? '' : ` style="filter: ${escapeXml(this.filter)}"`}/></svg></g>`,
    );
  }

  createLinearGradient(): never {
    throw new UnsupportedSvgOperation('createLinearGradient');
  }

  createRadialGradient(): never {
    throw new UnsupportedSvgOperation('createRadialGradient');
  }

  createConicGradient(): never {
    throw new UnsupportedSvgOperation('createConicGradient');
  }

  createPattern(): never {
    throw new UnsupportedSvgOperation('createPattern');
  }

  getImageData(): never {
    throw new UnsupportedSvgOperation('getImageData');
  }

  putImageData(): never {
    throw new UnsupportedSvgOperation('putImageData');
  }

  isPointInPath(): boolean {
    return false;
  }

  isPointInStroke(): boolean {
    return false;
  }
}

/** Runs `draw` with `Path2D` swapped for {@link RecordingPath} so its paths are recordable. */
export function withRecordingPaths<Result>(
  draw: (native: <Inner>(run: () => Inner) => Inner) => Result,
): Result {
  const holder = globalThis as { Path2D?: unknown };
  const native = holder.Path2D;
  const withNative = <Inner>(run: () => Inner): Inner => {
    holder.Path2D = native;

    try {
      return run();
    } finally {
      holder.Path2D = RecordingPath;
    }
  };
  holder.Path2D = RecordingPath;

  try {
    return draw(withNative);
  } finally {
    holder.Path2D = native;
  }
}
