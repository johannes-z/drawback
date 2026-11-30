import { PermissionDeniedError, ValidationError } from '../errors.js';
import type { EditingHost, EditorSlice } from '../editing-host.js';
import type { Point } from '../geometry/types.js';
import type { JsonObject } from '../model/types.js';
import type { OverlaysApi } from '../overlays/overlays.js';

/** The part of the editor this module uses. */
type HostEditor = EditorSlice<{
  permissions: 'can';
}>;

export interface LaserPoint {
  readonly x: number;
  readonly y: number;
  readonly t: number;
}

export interface LaserStroke {
  readonly id: string;
  readonly points: readonly LaserPoint[];
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
  readonly trailDuration: number;
  readonly fadeDuration: number;
  readonly done: boolean;
}

export interface LaserSettings {
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
  readonly trailDuration: number;
  readonly fadeDuration: number;
  readonly maxPoints: number;
}

export interface LaserChangeEvent {
  readonly stroke: LaserStroke | undefined;
  readonly local: boolean;
  readonly peerId?: string;
}

export interface LaserApi {
  configure(settings: Partial<LaserSettings>): LaserSettings;
  settings(): LaserSettings;
  begin(point: Point): string;
  extend(id: string, points: readonly Point[]): void;
  end(id: string): void;
  draw(points: readonly Point[], options?: Partial<Omit<LaserSettings, 'maxPoints'>>): string;
  active(): LaserStroke | undefined;
  clear(): void;
}

export const LASER_OVERLAY_KIND = 'core.laser';

export function laserOverlayData(stroke: LaserStroke): JsonObject {
  return {
    id: stroke.id,
    points: stroke.points.map((point) => ({
      x: point.x,
      y: point.y,
      t: point.t,
    })),
    color: stroke.color,
    width: stroke.width,
    opacity: stroke.opacity,
    trailDuration: stroke.trailDuration,
    fadeDuration: stroke.fadeDuration,
    done: stroke.done,
  };
}

export class LaserController {
  readonly api: LaserApi;
  #settingsValue: LaserSettings = Object.freeze({
    color: '#ff2d55',
    width: 4,
    opacity: 0.9,
    trailDuration: 1_000,
    fadeDuration: 400,
    maxPoints: 512,
  });
  #stroke: LaserStroke | undefined;

  readonly #host: EditingHost<HostEditor>;
  readonly #overlays: OverlaysApi;
  readonly #publishLocal: (stroke: LaserStroke | null) => void;

  constructor(
    host: EditingHost<HostEditor>,
    overlays: OverlaysApi,
    publishLocal: (stroke: LaserStroke | null) => void,
  ) {
    this.#host = host;
    this.#overlays = overlays;
    this.#publishLocal = publishLocal;
    this.api = {
      configure: (settings) => this.#configure(settings),
      settings: () => this.#settingsValue,
      begin: (point) => this.#begin(point),
      extend: (id, points) => this.#extend(id, points),
      end: (id) => this.#end(id),
      draw: (points, options) => this.#draw(points, options ?? {}),
      active: () => this.#stroke,
      clear: () => {
        this.#overlays.clear({ owner: 'local', kind: LASER_OVERLAY_KIND });
        this.#stroke = undefined;
        this.#publishLocal(null);
      },
    };
  }

  #configure(settings: Partial<LaserSettings>): LaserSettings {
    const next = { ...this.#settingsValue, ...settings };

    if (
      typeof next.color !== 'string' ||
      next.color.length > 32 ||
      !(next.width > 0 && next.width <= 100) ||
      !(next.opacity >= 0 && next.opacity <= 1) ||
      !(next.trailDuration > 0 && next.trailDuration <= 10_000) ||
      !(next.fadeDuration >= 0 && next.fadeDuration <= 10_000) ||
      !Number.isInteger(next.maxPoints) ||
      next.maxPoints < 2 ||
      next.maxPoints > 512
    ) {
      throw new ValidationError('Laser settings are invalid.');
    }

    this.#settingsValue = Object.freeze(next);
    return this.#settingsValue;
  }

  #assertAllowed(): void {
    if (!this.#host.editor.permissions.can('core.transient.laser')) {
      throw new PermissionDeniedError('core.transient.laser', 'the editor');
    }
  }

  #begin(point: Point, options: Partial<Omit<LaserSettings, 'maxPoints'>> = {}): string {
    this.#assertAllowed();
    const settings = { ...this.#settingsValue, ...options };
    const id = this.#host.nextId();
    this.#stroke = Object.freeze({
      id,
      points: Object.freeze([{ x: point.x, y: point.y, t: this.#host.scheduler.now() }]),
      color: settings.color,
      width: settings.width,
      opacity: settings.opacity,
      trailDuration: settings.trailDuration,
      fadeDuration: settings.fadeDuration,
      done: false,
    });
    this.#overlays.add({
      id: `laser:${id}`,
      kind: LASER_OVERLAY_KIND,
      owner: 'local',
      band: 'top',
      data: laserOverlayData(this.#stroke),
    });
    this.#publish();
    return id;
  }

  #extend(id: string, points: readonly Point[]): void {
    const stroke = this.#stroke;

    if (stroke === undefined || stroke.id !== id || stroke.done) {
      return;
    }

    const now = this.#host.scheduler.now();
    const appended = points
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
      .map((point) => ({ x: point.x, y: point.y, t: now }));
    const combined = [...stroke.points, ...appended].filter(
      (point) => now - point.t <= stroke.trailDuration + stroke.fadeDuration,
    );
    this.#stroke = Object.freeze({
      ...stroke,
      points: Object.freeze(combined.slice(-this.#settingsValue.maxPoints)),
    });
    this.#overlays.update(`laser:${id}`, {
      data: laserOverlayData(this.#stroke),
    });
    this.#publish();
  }

  #end(id: string): void {
    const stroke = this.#stroke;

    if (stroke === undefined || stroke.id !== id) {
      return;
    }

    this.#stroke = Object.freeze({ ...stroke, done: true });

    if (this.#overlays.get(`laser:${id}`) !== undefined) {
      this.#overlays.update(`laser:${id}`, {
        data: laserOverlayData(this.#stroke),
        expiresAt: this.#host.scheduler.now() + stroke.trailDuration + stroke.fadeDuration,
      });
    }

    this.#publish();
    this.#stroke = undefined;
  }

  #draw(points: readonly Point[], options: Partial<Omit<LaserSettings, 'maxPoints'>>): string {
    const first = points[0];

    if (first === undefined) {
      throw new ValidationError('A laser trail needs at least one point.');
    }

    const id = this.#begin(first, options);
    this.#extend(id, points.slice(1));
    this.#end(id);
    return id;
  }

  #publish(): void {
    const stroke = this.#stroke;
    this.#publishLocal(stroke ?? null);
    this.#host.emit('laser.change', { stroke, local: true });
  }
}
